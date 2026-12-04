import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildPackages } from "../../../scripts/build-packages.ts";
import type { CreateSpecOutput, RunSpecOutput } from "./agent-cycle.ts";
import type { CheckCommandOutput } from "./check.ts";
import { cleanGitEnv } from "./ledger.ts";
import { generateSkillBundle, type SkillBundleFiles } from "./skill-gen.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const CLI_ENTRY = resolve(REPO_ROOT, "packages/cli/src/cli.ts");
const SKILLS_DIR = resolve(REPO_ROOT, "skills/bcas");

function runBcas(args: readonly string[], cwd: string = REPO_ROOT) {
  const res = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd,
    env: cleanGitEnv(),
    encoding: "utf8",
    timeout: 60_000,
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

describe("@bcas/cli 5-stage agent cycle, zero-drift skill, init-agent & publishable node_modules packaging", () => {
  let tmpDir = "";

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "bcas-m4-test-"));
  });

  after(() => {
    if (tmpDir && existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("keeps committed skills/bcas/ byte-identical to generateSkillBundle() and configures agents via init-agent", () => {
    const generated = generateSkillBundle();
    for (const relPath of Object.keys(generated) as (keyof SkillBundleFiles)[]) {
      const committedPath = join(SKILLS_DIR, relPath);
      assert.equal(existsSync(committedPath), true, `Missing skill file ${committedPath}`);
      assert.equal(
        readFileSync(committedPath, "utf8"),
        generated[relPath],
        `Skill drift detected in ${relPath}; run "npm run sync:skills" (or "npx bcas generate-skill-docs")`,
      );
    }

    const agentDir = join(tmpDir, "agent-target");
    mkdirSync(agentDir, { recursive: true });
    const initAll = runBcas(["init-agent", "--target", "all", "--dir", agentDir, "--json"]);
    assert.equal(initAll.status, 0, initAll.stderr);
    assert.equal(existsSync(join(agentDir, ".agents/skills/bcas/SKILL.md")), true);
    assert.equal(
      existsSync(join(agentDir, ".agents/skills/bcas/references/chains-and-hooks.md")),
      true,
    );
    assert.equal(existsSync(join(agentDir, ".mcp.json")), true);
    const mcpJson = JSON.parse(readFileSync(join(agentDir, ".mcp.json"), "utf8")) as {
      mcpServers?: { bcas?: { command?: string } };
    };
    assert.equal(mcpJson.mcpServers?.bcas?.command, "bcas-mcp");

    // Verify idempotency of AGENTS.md rules pointer
    const initRulesAgain = runBcas(["init-agent", "--target", "rules", "--dir", agentDir]);
    assert.equal(initRulesAgain.status, 0, initRulesAgain.stderr);
    const agentsMd = readFileSync(join(agentDir, "AGENTS.md"), "utf8");
    const markerCount = agentsMd.split("<!-- bcas:start -->").length - 1;
    assert.equal(markerCount, 1);
  });

  it("executes the 5-stage spec -> git worktree -> pluggable harness -> verify -> mockup cycle", () => {
    const repoWs = join(tmpDir, "git-lab");
    assert.equal(runBcas(["init", repoWs, "--name", "cycle-lab"]).status, 0);

    const scopeDir = join(repoWs, "node_modules/@bcas");
    mkdirSync(scopeDir, { recursive: true });
    symlinkSync(join(REPO_ROOT, "packages/core"), join(scopeDir, "core"));
    symlinkSync(join(REPO_ROOT, "packages/stages"), join(scopeDir, "stages"));

    const gitRun = (gitArgs: readonly string[]) => {
      const r = spawnSync("git", [...gitArgs], {
        cwd: repoWs,
        env: cleanGitEnv(),
        encoding: "utf8",
      });
      assert.equal(r.status, 0, `git ${gitArgs.join(" ")} failed: ${r.stderr}`);
    };
    gitRun(["init"]);
    gitRun(["config", "user.email", "bcas@example.com"]);
    gitRun(["config", "user.name", "BCAS Test"]);
    gitRun(["config", "commit.gpgsign", "false"]);
    gitRun(["add", "bcas.config.json", "package.json", "README.md", ".gitignore", "ledger"]);
    gitRun(["commit", "-m", "init lab"]);

    const specRes = runBcas([
      "spec",
      "caa-risk",
      "--type",
      "chain",
      "--hypothesis",
      "CAA elevates WMH progression",
      "--citation",
      "Boyle et al. (2021)",
      "--target",
      "cardiovascular",
      "--workspace",
      repoWs,
      "--json",
    ]);
    assert.equal(specRes.status, 0, specRes.stderr);
    const specOut = JSON.parse(specRes.stdout) as CreateSpecOutput;
    assert.equal(existsSync(specOut.specPath), true);

    const dryRes = runBcas([
      "run-spec",
      specOut.specPath,
      "--worktree",
      "--dry-run",
      "--workspace",
      repoWs,
      "--json",
    ]);
    assert.equal(dryRes.status, 0, dryRes.stderr);
    const dryOut = JSON.parse(dryRes.stdout) as RunSpecOutput;
    assert.equal(dryOut.status, "dry_run");
    assert.ok(dryOut.branchName?.startsWith("exp/caa-risk-"));
    assert.equal(existsSync(dryOut.promptPath), true);
    assert.ok(readFileSync(dryOut.promptPath, "utf8").length < 6_000);

    // Custom shell harness scaffolds a chain directly inside $BCAS_WORKTREE_DIR
    const harnessCmd = `${JSON.stringify(process.execPath)} ${JSON.stringify(CLI_ENTRY)} scaffold chain caa_risk --workspace "$BCAS_WORKTREE_DIR"`;
    const runRes = runBcas([
      "run-spec",
      specOut.specPath,
      "--worktree",
      "--draft",
      "--harness",
      "custom",
      "--harness-cmd",
      harnessCmd,
      "--workspace",
      repoWs,
      "--json",
    ]);
    assert.ok(runRes.status === 0 || runRes.status === 1, runRes.stderr);
    const runOut = JSON.parse(runRes.stdout) as RunSpecOutput;
    assert.ok(
      runOut.status === "draft_verified" || runOut.status === "puzzle_conflict",
      `Unexpected run-spec status: ${runOut.status} (${runOut.error})`,
    );
    assert.equal(existsSync(join(runOut.workDir, "chains/caa_risk.ts")), true);
    assert.ok(runOut.mockupPath && existsSync(runOut.mockupPath));
    const traceLines = readFileSync(runOut.tracePath, "utf8")
      .trim()
      .split("\n")
      .map((l) => (JSON.parse(l) as { phase: string }).phase);
    for (const phase of [
      "spec_loaded",
      "worktree_created",
      "prompt_compiled",
      "harness_invoked",
      "harness_completed",
      "lint_verified",
      "simulation_verified",
      "mockup_rendered",
    ]) {
      assert.ok(traceLines.includes(phase), `Missing trace phase "${phase}"`);
    }
  });

  it("builds publishable compiled packages and runs cleanly from outside the repo via node_modules", () => {
    const distOut = join(tmpDir, "dist-pkgs");
    const built = buildPackages({ repoRoot: REPO_ROOT, outDir: distOut, quiet: true });
    assert.deepEqual(built.packages, ["core", "stages", "cli", "mcp", "bcas"]);

    const extLab = join(tmpDir, "external-lab");
    const nm = join(extLab, "node_modules");
    mkdirSync(join(nm, "@bcas"), { recursive: true });
    cpSync(join(distOut, "core"), join(nm, "@bcas/core"), { recursive: true });
    cpSync(join(distOut, "stages"), join(nm, "@bcas/stages"), { recursive: true });
    cpSync(join(distOut, "cli"), join(nm, "@bcas/cli"), { recursive: true });
    cpSync(join(distOut, "mcp"), join(nm, "@bcas/mcp"), { recursive: true });
    cpSync(join(distOut, "bcas"), join(nm, "bcas"), { recursive: true });

    const bcasBin = join(nm, "bcas/bin/bcas.js");
    const execExt = (args: readonly string[]) =>
      spawnSync(process.execPath, [bcasBin, ...args], {
        cwd: extLab,
        encoding: "utf8",
        timeout: 60_000,
      });

    const initOut = execExt(["init", extLab, "--name", "published-lab"]);
    assert.equal(initOut.status, 0, initOut.stderr);

    const scOut = execExt(["scaffold", "chain", "ext_chain", "--workspace", extLab]);
    assert.equal(scOut.status, 0, scOut.stderr);

    const skillOut = execExt(["init-agent", "--target", "skill", "--dir", extLab]);
    assert.equal(skillOut.status, 0, skillOut.stderr);
    assert.equal(existsSync(join(extLab, ".agents/skills/bcas/SKILL.md")), true);

    // Run native .ts lab plugin importing compiled @bcas/core from node_modules/
    const checkOut = execExt(["check", "--workspace", extLab, "--N", "1200", "--json"]);
    assert.ok(checkOut.status === 0 || checkOut.status === 1, checkOut.stderr);
    const parsedCheck = JSON.parse(checkOut.stdout) as CheckCommandOutput;
    assert.equal(parsedCheck.parity.ok, true);
    assert.ok(parsedCheck.customPlugins.chains.includes("ext_chain"));

    // Verify programmatic ESM import("bcas") from node_modules works without TS stripping errors
    const importRes = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        'import { runWorld } from "bcas"; if (typeof runWorld !== "function") process.exit(1);',
      ],
      { cwd: extLab, encoding: "utf8", timeout: 30_000 },
    );
    assert.equal(importRes.status, 0, importRes.stderr);
  });
});
