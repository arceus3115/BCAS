import type { WorkerRequest, WorkerResponse, WorldSpaghettiData } from "./protocol.ts";
import { createWorkerSessionState, handleWorkerRequest } from "./worker-core.ts";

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

workerScope.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const response = handleWorkerRequest(event.data, sessionState);
  const transferables = getTransferables(response);
  if (transferables.length > 0) {
    workerScope.postMessage(response, transferables);
  } else {
    workerScope.postMessage(response);
  }
});

workerScope.postMessage({ id: 0, type: "ready" });
