import type { WorkerRequest } from "./protocol.ts";
import { createWorkerSessionState, handleWorkerRequest } from "./worker-core.ts";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;
const sessionState = createWorkerSessionState();

workerScope.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const response = handleWorkerRequest(event.data, sessionState);
  workerScope.postMessage(response);
});

workerScope.postMessage({ id: 0, type: "ready" });
