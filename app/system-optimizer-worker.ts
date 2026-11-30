import {
  optimizeSystem,
  type SystemOptimizationInput,
  type SystemOptimizationOptions,
  type SystemOptimizationProgress,
  type SystemOptimizationResult,
} from "./system-optimizer.ts";

export type SystemOptimizerWorkerRequest = {
  id: number;
  input: SystemOptimizationInput;
  options: SystemOptimizationOptions;
};

export type SystemOptimizerWorkerResponse =
  | {
      id: number;
      kind: "progress";
      progress: SystemOptimizationProgress;
    }
  | {
      id: number;
      kind: "complete";
      result: SystemOptimizationResult;
    }
  | {
      id: number;
      kind: "error";
      error: string;
    };

type WorkerScope = {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<SystemOptimizerWorkerRequest>) => void,
  ) => void;
  postMessage: (message: SystemOptimizerWorkerResponse) => void;
};

const workerScope = globalThis as unknown as WorkerScope;

workerScope.addEventListener("message", (event) => {
  const request = event.data;
  try {
    const outcome = optimizeSystem(
      request.input,
      request.options,
      (progress) =>
        workerScope.postMessage({
          id: request.id,
          kind: "progress",
          progress,
        }),
    );
    if (!outcome.result) {
      workerScope.postMessage({
        id: request.id,
        kind: "error",
        error:
          outcome.errors[0]?.message ??
          "A otimização avançada não pôde ser concluída.",
      });
      return;
    }
    workerScope.postMessage({
      id: request.id,
      kind: "complete",
      result: outcome.result,
    });
  } catch (error) {
    workerScope.postMessage({
      id: request.id,
      kind: "error",
      error:
        error instanceof Error
          ? error.message
          : "A otimização avançada não pôde ser concluída.",
    });
  }
});

