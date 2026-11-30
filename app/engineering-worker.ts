import {
  runMultiYearPhysicalSimulation,
  runClimatePxxSimulation,
  runHourlyParityStudy,
  runPublicParityStudy,
  runParametricOptimization,
  runSensitivityBatch,
  type MonthlyReferenceDataset,
  type MultiYearSimulationResult,
  type ClimatePxxResult,
  type ParametricOptimizationDefinition,
  type ParametricOptimizationResult,
  type SensitivityBatchResult,
  type SensitivityDefinition,
} from "./engineering-lab.ts";
import type { HourlyParityResult, HourlyReferenceDataset } from "./parity.ts";
import type { PublicParityCaseManifest, PublicParityCaseResult } from "./public-parity.ts";
import type { ElectricalConfiguration } from "./electrical.ts";
import type { PlantConfiguration } from "./plant.ts";
import type { NearShadingSceneConfiguration } from "./shading.ts";
import type { ClimateDataset, SimulationConfiguration } from "./simulation.ts";
import type { ModuleLayoutConfiguration } from "./module-layout.ts";

import { runMcpEnergyPxxSimulation, type McpEnergyPxxResult } from "./mcp-energy.ts";
import { runMcpLeaveOneYearOutValidation, type McpLeaveOneYearOutResult, type McpConcurrentYearPair } from "./climate-mcp-validation.ts";
import type { LongTermMcpResult } from "./climate-mcp.ts";


type SharedInput = {
  id: string;
  dataset: ClimateDataset;
  electrical: ElectricalConfiguration;
  configuration: SimulationConfiguration;
  scene?: NearShadingSceneConfiguration;
  plant?: PlantConfiguration;
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>;
};

export type EngineeringWorkerRequest =
  | (SharedInput & {
      kind: "sensitivity";
      definition: SensitivityDefinition;
      calibrationReference?: MonthlyReferenceDataset;
    })
  | (SharedInput & {
      kind: "multi-year";
      datasets?: ClimateDataset[];
      years: number;
      annualDegradationPercent: number;
      annualMismatchGrowthPercent: number;
    })
  | (SharedInput & {
      kind: "climate-pxx";
      datasets: ClimateDataset[];
    })
  | (SharedInput & {
      kind: "hourly-parity";
      reference: HourlyReferenceDataset;
    })
  | (SharedInput & {
      kind: "public-parity";
      reference: HourlyReferenceDataset;
      manifest: PublicParityCaseManifest;
    })
  | (SharedInput & {
      kind: "optimization";
      definition: ParametricOptimizationDefinition;
      reference?: HourlyReferenceDataset;
    })
  | (SharedInput & {
      kind: "mcp-energy-pxx";
      mcp: LongTermMcpResult;
    })
  | {
      id: string;
      kind: "mcp-leave-one-out";
      pairs: McpConcurrentYearPair[];
    }
;

export type EngineeringWorkerResponse =
  | { id: string; ok: true; kind: "sensitivity"; result: SensitivityBatchResult }
  | { id: string; ok: true; kind: "multi-year"; result: MultiYearSimulationResult }
  | { id: string; ok: true; kind: "climate-pxx"; result: ClimatePxxResult }
  | { id: string; ok: true; kind: "hourly-parity"; result: HourlyParityResult }
  | { id: string; ok: true; kind: "public-parity"; result: PublicParityCaseResult }
  | { id: string; ok: true; kind: "optimization"; result: ParametricOptimizationResult }
  | { id: string; ok: true; kind: "mcp-energy-pxx"; result: McpEnergyPxxResult }
  | { id: string; ok: true; kind: "mcp-leave-one-out"; result: McpLeaveOneYearOutResult }

  | { id: string; ok: false; error: string };

type WorkerScope = {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<EngineeringWorkerRequest>) => void,
  ) => void;
  postMessage: (message: EngineeringWorkerResponse) => void;
};

const workerScope = globalThis as unknown as WorkerScope;

workerScope.addEventListener("message", (event) => {
  const request = event.data;
  try {

    if (request.kind === "mcp-leave-one-out") {
      const validation = runMcpLeaveOneYearOutValidation(request.pairs);
      if (!validation.result) {
        throw new Error(validation.errors[0]?.message ?? "Falha na validação LOY");
      }
      workerScope.postMessage({
        id: request.id,
        ok: true,
        kind: request.kind,
        result: validation.result,
      });
      return;
    }
    if (request.kind === "mcp-energy-pxx") {
      const pxx = runMcpEnergyPxxSimulation(
        request.mcp,
        request.electrical,
        request.configuration,
        request.scene,
        request.plant,
        request.moduleLayouts,
      );
      if (!pxx.result) {
        throw new Error(pxx.errors[0]?.message ?? "Falha na simulação PXX de energia empírica");
      }
      workerScope.postMessage({
        id: request.id,
        ok: true,
        kind: request.kind,
        result: pxx.result,
      });
      return;
    }
    if (request.kind === "sensitivity") {
      workerScope.postMessage({
        id: request.id,
        ok: true,
        kind: request.kind,
        result: runSensitivityBatch(
          request.dataset,
          request.electrical,
          request.configuration,
          request.scene,
          request.plant,
          request.definition,
          request.calibrationReference,
          request.moduleLayouts,
        ),
      });
      return;
    }
    if (request.kind === "hourly-parity") {
      workerScope.postMessage({
        id: request.id,
        ok: true,
        kind: request.kind,
        result: runHourlyParityStudy(
          request.dataset,
          request.electrical,
          request.configuration,
          request.scene,
          request.plant,
          request.reference,
          request.moduleLayouts,
        ),
      });
      return;
    }
    if (request.kind === "climate-pxx") {
      workerScope.postMessage({
        id: request.id,
        ok: true,
        kind: request.kind,
        result: runClimatePxxSimulation(
          request.dataset,
          request.datasets,
          request.electrical,
          request.configuration,
          request.scene,
          request.plant,
          request.moduleLayouts,
        ),
      });
      return;
    }
    if (request.kind === "public-parity") {
      workerScope.postMessage({
        id: request.id,
        ok: true,
        kind: request.kind,
        result: runPublicParityStudy(
          request.dataset,
          request.electrical,
          request.configuration,
          request.scene,
          request.plant,
          request.reference,
          request.manifest,
          request.moduleLayouts,
        ),
      });
      return;
    }
    if (request.kind === "optimization") {
      workerScope.postMessage({
        id: request.id,
        ok: true,
        kind: request.kind,
        result: runParametricOptimization(
          request.dataset,
          request.electrical,
          request.configuration,
          request.scene,
          request.plant,
          request.definition,
          request.reference,
          request.moduleLayouts,
        ),
      });
      return;
    }
    workerScope.postMessage({
      id: request.id,
      ok: true,
      kind: request.kind,
      result: runMultiYearPhysicalSimulation(
        request.datasets?.length ? request.datasets : [request.dataset],
        request.electrical,
        request.configuration,
        request.scene,
        request.plant,
        {
          years: request.years,
          annualDegradationPercent: request.annualDegradationPercent,
          annualMismatchGrowthPercent: request.annualMismatchGrowthPercent,
        },
        request.moduleLayouts,
      ),
    });
  } catch (error) {
    workerScope.postMessage({
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : "Falha no laboratório de engenharia.",
    });
  }
});

