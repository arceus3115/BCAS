import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createDefaultChainRegistry,
  createDefaultRealityCheckRegistry,
  DEFAULT_CHAIN_REGISTRY,
  defineCausalChain,
  defineRealityCheck,
  RAW_V104_INSIGHTS,
  REALITY_CHECK_SPECS,
} from "@bcas/core";
import {
  attachStdioTransport,
  BCAS_MCP_TOOLS,
  createBcasMcpServer,
  handleJsonRpcMessage,
  JsonRpcErrorCode,
  type JsonRpcResponse,
} from "./index.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const SERVER_ENTRY = resolve(REPO_ROOT, "packages/mcp/src/server.ts");
const MCP_BIN = resolve(REPO_ROOT, "node_modules/.bin/bcas-mcp");
const V104_BASELINE_PATH = resolve(REPO_ROOT, "configs/v104-baseline.json");
const INSIGHTS_PATH = resolve(REPO_ROOT, "configs/insights.json");

interface JsonRpcResultEnvelope {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: Record<string, unknown>;
  readonly error?: {
    readonly code: number;
    readonly message: string;
    readonly data?: unknown;
  };
}

class StdioMcpTestClient {
  private readonly proc: ChildProcessWithoutNullStreams;
  private buffer = "";
  private readonly waiters = new Map<
    string | number,
    {
      readonly resolve: (msg: JsonRpcResultEnvelope) => void;
      readonly reject: (err: Error) => void;
    }
  >();
  private readonly stderrChunks: string[] = [];
  private closed = false;

  constructor(command: string, args: readonly string[]) {
    this.proc = spawn(command, [...args], {
      cwd: REPO_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf("\n");
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).replace(/\r$/, "");
        this.buffer = this.buffer.slice(idx + 1);
        if (line.trim().length > 0) {
          const parsed = JSON.parse(line) as JsonRpcResultEnvelope;
          const waiterKey = parsed.id ?? "__null__";
          const waiter = this.waiters.get(waiterKey);
          if (waiter) {
            this.waiters.delete(waiterKey);
            waiter.resolve(parsed);
          }
        }
        idx = this.buffer.indexOf("\n");
      }
    });

    this.proc.stderr.setEncoding("utf8");
    this.proc.stderr.on("data", (chunk: string) => {
      this.stderrChunks.push(chunk);
    });

    this.proc.on("exit", (code, signal) => {
      this.closed = true;
      for (const [, waiter] of this.waiters) {
        waiter.reject(
          new Error(`MCP process exited unexpectedly (code=${code}, signal=${signal})`),
        );
      }
      this.waiters.clear();
    });
  }

  get stderr(): string {
    return this.stderrChunks.join("");
  }

  sendRaw(line: string): void {
    this.proc.stdin.write(line);
  }

  notify(method: string, params?: Record<string, unknown>): void {
    const msg = {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    };
    this.proc.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  request(
    id: string | number,
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 15_000,
  ): Promise<JsonRpcResultEnvelope> {
    if (this.closed) {
      return Promise.reject(new Error("MCP server already closed."));
    }
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        rejectPromise(new Error(`Timed out waiting for response id=${id} (${method})`));
      }, timeoutMs);

      this.waiters.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolvePromise(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          rejectPromise(err);
        },
      });

      const msg = {
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      };
      this.proc.stdin.write(`${JSON.stringify(msg)}\n`);
    });
  }

  async close(): Promise<number> {
    if (this.closed) return 0;
    return await new Promise((resolveExit) => {
      this.proc.once("exit", (code) => resolveExit(code ?? 0));
      this.proc.stdin.end();
    });
  }
}

function extractToolPayload(envelope: JsonRpcResultEnvelope): {
  readonly payload: Record<string, unknown>;
  readonly isError: boolean;
  readonly text: string;
} {
  assert.equal(
    envelope.error,
    undefined,
    `Unexpected JSON-RPC error: ${JSON.stringify(envelope.error)}`,
  );
  assert.ok(envelope.result, "Expected JSON-RPC result");
  const content = envelope.result.content as readonly {
    readonly type: string;
    readonly text: string;
  }[];
  assert.ok(Array.isArray(content) && content.length === 1);
  assert.equal(content[0]?.type, "text");
  const text = content[0]?.text ?? "";
  const parsedText = JSON.parse(text) as Record<string, unknown>;
  const structured = envelope.result.structuredContent as Record<string, unknown>;
  assert.deepEqual(structured, parsedText);
  return {
    payload: structured,
    isError: Boolean(envelope.result.isError),
    text,
  };
}

describe("@bcas/mcp JSON-RPC 2.0 & stdio server suite", () => {
  let baselineSnapshotBefore = "";
  let insightsSnapshotBefore = "";

  before(() => {
    baselineSnapshotBefore = readFileSync(V104_BASELINE_PATH, "utf8");
    insightsSnapshotBefore = readFileSync(INSIGHTS_PATH, "utf8");
  });

  after(() => {
    assert.equal(
      readFileSync(V104_BASELINE_PATH, "utf8"),
      baselineSnapshotBefore,
      "configs/v104-baseline.json must never be mutated",
    );
    assert.equal(
      readFileSync(INSIGHTS_PATH, "utf8"),
      insightsSnapshotBefore,
      "configs/insights.json must never be mutated",
    );
  });

  it("handles JSON-RPC lifecycle, notifications, errors, partial chunks, and multi-message chunks", async () => {
    const server = createBcasMcpServer();
    assert.equal(server.tools.length, BCAS_MCP_TOOLS.length);

    // Initialize version negotiation
    const initRes = handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0" },
        },
      },
      server,
    );
    assert.ok(initRes && "result" in initRes);
    const initResult = initRes.result as {
      protocolVersion: string;
      capabilities: { tools: Record<string, unknown> };
      serverInfo: { name: string; version: string };
    };
    assert.equal(initResult.protocolVersion, "2024-11-05");
    assert.deepEqual(initResult.serverInfo, { name: "bcas-mcp", version: "0.1.0" });
    assert.ok("tools" in initResult.capabilities);

    // notifications/initialized MUST return null (no response)
    const notifRes = handleJsonRpcMessage(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      server,
    );
    assert.equal(notifRes, null);

    // Protocol error codes
    const parseErr = server.handleLine("{bad json");
    assert.ok(parseErr && "error" in parseErr);
    assert.equal(parseErr.error.code, JsonRpcErrorCode.PARSE_ERROR);

    const invalidReq = handleJsonRpcMessage({ method: "ping", id: 2 }, server);
    assert.ok(invalidReq && "error" in invalidReq);
    assert.equal(invalidReq.error.code, JsonRpcErrorCode.INVALID_REQUEST);

    const unknownMethod = handleJsonRpcMessage(
      { jsonrpc: "2.0", id: 3, method: "resources/list" },
      server,
    );
    assert.ok(unknownMethod && "error" in unknownMethod);
    assert.equal(unknownMethod.error.code, JsonRpcErrorCode.METHOD_NOT_FOUND);

    const badToolParams = handleJsonRpcMessage(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "ping", arguments: [] } },
      server,
    );
    assert.ok(badToolParams && "error" in badToolParams);
    assert.equal(badToolParams.error.code, JsonRpcErrorCode.INVALID_PARAMS);

    const unknownTool = handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "no_such_tool", arguments: {} },
      },
      server,
    );
    assert.ok(unknownTool && "error" in unknownTool);
    assert.equal(unknownTool.error.code, JsonRpcErrorCode.INVALID_PARAMS);

    // Stdio stream framing: partial chunks + multi-message chunk + EOF flush
    const input = new PassThrough();
    const output = new PassThrough();
    const emitted: JsonRpcResponse[] = [];
    let outBuf = "";
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => {
      outBuf += chunk;
      let idx = outBuf.indexOf("\n");
      while (idx !== -1) {
        const line = outBuf.slice(0, idx);
        outBuf = outBuf.slice(idx + 1);
        if (line.trim().length > 0) {
          emitted.push(JSON.parse(line) as JsonRpcResponse);
        }
        idx = outBuf.indexOf("\n");
      }
    });

    const transport = attachStdioTransport(server, { input, output });
    const ping1 = JSON.stringify({ jsonrpc: "2.0", id: 10, method: "ping" });
    const notif = JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" });
    const ping2 = JSON.stringify({ jsonrpc: "2.0", id: 11, method: "ping" });
    const ping3 = JSON.stringify({ jsonrpc: "2.0", id: 12, method: "ping" });

    // Split ping1 across two partial chunks, then send notif + ping2 together, then ping3 without trailing \n
    input.write(ping1.slice(0, 12));
    assert.equal(emitted.length, 0);
    input.write(`${ping1.slice(12)}\n${notif}\n${ping2}\n`);
    assert.equal(emitted.length, 2);
    const endPromise = once(input, "end");
    input.end(ping3);
    await endPromise;
    transport.stop();

    assert.equal(emitted.length, 3);
    assert.deepEqual(
      emitted.map((m) => m.id),
      [10, 11, 12],
    );
  });

  it("spawns bcas-mcp over stdio, completes MCP handshake, and executes all 6 tools + error cases", async () => {
    assert.equal(existsSync(MCP_BIN), true, "Expected node_modules/.bin/bcas-mcp symlink");

    const client = new StdioMcpTestClient(process.execPath, [SERVER_ENTRY]);

    try {
      // 1) initialize -> notifications/initialized -> ping -> tools/list
      const init = await client.request(1, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "bcas-mcp-test", version: "0.1.0" },
      });
      assert.equal(init.error, undefined);
      assert.equal(init.result?.protocolVersion, "2025-03-26");
      assert.deepEqual(init.result?.serverInfo, { name: "bcas-mcp", version: "0.1.0" });

      client.notify("notifications/initialized");

      const ping = await client.request(2, "ping");
      assert.deepEqual(ping.result, {});

      const listed = await client.request(3, "tools/list");
      const tools = (listed.result?.tools ?? []) as readonly {
        name: string;
        inputSchema: unknown;
      }[];
      assert.equal(tools.length, BCAS_MCP_TOOLS.length);
      assert.deepEqual(
        tools.map((t) => t.name),
        [
          "get_invariants",
          "run_simulation",
          "test_selection_filter",
          "run_intervention_trial",
          "mutate_causal_chain",
          "get_equations",
          "compare_worlds",
          "manage_patches",
          "plugin_start",
          "bundle_html",
        ],
      );

      // 2) Tool 1: get_invariants (default + live evaluate_baseline)
      const invRes = extractToolPayload(
        await client.request(4, "tools/call", { name: "get_invariants", arguments: {} }),
      );
      assert.equal(invRes.isError, false);
      assert.ok(
        invRes.text.length < 6_000,
        `get_invariants too verbose: ${invRes.text.length} chars`,
      );
      const invBaseline = invRes.payload.baseline as Record<string, unknown>;
      assert.equal(invBaseline.valid, true);
      assert.equal(invBaseline.totalChecks, REALITY_CHECK_SPECS.length);
      assert.equal(
        invBaseline.expectedPassing,
        REALITY_CHECK_SPECS.filter((c) => !c.knownPuzzle).length,
      );
      const invChecks = invRes.payload.checks as readonly { id: string; knownPuzzle: boolean }[];
      assert.equal(invChecks.length, REALITY_CHECK_SPECS.length);
      assert.equal(invChecks.find((c) => c.id === "dem6569")?.knownPuzzle, true);
      const invInsights = invRes.payload.insights as { totalEntries: number; entries: unknown[] };
      assert.equal(invInsights.totalEntries, RAW_V104_INSIGHTS.entries.length);
      assert.equal(invInsights.entries.length, RAW_V104_INSIGHTS.entries.length);

      const invEvalRes = extractToolPayload(
        await client.request(401, "tools/call", {
          name: "get_invariants",
          arguments: { evaluate_baseline: true, sample_size: 2_000 },
        }),
      );
      assert.equal(invEvalRes.isError, false);
      const evalBaseline = invEvalRes.payload.baseline as {
        evaluated: boolean;
        scorecard?: { totalCount: number };
      };
      assert.equal(evalBaseline.evaluated, true);
      assert.equal(evalBaseline.scorecard?.totalCount, REALITY_CHECK_SPECS.length);

      // 3) Tool 2: run_simulation (fast sample_size=4000, baseline & AD-disabled patch)
      const simBase = extractToolPayload(
        await client.request(5, "tools/call", {
          name: "run_simulation",
          arguments: { sample_size: 4_000, seed: 7 },
        }),
      );
      assert.equal(simBase.isError, false);
      assert.ok(simBase.text.length < 6_000);
      const simScorecard = simBase.payload.scorecard as {
        passCount: number;
        totalCount: number;
        checks: readonly { id: string; simulated: number | null }[];
      };
      assert.equal(simScorecard.totalCount, REALITY_CHECK_SPECS.length);
      assert.ok(simScorecard.passCount >= 8);
      const simSummary = simBase.payload.summary as {
        livingCount: number;
        biomarkers: { amyloidPosPct: number };
        mortality: { medianCohortDeathAge: number };
      };
      assert.ok(simSummary.livingCount > 2_000);
      assert.ok(simSummary.biomarkers.amyloidPosPct > 5);
      assert.ok(simSummary.mortality.medianCohortDeathAge > 75);

      const simNoAd = extractToolPayload(
        await client.request(6, "tools/call", {
          name: "run_simulation",
          arguments: { config_patch: { ad: false }, sample_size: 4_000, seed: 7 },
        }),
      );
      assert.equal(simNoAd.isError, false);
      const noAdChecks = (
        simNoAd.payload.scorecard as { checks: readonly { id: string; simulated: number }[] }
      ).checks;
      assert.equal(noAdChecks.find((c) => c.id === "ab8089")?.simulated, 0);

      // 4) Tool 3: test_selection_filter (SuperAger attenuation + slope_maintainer Jaccard)
      const selRes = extractToolPayload(
        await client.request(7, "tools/call", {
          name: "test_selection_filter",
          arguments: {
            selection_strategy: "superager",
            age_range: [80, 100],
            sample_size: 200,
            world_size: 8_000,
            target_correlation: "hip:mem",
            criterion_basis: "true",
            seed: 7,
          },
        }),
      );
      assert.equal(selRes.isError, false);
      assert.ok(selRes.text.length < 6_000);
      assert.ok((selRes.payload.qualifyingN as number) > 0);
      assert.ok((selRes.payload.selectedN as number) > 0);
      assert.ok(
        (selRes.payload.truePopulationR as number) > (selRes.payload.trueSampleR as number),
        "Expected selection attenuation under SuperAger filter",
      );
      assert.ok((selRes.payload.attenuationPct as number) > 20);

      const maintRes = extractToolPayload(
        await client.request(8, "tools/call", {
          name: "test_selection_filter",
          arguments: {
            selection_strategy: "slope_maintainer",
            age_range: [75, 100],
            sample_size: 1_000,
            world_size: 8_000,
            criterion_basis: "measured",
            seed: 7,
          },
        }),
      );
      assert.equal(maintRes.isError, false);
      const jaccard = maintRes.payload.longitudinalJaccard as { selectedJaccard: number };
      assert.ok(jaccard.selectedJaccard > 0.1 && jaccard.selectedJaccard < 0.65);

      // 5) Tool 4: run_intervention_trial (expanded AD anti-amyloid & 0% null)
      const trialRes = extractToolPayload(
        await client.request(9, "tools/call", {
          name: "run_intervention_trial",
          arguments: {
            target: "amy",
            efficacy_pct: 100,
            duration_years: 10,
            selection_strategy: "a4_like",
            trial_size: 400,
            world_size: 12_000,
            adx: true,
            seed: 7,
          },
        }),
      );
      assert.equal(trialRes.isError, false);
      assert.ok(trialRes.text.length < 6_000);
      assert.equal(trialRes.payload.adx, true);
      assert.ok((trialRes.payload.totalParticipants as number) >= 300);
      assert.ok((trialRes.payload.counterfactualUntreatedDiffTrue as number) > 0.015);
      assert.equal(typeof trialRes.payload.welchT, "number");
      assert.equal(typeof trialRes.payload.welchDf, "number");
      assert.equal(typeof trialRes.payload.welchPValue, "number");
      assert.ok((trialRes.payload.counterfactualTruePValue as number) < 1e-6);

      const nullTrialRes = extractToolPayload(
        await client.request(10, "tools/call", {
          name: "run_intervention_trial",
          arguments: {
            target: "amy",
            efficacy_pct: 0,
            duration_years: 6,
            selection_strategy: "random",
            trial_size: 200,
            world_size: 5_000,
            seed: 7,
          },
        }),
      );
      assert.equal(nullTrialRes.isError, false);
      assert.equal(nullTrialRes.payload.counterfactualUntreatedDiffTrue, 0);
      assert.equal(nullTrialRes.payload.counterfactualUntreatedDiffObserved, 0);

      // 6) Tool 5: mutate_causal_chain (no-op zero delta, LATE off, ad_cascade_expanded)
      const noopMut = extractToolPayload(
        await client.request(11, "tools/call", {
          name: "mutate_causal_chain",
          arguments: {
            chain_id: "late",
            param_patch: {},
            sample_size: 4_000,
            seed: 7,
          },
        }),
      );
      assert.equal(noopMut.isError, false);
      assert.equal(noopMut.payload.hasRegressions, false);
      const noopDeltas = noopMut.payload.deltas as readonly { delta: number }[];
      for (const d of noopDeltas) {
        assert.equal(d.delta, 0);
      }

      const lateOffMut = extractToolPayload(
        await client.request(12, "tools/call", {
          name: "mutate_causal_chain",
          arguments: {
            chain_id: "late",
            param_patch: { late: false },
            sample_size: 4_000,
            seed: 7,
          },
        }),
      );
      assert.equal(lateOffMut.isError, false);
      const lateDiag = lateOffMut.payload.diagnostics as {
        valid: boolean;
        dag: { hasCycle: boolean; order: readonly string[] };
      };
      assert.equal(lateDiag.valid, true);
      assert.equal(lateDiag.dag.hasCycle, false);
      assert.equal(lateDiag.dag.order.length, DEFAULT_CHAIN_REGISTRY.getOrdered().length);
      const lateDemDelta = (
        lateOffMut.payload.deltas as readonly { id: string; delta: number }[]
      ).find((d) => d.id === "dem90p");
      assert.ok(lateDemDelta && lateDemDelta.delta < 0);

      const adxMut = extractToolPayload(
        await client.request(13, "tools/call", {
          name: "mutate_causal_chain",
          arguments: {
            chain_id: "ad_cascade_expanded",
            param_patch: { adx: true, xwL: 0.5, xwC: 0.5 },
            sample_size: 4_000,
            seed: 7,
          },
        }),
      );
      assert.equal(adxMut.isError, false);

      // 7) Tool 6: get_equations (default, compact, filtered, + patched)
      const eqBase = extractToolPayload(
        await client.request(14, "tools/call", { name: "get_equations", arguments: {} }),
      );
      assert.equal(eqBase.isError, false);
      assert.ok(
        eqBase.text.length < 10_000,
        `get_equations full payload too verbose: ${eqBase.text.length} chars`,
      );
      assert.ok((eqBase.payload.activeChains as readonly string[]).includes("ad_cascade_basic"));
      assert.ok(
        (eqBase.payload.inactiveChains as readonly string[]).includes("ad_cascade_expanded"),
      );

      const eqCompact = extractToolPayload(
        await client.request(1401, "tools/call", {
          name: "get_equations",
          arguments: { detail: "compact" },
        }),
      );
      assert.equal(eqCompact.isError, false);
      assert.ok(
        eqCompact.text.length < 4_500,
        `get_equations compact payload too verbose: ${eqCompact.text.length} chars`,
      );

      const eqFiltered = extractToolPayload(
        await client.request(1402, "tools/call", {
          name: "get_equations",
          arguments: { detail: "compact", chains_filter: ["cardiovascular"] },
        }),
      );
      assert.equal(eqFiltered.isError, false);
      assert.deepEqual(Object.keys(eqFiltered.payload.chains as Record<string, unknown>), [
        "cardiovascular",
      ]);
      assert.ok(eqFiltered.text.length < 1_500);

      // 8) Tool 8: manage_patches (federated IDs, v104/v105 aliases, #digest pin, diff, use, revert)
      const patchTmp = mkdtempSync(join(tmpdir(), "bcas-mcp-patch-"));
      try {
        const st = extractToolPayload(
          await client.request(1500, "tools/call", {
            name: "manage_patches",
            arguments: { action: "status", patch_dir: patchTmp },
          }),
        );
        assert.equal(st.isError, false);
        assert.equal(st.payload.activePatchId, "bcas.core/world@105.0.0");
        assert.equal(st.payload.stablePatchId, "bcas.core/world@105.0.0");

        const insp = extractToolPayload(
          await client.request(1504, "tools/call", {
            name: "manage_patches",
            arguments: { action: "inspect", patch_id: "v105", patch_dir: patchTmp },
          }),
        );
        assert.equal(insp.isError, false);
        const inspPatch = insp.payload.patch as { id: string; contentDigest: string };
        assert.equal(inspPatch.id, "bcas.core/world@105.0.0");
        assert.match(inspPatch.contentDigest, /^sha256:[a-f0-9]{64}$/);
        const pinRef = `${inspPatch.id}#${inspPatch.contentDigest.slice(7, 15)}`;
        const inspPin = extractToolPayload(
          await client.request(1505, "tools/call", {
            name: "manage_patches",
            arguments: { action: "inspect", patch_id: pinRef, patch_dir: patchTmp },
          }),
        );
        assert.equal(inspPin.isError, false);
        assert.equal(inspPin.payload.matchedBy, "digest_pin");

        const df = extractToolPayload(
          await client.request(1501, "tools/call", {
            name: "manage_patches",
            arguments: {
              action: "diff",
              patch_id: "v104",
              compare_to_id: "v105",
              patch_dir: patchTmp,
            },
          }),
        );
        assert.equal(df.isError, false);
        assert.equal((df.payload.diff as { totalChanges: number }).totalChanges, 3);

        const use104 = extractToolPayload(
          await client.request(1502, "tools/call", {
            name: "manage_patches",
            arguments: { action: "use", patch_id: "v104", patch_dir: patchTmp },
          }),
        );
        assert.equal(use104.isError, false);
        assert.equal(use104.payload.activePatchId, "bcas.core/world@104.0.0");

        const rev = extractToolPayload(
          await client.request(1503, "tools/call", {
            name: "manage_patches",
            arguments: { action: "revert", patch_dir: patchTmp },
          }),
        );
        assert.equal(rev.isError, false);
        assert.equal(rev.payload.activePatchId, "bcas.core/world@105.0.0");
      } finally {
        rmSync(patchTmp, { recursive: true, force: true });
      }

      const eqPatched = extractToolPayload(
        await client.request(15, "tools/call", {
          name: "get_equations",
          arguments: { config_patch: { ad: false, adx: true, late: false } },
        }),
      );
      assert.equal(eqPatched.isError, false);
      const patchedActive = eqPatched.payload.activeChains as readonly string[];
      assert.ok(patchedActive.includes("ad_cascade_expanded"));
      assert.ok(!patchedActive.includes("ad_cascade_basic"));
      assert.ok(!patchedActive.includes("late"));

      // 7b) Tool 7: compare_worlds (paired counterfactual across strata)
      const cmpRes = extractToolPayload(
        await client.request(1501, "tools/call", {
          name: "compare_worlds",
          arguments: {
            candidate_patch: { child: true },
            age_min: 80,
            age_max: 90,
            strata_preset: "sex",
            sample_size: 4_000,
            seed: 7,
          },
        }),
      );
      assert.equal(cmpRes.isError, false);
      assert.ok(cmpRes.text.length < 6_000);
      const cmpOverall = cmpRes.payload.overall as {
        transitions: { diedInChildhoodInCandidateCount: number };
      };
      assert.ok(cmpOverall.transitions.diedInChildhoodInCandidateCount > 0);
      assert.equal((cmpRes.payload.strata as unknown[]).length, 2);

      // 8) Error responses over stdio
      const badMethod = await client.request(16, "unknown/method");
      assert.equal(badMethod.error?.code, JsonRpcErrorCode.METHOD_NOT_FOUND);

      const badTool = await client.request(17, "tools/call", {
        name: "unknown_tool",
        arguments: {},
      });
      assert.equal(badTool.error?.code, JsonRpcErrorCode.INVALID_PARAMS);

      const outOfRangeSim = extractToolPayload(
        await client.request(18, "tools/call", {
          name: "run_simulation",
          arguments: { config_patch: { mort70: 99 }, sample_size: 1_000 },
        }),
      );
      assert.equal(outOfRangeSim.isError, true);
      assert.equal(outOfRangeSim.payload.ok, false);

      const conflictAdSim = extractToolPayload(
        await client.request(19, "tools/call", {
          name: "run_simulation",
          arguments: { config_patch: { adx: true }, sample_size: 1_000 },
        }),
      );
      assert.equal(conflictAdSim.isError, true);

      const foreignChainParam = extractToolPayload(
        await client.request(20, "tools/call", {
          name: "mutate_causal_chain",
          arguments: { chain_id: "late", param_patch: { mort70: 1.5 }, sample_size: 1_000 },
        }),
      );
      assert.equal(foreignChainParam.isError, true);

      const badEfficacy = extractToolPayload(
        await client.request(21, "tools/call", {
          name: "run_intervention_trial",
          arguments: { target: "sleep", efficacy_pct: 50 },
        }),
      );
      assert.equal(badEfficacy.isError, true);

      const badAgeRange = extractToolPayload(
        await client.request(22, "tools/call", {
          name: "test_selection_filter",
          arguments: { selection_strategy: "superager", age_range: [95, 75] },
        }),
      );
      assert.equal(badAgeRange.isError, true);

      const badEqPatch = extractToolPayload(
        await client.request(23, "tools/call", {
          name: "get_equations",
          arguments: { config_patch: { unknownParam: 1 } },
        }),
      );
      assert.equal(badEqPatch.isError, true);

      assert.equal(client.stderr, "", `Unexpected stderr output: ${client.stderr}`);

      // Tool 9: plugin_start (turnkey external plugin + agent setup over MCP)
      const pluginTmpRoot = mkdtempSync(join(tmpdir(), "bcas-mcp-plugin-start-"));
      const pluginWsDir = join(pluginTmpRoot, "tau-seed-plugin");
      try {
        const psRes = extractToolPayload(
          await client.request(24, "tools/call", {
            name: "plugin_start",
            arguments: {
              dir: pluginWsDir,
              plugin_type: "chain",
              plugin_id: "tau_seed",
              hypothesis: "Tau seeding accelerates cortical atrophy",
              detail: "full",
            },
          }),
        );
        assert.equal(psRes.isError, false, JSON.stringify(psRes.payload));
        assert.equal(psRes.payload.ok, true);
        assert.equal(psRes.payload.initializedNow, true);
        assert.equal(psRes.payload.agentConfigured, true);
        assert.equal(existsSync(join(pluginWsDir, "bcas.config.json")), true);
        assert.equal(existsSync(join(pluginWsDir, ".agents/skills/bcas/SKILL.md")), true);
        assert.equal(existsSync(join(pluginWsDir, ".mcp.json")), true);
        assert.equal(existsSync(join(pluginWsDir, "AGENTS.md")), true);
        assert.equal(existsSync(join(pluginWsDir, "chains/tau_seed.ts")), true);
        assert.equal(existsSync(join(pluginWsDir, "ledger/specs/tau-seed.md")), true);
        const loadedPlugins = psRes.payload.loadedPlugins as { chains?: string[] };
        assert.ok(loadedPlugins.chains?.includes("tau_seed"));

        // Tool 10: bundle_html (package plugin_start workspace into standalone HTML)
        const bundledHtmlPath = join(pluginTmpRoot, "tau-seed-detached.html");
        const bhRes = extractToolPayload(
          await client.request(25, "tools/call", {
            name: "bundle_html",
            arguments: {
              workspace_dir: pluginWsDir,
              out_path: bundledHtmlPath,
            },
          }),
        );
        assert.equal(bhRes.isError, false, JSON.stringify(bhRes.payload));
        assert.equal(bhRes.payload.ok, true);
        assert.equal(existsSync(bundledHtmlPath), true);
        const bundledHtml = readFileSync(bundledHtmlPath, "utf8");
        assert.ok(bundledHtml.includes("bcas-standalone-data"));
        assert.ok(bundledHtml.includes("bcas-worker-source"));
        assert.ok(bundledHtml.includes("tau_seed"));
      } finally {
        rmSync(pluginTmpRoot, { recursive: true, force: true });
      }
    } finally {
      const exitCode = await client.close();
      assert.equal(exitCode, 0);
    }

    // Also verify node_modules/.bin/bcas-mcp executable works directly
    const binClient = new StdioMcpTestClient(MCP_BIN, []);
    try {
      const binInit = await binClient.request(1, "initialize", { protocolVersion: "2025-03-26" });
      assert.equal(binInit.error, undefined);
      assert.deepEqual(binInit.result?.serverInfo, { name: "bcas-mcp", version: "0.1.0" });
      assert.equal(binClient.stderr, "");
    } finally {
      const binCode = await binClient.close();
      assert.equal(binCode, 0);
    }
  });

  it("supports detail=compact responses and custom lab chain/check registry injection", () => {
    const customChain = defineCausalChain({
      id: "mcp_custom_chain",
      label: "MCP Custom Chain",
      dependsOn: ["aging"],
      paramsSchema: [
        {
          key: "shift",
          label: "Annual memory shift",
          type: "number",
          group: "mcp_custom_chain",
          default: -0.01,
          min: -0.2,
          max: 0.2,
          unit: "SD/yr",
          basis: "exploratory",
          description: "Test custom shift",
        },
      ],
      hooks: {
        stepYear(state, delta) {
          if (state.age >= 60) delta.dMem = Number(state.extParams.shift ?? -0.01);
        },
      },
      describeEquations: () => ["dMem/yr = ext.shift (age >= 60)"],
    });

    const customCheck = defineRealityCheck({
      id: "mcp_custom_check",
      label: "MCP Custom Check",
      cohort: "Living",
      target: "0 to 100%",
      min: 0,
      max: 100,
      reference: 50,
      unit: "%",
      source: "Synthetic MCP test",
      basis: "exploratory",
      evaluate: (w) => ({ value: w.count > 0 ? 50 : null, sampleSize: w.count }),
    });

    const server = createBcasMcpServer({
      chainRegistry: createDefaultChainRegistry().register(customChain),
      realityCheckRegistry: createDefaultRealityCheckRegistry().register(customCheck),
    });

    const compactInv = handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 101,
        method: "tools/call",
        params: { name: "get_invariants", arguments: { detail: "compact" } },
      },
      server,
    );
    assert.ok(compactInv && "result" in compactInv);
    const invPayload = extractToolPayload(compactInv as unknown as JsonRpcResultEnvelope).payload;
    assert.equal(invPayload.ok, true);
    assert.ok(Array.isArray(invPayload.checks) && invPayload.checks.length === 13);
    assert.equal(invPayload.insights, undefined);

    const compactMut = handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 102,
        method: "tools/call",
        params: {
          name: "mutate_causal_chain",
          arguments: {
            chain_id: "mcp_custom_chain",
            param_patch: { shift: -0.05 },
            sample_size: 1000,
            detail: "compact",
          },
        },
      },
      server,
    );
    assert.ok(compactMut && "result" in compactMut);
    const mutPayload = extractToolPayload(compactMut as unknown as JsonRpcResultEnvelope).payload;
    assert.equal(mutPayload.ok, true);
    assert.equal(mutPayload.totalCount, 13);
    assert.equal(mutPayload.deltas, undefined);

    const compactEq = handleJsonRpcMessage(
      {
        jsonrpc: "2.0",
        id: 103,
        method: "tools/call",
        params: { name: "get_equations", arguments: { detail: "compact" } },
      },
      server,
    );
    assert.ok(compactEq && "result" in compactEq);
    const eqPayload = extractToolPayload(compactEq as unknown as JsonRpcResultEnvelope).payload;
    assert.equal(eqPayload.ok, true);
    assert.ok((eqPayload.activeChains as string[]).includes("mcp_custom_chain"));
    assert.equal(eqPayload.mortality, undefined);
  });
});
