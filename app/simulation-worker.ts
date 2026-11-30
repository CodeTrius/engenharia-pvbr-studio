import type { ElectricalConfiguration } from "./electrical.ts";
import {
  runHourlySimulation,
  type ClimateDataset,
  type SimulationConfiguration,
  type SimulationResult,
} from "./simulation.ts";
import type { NearShadingSceneConfiguration } from "./shading.ts";
import type { PlantConfiguration } from "./plant.ts";
import type { ModuleLayoutConfiguration } from "./module-layout.ts";

export type SimulationWorkerRequest = {
  id: number;
  dataset: ClimateDataset;
  electricalConfiguration: ElectricalConfiguration;
  configuration: SimulationConfiguration;
  sceneConfiguration: NearShadingSceneConfiguration;
  plantConfiguration?: PlantConfiguration;
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>;
  /**
   * O traço horário são 8760 registros. Ele atravessa o postMessage por clone
   * estruturado e vive só em memória: quem o recebe NÃO pode persisti-lo junto
   * do projeto, sob pena de estourar a cota do armazenamento local.
   */
  includeHourlyTrace?: boolean;
};

export type SimulationWorkerResponse =
  | { id: number; ok: true; result: SimulationResult }
  | { id: number; ok: false; error: string };

type WorkerScope = {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<SimulationWorkerRequest>) => void,
  ) => void;
  postMessage: (message: SimulationWorkerResponse) => void;
};

const workerScope = globalThis as unknown as WorkerScope;

workerScope.addEventListener("message", (event) => {
  const request = event.data;
  try {
    const result = runHourlySimulation(
      request.dataset,
      request.electricalConfiguration,
      request.configuration,
      request.sceneConfiguration,
      request.plantConfiguration,
      request.moduleLayouts,
      { includeHourlyTrace: request.includeHourlyTrace ?? false },
    );
    workerScope.postMessage({ id: request.id, ok: true, result });
  } catch (error) {
    workerScope.postMessage({
      id: request.id,
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "A simulação não pôde ser concluída.",
    });
  }
});
