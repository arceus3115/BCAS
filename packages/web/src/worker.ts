import type { CausalChainPlugin, RealityCheckPlugin, WorldParams } from "@bcas/core";
import type { StagePlugin } from "@bcas/stages";
import type {
  WorkerRequest,
  WorkerResponse,
  WorkspaceManifest,
  WorldSpaghettiData,
} from "./protocol.ts";
import {
  applyLoadedWorkspaceToSession,
  createWorkerSessionState,
  extractWorkspacePluginsFromModule,
  handleWorkerRequest,
} from "./worker-core.ts";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;
const sessionState = createWorkerSessionState();

function collectSpaghettiTransferables(spag: WorldSpaghettiData): Transferable[] {
  const seen = new Set<ArrayBufferLike>();
  const out: Transferable[] = [];
  const pushBuf = (view: ArrayBufferView): void => {
    if (view.buffer instanceof ArrayBuffer && !seen.has(view.buffer)) {
      seen.add(view.buffer);
      out.push(view.buffer);
    }
  };
  pushBuf(spag.samplePersonIds);
  pushBuf(spag.sampleDeathAge);
  pushBuf(spag.sampleDementiaAge);
  pushBuf(spag.sampleStudyAge);
  pushBuf(spag.sampleFlags);
  pushBuf(spag.values);
  return out;
}

function getTransferables(response: WorkerResponse): Transferable[] {
  if (response.type !== "result") return [];
  if (response.action === "runWorld") {
    return collectSpaghettiTransferables(response.data.spaghetti);
  }
  if (response.action === "getWorldSpaghetti") {
    return collectSpaghettiTransferables(response.data);
  }
  return [];
}

export interface EmbeddedPluginRegistration {
  readonly kind: "chain" | "stage" | "check";
  readonly fileName: string;
  readonly load: (importer: (spec: string) => Record<string, unknown>) => Record<string, unknown>;
}

async function handleLoadWorkspaceAsync(
  id: number,
  manifest: WorkspaceManifest,
): Promise<WorkerResponse> {
  try {
    const chains: CausalChainPlugin<WorldParams>[] = [];
    const stages: StagePlugin<unknown, unknown>[] = [];
    const checks: RealityCheckPlugin[] = [];
    const warnings: string[] = [];

    const globalScope = globalThis as {
      readonly __BCAS_EMBEDDED_PLUGINS__?: readonly EmbeddedPluginRegistration[];
      readonly __bcasImport?: (spec: string) => Record<string, unknown>;
    };
    const embedded = globalScope.__BCAS_EMBEDDED_PLUGINS__;
    const importer = globalScope.__bcasImport;
    if (Array.isArray(embedded) && embedded.length > 0 && typeof importer === "function") {
      for (const entry of embedded) {
        try {
          const mod = entry.load(importer);
          const extracted = extractWorkspacePluginsFromModule(mod, entry.kind);
          chains.push(...extracted.chains);
          stages.push(...extracted.stages);
          checks.push(...extracted.checks);
        } catch (err: unknown) {
          warnings.push(
            `Failed to load embedded ${entry.kind} plugin ${entry.fileName}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    const loadKind = async (urls: readonly string[], kind: "chain" | "stage" | "check") => {
      for (const rawUrl of urls) {
        try {
          const resolvedUrl = new URL(rawUrl, workerScope.location.origin).href;
          const mod = (await import(/* @vite-ignore */ resolvedUrl)) as Record<string, unknown>;
          const extracted = extractWorkspacePluginsFromModule(mod, kind);
          chains.push(...extracted.chains);
          stages.push(...extracted.stages);
          checks.push(...extracted.checks);
        } catch (err: unknown) {
          warnings.push(
            `Failed to load ${kind} plugin ${rawUrl}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    };

    await loadKind(manifest.chains, "chain");
    await loadKind(manifest.stages, "stage");
    await loadKind(manifest.checks, "check");

    const data = applyLoadedWorkspaceToSession(sessionState, {
      manifest,
      chains,
      stages,
      checks,
      warnings,
    });
    return { id, type: "result", action: "loadWorkspace", data };
  } catch (err: unknown) {
    return {
      id,
      type: "error",
      action: "loadWorkspace",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

workerScope.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  if (event.data.type === "loadWorkspace") {
    void handleLoadWorkspaceAsync(event.data.id, event.data.manifest).then((response) => {
      workerScope.postMessage(response);
    });
    return;
  }
  const response = handleWorkerRequest(event.data, sessionState);
  const transferables = getTransferables(response);
  if (transferables.length > 0) {
    workerScope.postMessage(response, transferables);
  } else {
    workerScope.postMessage(response);
  }
});

workerScope.postMessage({ id: 0, type: "ready" });
