import {
  moduleCurrentAtVoltageA,
  moduleIvSolution,
  resolveInverter,
  resolveModule,
  type PvModule,
  type ElectricalConfiguration,
  type ModuleIvSolution,
  type PvModuleReverseCharacteristic,
} from "./electrical.ts";
import {
  NEAR_SHADING_MODEL_VERSION,
  type NearShadingSubstringMask,
} from "./shading.ts";
import {
  MODULE_CELL_TOPOLOGY_MODEL_VERSION,
  aggregateCellFactorsByBypassSection,
  buildCellLevelModuleSampler,
  expandSectionFactorsToCells,
  inferManufacturerModuleTopology,
  manufacturerModuleTopologyFingerprint,
  normalizeManufacturerModuleTopology,
  validateManufacturerModuleTopology,
  type ManufacturerModuleTopology,
} from "./module-topology.ts";

export const MODULE_LAYOUT_MODEL_VERSION = "PVBR Module Layout 1.0";

export type ModuleLayoutModule = {
  id: string;
  row: number;
  column: number;
  substringIrradianceFactors: number[];
  /** Máscara física row-major; ausente migra os fatores legados por diodo. */
  cellIrradianceFactors?: number[];
};

export type ModuleLayoutString = {
  id: string;
  mpptIndex: number;
  modules: ModuleLayoutModule[];
};

export type ModuleLayoutConfiguration = {
  schemaVersion: 3;
  subarrayId: string;
  bypassForwardVoltageV: number;
  moduleTopology: ManufacturerModuleTopology;
  /** ResistÃªncia sÃ©rie adicional de ribbon, caixa, conectores e chicote por mÃ³dulo. */
  interconnectResistanceOhmPerModule: number;
  strings: ModuleLayoutString[];
};

export type ModuleLayoutValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

export type ModuleLayoutStringResult = {
  stringId: string;
  mpptIndex: number;
  mppVoltageV: number;
  mppCurrentA: number;
  mppPowerW: number;
  individuallyTrackedPowerW: number;
};

export type ModuleLayoutMpptResult = {
  mpptIndex: number;
  stringCount: number;
  mppVoltageV: number;
  mppCurrentA: number;
  mppPowerW: number;
  independentStringPowerW: number;
  parallelMismatchLossW: number;
};

export type ModuleLayoutResult = {
  modelVersion: typeof MODULE_LAYOUT_MODEL_VERSION;
  referenceIrradianceWm2: number;
  cellTemperatureC: number;
  moduleCount: number;
  stringCount: number;
  mpptCount: number;
  idealUnshadedPowerW: number;
  availableShadedModulePowerW: number;
  independentStringPowerW: number;
  arrayMppPowerW: number;
  opticalShadingLossW: number;
  seriesMismatchLossW: number;
  parallelMismatchLossW: number;
  interconnectLossW: number;
  totalLossW: number;
  totalLossPercent: number;
  electricalMismatchPercentOfAvailable: number;
  reverseCharacteristicModel: "pan-quadratic-cell" | "immediate-bypass";
  bypassDiodeForwardVoltageV: number;
  bypassDiodeResistanceOhm: number;
  topologyModelVersion: typeof MODULE_CELL_TOPOLOGY_MODEL_VERSION;
  topologyFingerprint: string;
  topologyKind: ManufacturerModuleTopology["kind"];
  topologySource: ManufacturerModuleTopology["source"];
  physicalCellCount: number;
  bypassSectionCount: number;
  activeBypassDiodeCount: number;
  reverseBiasedCellCount: number;
  zenerClampedCellCount: number;
  hotSpotCellCount: number;
  maxCellReverseVoltageV: number;
  maxCellDissipationW: number;
  estimatedMaxCellTemperatureC: number;
  strings: ModuleLayoutStringResult[];
  mppts: ModuleLayoutMpptResult[];
  warnings: string[];
};

type StringCurve = {
  id: string;
  mpptIndex: number;
  maxCurrentA: number;
  openCircuitVoltageV: number;
  powerAtIndependentMppW: number;
  currentAtIndependentMppA: number;
  voltageAtIndependentMppV: number;
  currentSamplesA: number[];
  voltageSamplesV: number[];
  interconnectResistanceOhm: number;
  interconnectLossAtIndependentMppW: number;
  voltageAtCurrent: (currentA: number) => number;
  activeBypassDiodeCount: number;
  reverseBiasedCellCount: number;
  zenerClampedCellCount: number;
  hotSpotCellCount: number;
  maxCellReverseVoltageV: number;
  maxCellDissipationW: number;
  estimatedMaxCellTemperatureC: number;
};

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function stableModuleId(stringIndex: number, moduleIndex: number) {
  return `s${stringIndex + 1}-m${moduleIndex + 1}`;
}

export function createDefaultModuleLayout(
  subarrayId: string,
  electrical: ElectricalConfiguration,
): ModuleLayoutConfiguration {
  const moduleSpec = resolveModule(electrical);
  const moduleTopology = inferManufacturerModuleTopology(moduleSpec);
  const bypassCount = moduleTopology.bypassSections.length;
  const availableMppts = Math.max(
    1,
    resolveInverter(electrical).mpptCount * Math.max(1, electrical.inverterCount),
  );
  const strings = Array.from({ length: electrical.totalStrings }, (_, stringIndex) => ({
    id: `string-${stringIndex + 1}`,
    mpptIndex: stringIndex % availableMppts,
    modules: Array.from(
      { length: electrical.modulesPerString },
      (_, moduleIndex) => ({
        id: stableModuleId(stringIndex, moduleIndex),
        row: stringIndex,
        column: moduleIndex,
        substringIrradianceFactors: Array.from({ length: bypassCount }, () => 1),
      }),
    ),
  }));
  return {
    schemaVersion: 3,
    subarrayId,
    moduleTopology,
    bypassForwardVoltageV:
      moduleSpec.oneDiode?.reverseCharacteristic
        ?.bypassDiodeForwardVoltageV ?? 0.5,
    interconnectResistanceOhmPerModule: 0,
    strings,
  };
}

export function normalizeModuleLayout(
  input: ModuleLayoutConfiguration | undefined,
  subarrayId: string,
  electrical: ElectricalConfiguration,
): ModuleLayoutConfiguration {
  const fallback = createDefaultModuleLayout(subarrayId, electrical);
  if (!input || ![1, 2, 3].includes(Number(input.schemaVersion)) || input.subarrayId !== subarrayId) {
    return fallback;
  }
  const moduleTopology = normalizeManufacturerModuleTopology(
    input.moduleTopology,
    resolveModule(electrical),
  );
  const bypassCount = moduleTopology.bypassSections.length;
  const physicalCellCount = moduleTopology.cellRows * moduleTopology.cellColumns;
  return {
    schemaVersion: 3,
    subarrayId,
    moduleTopology,
    bypassForwardVoltageV: clamp(
      Number.isFinite(input.bypassForwardVoltageV)
        ? input.bypassForwardVoltageV
        : fallback.bypassForwardVoltageV,
      0.1,
      1.5,
    ),
    interconnectResistanceOhmPerModule: clamp(
      Number.isFinite(input.interconnectResistanceOhmPerModule)
        ? input.interconnectResistanceOhmPerModule
        : 0,
      0,
      0.25,
    ),
    strings: fallback.strings.map((fallbackString, stringIndex) => {
      const sourceString = input.strings[stringIndex];
      return {
        id: sourceString?.id || fallbackString.id,
        mpptIndex: Number.isInteger(sourceString?.mpptIndex)
          ? Math.max(0, sourceString.mpptIndex)
          : fallbackString.mpptIndex,
        modules: fallbackString.modules.map((fallbackModule, moduleIndex) => {
          const sourceModule = sourceString?.modules[moduleIndex];
          const sourceCellFactors =
            sourceModule?.cellIrradianceFactors?.length === physicalCellCount
              ? sourceModule.cellIrradianceFactors.map((factor) =>
                  clamp(Number(factor), 0, 1.2),
                )
              : undefined;
          return {
            id: sourceModule?.id || fallbackModule.id,
            row: Number.isInteger(sourceModule?.row) ? sourceModule.row : fallbackModule.row,
            column: Number.isInteger(sourceModule?.column)
              ? sourceModule.column
              : fallbackModule.column,
            substringIrradianceFactors: Array.from(
              { length: bypassCount },
              (_, substringIndex) =>
                clamp(
                  Number(
                    sourceModule?.substringIrradianceFactors[substringIndex] ?? 1,
                  ),
                  0,
                  1.2,
                ),
            ),
            ...(sourceCellFactors
              ? { cellIrradianceFactors: sourceCellFactors }
              : {}),
          };
        }),
      };
    }),
  };
}

export function validateModuleLayout(
  layout: ModuleLayoutConfiguration,
  electrical: ElectricalConfiguration,
): ModuleLayoutValidation[] {
  const issues: ModuleLayoutValidation[] = [];
  issues.push(
    ...validateManufacturerModuleTopology(layout.moduleTopology).map((issue) => ({
      id: `topology-${issue.id}`,
      severity: issue.severity,
      message: issue.message,
    })),
  );
  const physicalCellCount =
    layout.moduleTopology.cellRows * layout.moduleTopology.cellColumns;
  if (
    !Number.isFinite(layout.interconnectResistanceOhmPerModule) ||
    layout.interconnectResistanceOhmPerModule < 0 ||
    layout.interconnectResistanceOhmPerModule > 0.25
  ) {
    issues.push({
      id: "interconnect-resistance",
      severity: "error",
      message: "A resistencia de interconexao por modulo deve ficar entre 0 e 0,25 ohm.",
    });
  }
  if (layout.strings.length !== electrical.totalStrings) {
    issues.push({
      id: "string-count",
      severity: "error",
      message: `O layout tem ${layout.strings.length} strings, mas o subarranjo exige ${electrical.totalStrings}.`,
    });
  }
  const ids = new Set<string>();
  for (const string of layout.strings) {
    if (ids.has(string.id)) {
      issues.push({ id: "duplicate-string", severity: "error", message: `A string ${string.id} está duplicada.` });
    }
    ids.add(string.id);
    if (string.modules.length !== electrical.modulesPerString) {
      issues.push({
        id: `module-count-${string.id}`,
        severity: "error",
        message: `${string.id} tem ${string.modules.length} módulos; eram esperados ${electrical.modulesPerString}.`,
      });
    }
    if (!Number.isInteger(string.mpptIndex) || string.mpptIndex < 0) {
      issues.push({ id: `mppt-${string.id}`, severity: "error", message: `${string.id} não possui MPPT válido.` });
    }
    for (const layoutModule of string.modules) {
      if (!layoutModule.substringIrradianceFactors.length) {
        issues.push({ id: `substrings-${layoutModule.id}`, severity: "error", message: `${layoutModule.id} não possui submódulos.` });
      }
      if (layoutModule.substringIrradianceFactors.some((factor) => !Number.isFinite(factor) || factor < 0 || factor > 1.2)) {
        issues.push({ id: `factor-${layoutModule.id}`, severity: "error", message: `${layoutModule.id} possui fator de irradiância fora de 0 a 1,2.` });
      }
      if (
        layoutModule.cellIrradianceFactors &&
        layoutModule.cellIrradianceFactors.length !== physicalCellCount
      ) {
        issues.push({
          id: `cell-count-${layoutModule.id}`,
          severity: "error",
          message: `${layoutModule.id} possui ${layoutModule.cellIrradianceFactors.length} fatores celulares; eram esperados ${physicalCellCount}.`,
        });
      }
      if (
        layoutModule.cellIrradianceFactors?.some(
          (factor) => !Number.isFinite(factor) || factor < 0 || factor > 1.2,
        )
      ) {
        issues.push({
          id: `cell-factor-${layoutModule.id}`,
          severity: "error",
          message: `${layoutModule.id} possui fator celular fora de 0 a 1,2.`,
        });
      }
    }
  }
  const inverter = resolveInverter(electrical);
  const maximumMppt = Math.max(-1, ...layout.strings.map((string) => string.mpptIndex));
  const availableMppts = inverter.mpptCount * electrical.inverterCount;
  if (maximumMppt >= availableMppts) {
    issues.push({
      id: "mppt-count",
      severity: "error",
      message: `O layout usa o MPPT ${maximumMppt + 1}, mas existem ${availableMppts} entradas MPPT na planta.`,
    });
  }
  if (!resolveModule(electrical).oneDiode) {
    issues.push({
      id: "one-diode-required",
      severity: "error",
      message: "Module Layout exige parâmetros one-diode completos do módulo.",
    });
  }
  return issues;
}

/** Identidade da topologia elÃ©trica; exclui a mÃ¡scara manual de laboratÃ³rio. */
export function moduleLayoutTopologyFingerprint(
  layout: ModuleLayoutConfiguration,
) {
  const canonical = JSON.stringify({
    schemaVersion: layout.schemaVersion,
    subarrayId: layout.subarrayId,
    manufacturerTopology: manufacturerModuleTopologyFingerprint(
      layout.moduleTopology,
    ),
    bypassForwardVoltageV: Number(layout.bypassForwardVoltageV.toFixed(6)),
    interconnectResistanceOhmPerModule: Number(
      layout.interconnectResistanceOhmPerModule.toFixed(8),
    ),
    strings: layout.strings.map((string) => ({
      id: string.id,
      mpptIndex: string.mpptIndex,
      modules: string.modules.map((module) => ({
        id: module.id,
        row: module.row,
        column: module.column,
        bypassSections: module.substringIrradianceFactors.length,
        physicalCells:
          module.cellIrradianceFactors?.length ??
          layout.moduleTopology.cellRows * layout.moduleTopology.cellColumns,
      })),
    })),
  });
  let hash = 2166136261;
  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= canonical.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `module-layout-topology-v2-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function protectedGroupVisibility(
  visibilityFactors: readonly number[],
  baseIndex: number,
  cellsPerModule: number,
  groupIndex: number,
  groupCount: number,
) {
  const first = baseIndex + Math.floor((groupIndex * cellsPerModule) / groupCount);
  const last =
    baseIndex + Math.floor(((groupIndex + 1) * cellsPerModule) / groupCount);
  if (last <= first) return clamp(visibilityFactors[first] ?? 1, 0, 1);
  let worst = 1;
  for (let index = first; index < last; index += 1) {
    worst = Math.min(worst, clamp(visibilityFactors[index] ?? 1, 0, 1));
  }
  return worst;
}

/**
 * Substitui a máscara manual pela projeção da cena. Quando o mapa de fabricante
 * está presente, preserva um valor por célula; layouts antigos continuam sendo
 * agregados conservadoramente pelo mínimo de cada grupo de bypass.
 */
export function applyAutomaticNearShadingMask(
  layout: ModuleLayoutConfiguration,
  mask: NearShadingSubstringMask,
  directIrradianceWm2: number,
  diffuseIrradianceWm2: number,
): ModuleLayoutConfiguration {
  const direct = Math.max(0, directIrradianceWm2);
  const diffuse = Math.max(0, diffuseIrradianceWm2);
  const reference = direct + diffuse;
  const cellsPerModule = Math.max(1, Math.round(mask.substringsPerModule));
  const topology = layout.moduleTopology;
  const topologyCellCount = topology
    ? topology.cellRows * topology.cellColumns
    : 0;
  const cellMaskMatchesTopology =
    topologyCellCount > 0 && cellsPerModule === topologyCellCount;
  return {
    ...layout,
    strings: layout.strings.map((string) => ({
      ...string,
      modules: string.modules.map((module) => {
        const baseIndex =
          (module.row * mask.modulesPerRow + module.column) * cellsPerModule;
        if (cellMaskMatchesTopology) {
          const cellIrradianceFactors = Array.from(
            { length: topologyCellCount },
            (_, cellIndex) => {
              const visibility = clamp(
                mask.visibilityFactors[baseIndex + cellIndex] ?? 1,
                0,
                1,
              );
              return reference > 0
                ? clamp((diffuse + direct * visibility) / reference, 0, 1)
                : 1;
            },
          );
          return {
            ...module,
            cellIrradianceFactors,
            substringIrradianceFactors:
              aggregateCellFactorsByBypassSection(
                topology,
                cellIrradianceFactors,
              ),
          };
        }
        const groupCount = module.substringIrradianceFactors.length;
        return {
          ...module,
          cellIrradianceFactors: undefined,
          substringIrradianceFactors: module.substringIrradianceFactors.map(
            (_, groupIndex) => {
              const visibility = protectedGroupVisibility(
                mask.visibilityFactors,
                baseIndex,
                cellsPerModule,
                groupIndex,
                groupCount,
              );
              return reference > 0
                ? clamp((diffuse + direct * visibility) / reference, 0, 1)
                : 1;
            },
          ),
        };
      }),
    })),
  };
}

/**
 * Converte a fração de altura sombreada de uma fileira regular em faixas de
 * submódulos. A sombra cresce da borda inferior para a superior e é aplicada
 * a todas as strings interiores do modelo infinite-sheds.
 */
export function createRegularRowSubstringMask(
  rows: number,
  modulesPerRow: number,
  substringsPerModule: number,
  shadedHeightFraction: number,
  cellsX?: number,
  cellsY?: number,
): NearShadingSubstringMask {
  const resolvedRows = Math.max(1, Math.round(rows));
  const resolvedModules = Math.max(1, Math.round(modulesPerRow));
  const resolvedSubstrings = Math.max(1, Math.round(substringsPerModule));
  const shaded = Math.min(1, Math.max(0, shadedHeightFraction));
  const grid =
    Number.isFinite(cellsX) &&
    Number.isFinite(cellsY) &&
    (cellsX ?? 0) > 0 &&
    (cellsY ?? 0) > 0 &&
    Math.round(cellsX!) * Math.round(cellsY!) === resolvedSubstrings
      ? { x: Math.round(cellsX!), y: Math.round(cellsY!) }
      : null;
  const bandsPerModule = grid ? grid.y : resolvedSubstrings;
  const cellsPerBand = grid ? grid.x : 1;
  const visibilityFactors: number[] = [];
  let shadedSubstringCount = 0;
  for (let row = 0; row < resolvedRows; row += 1) {
    for (let moduleIndex = 0; moduleIndex < resolvedModules; moduleIndex += 1) {
      for (let band = 0; band < bandsPerModule; band += 1) {
        const bottom = (bandsPerModule - 1 - band) / bandsPerModule;
        const top = bottom + 1 / bandsPerModule;
        const visible = shaded <= bottom
          ? 1
          : shaded >= top
            ? 0
            : (top - shaded) * bandsPerModule;
        // Arredondar elimina ruído IEEE-754 do fingerprint/memoização para
        // frações exatas como 1/2, sem alterar a resolução física da máscara.
        const stableVisible = Math.round(visible * 1_000_000) / 1_000_000;
        for (let cell = 0; cell < cellsPerBand; cell += 1) {
          visibilityFactors.push(stableVisible);
          if (stableVisible < 1 - 1e-9) shadedSubstringCount += 1;
        }
      }
    }
  }
  return {
    modelVersion: NEAR_SHADING_MODEL_VERSION,
    rows: resolvedRows,
    modulesPerRow: resolvedModules,
    substringsPerModule: resolvedSubstrings,
    visibilityFactors,
    shadedSubstringCount,
    sampleCount: visibilityFactors.length,
    signature: `regular-row-mask-v2-${resolvedRows}-${resolvedModules}-${resolvedSubstrings}-${grid ? `${grid.x}x${grid.y}` : "bands"}-${Math.round(shaded * 10_000)}`,
  };
}

function voltageAtCurrent(solution: ModuleIvSolution, currentA: number) {
  const shortCircuitCurrentA = moduleCurrentAtVoltageA(solution, 1e-7);
  if (currentA <= 0) return solution.openCircuitVoltageV;
  if (currentA >= shortCircuitCurrentA) return 0;
  let lowerV = 0;
  let upperV = solution.openCircuitVoltageV;
  for (let iteration = 0; iteration < 22; iteration += 1) {
    const midpointV = (lowerV + upperV) / 2;
    if (moduleCurrentAtVoltageA(solution, midpointV) > currentA) {
      lowerV = midpointV;
    } else {
      upperV = midpointV;
    }
  }
  return (lowerV + upperV) / 2;
}

function oneDiodeResidualAtCurrent(
  solution: ModuleIvSolution,
  currentA: number,
  voltageV: number,
) {
  const parameters = solution.parameters;
  const junctionVoltageV =
    voltageV + currentA * parameters.seriesResistanceOhm;
  const exponent = Math.min(
    700,
    junctionVoltageV / parameters.thermalVoltageV,
  );
  const recombinationCurrentA = parameters.recombination
    ? (parameters.photocurrentA * parameters.recombination.parameterV) /
      Math.max(
        1e-3,
        parameters.recombination.builtInVoltageV - junctionVoltageV,
      )
    : 0;
  return (
    parameters.photocurrentA -
    parameters.saturationCurrentA * (Math.exp(exponent) - 1) -
    junctionVoltageV / parameters.shuntResistanceOhm -
    recombinationCurrentA -
    currentA
  );
}

/**
 * Continuação da curva direta entre Isc (V=0) e a origem da região reversa
 * (Vjunção=0). Esse pequeno trecho evita um degrau artificial antes da
 * equação quadrática publicada pelo PVsyst.
 */
function negativeOneDiodeVoltageAtCurrent(
  solution: ModuleIvSolution,
  currentA: number,
) {
  let upperV = 0;
  let lowerV = -Math.max(
    1e-6,
    currentA * solution.parameters.seriesResistanceOhm,
  );
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (oneDiodeResidualAtCurrent(solution, currentA, lowerV) >= 0) break;
    lowerV *= 2;
  }
  if (oneDiodeResidualAtCurrent(solution, currentA, lowerV) < 0) {
    return lowerV;
  }
  for (let iteration = 0; iteration < 28; iteration += 1) {
    const midpointV = (lowerV + upperV) / 2;
    if (oneDiodeResidualAtCurrent(solution, currentA, midpointV) > 0) {
      lowerV = midpointV;
    } else {
      upperV = midpointV;
    }
  }
  return (lowerV + upperV) / 2;
}

function substringVoltageAtCurrent(
  solution: ModuleIvSolution,
  currentA: number,
  substringCount: number,
  cellsInSeries: number,
  reverseCharacteristic: PvModuleReverseCharacteristic | undefined,
) {
  const shortCircuitCurrentA = moduleCurrentAtVoltageA(solution, 1e-7);
  if (currentA <= shortCircuitCurrentA) {
    return voltageAtCurrent(solution, currentA) / substringCount;
  }
  if (!reverseCharacteristic) return null;

  const parameters = solution.parameters;
  if (currentA <= parameters.photocurrentA) {
    return (
      negativeOneDiodeVoltageAtCurrent(solution, currentA) / substringCount
    );
  }
  const reverseJunctionVoltagePerCellV = -Math.sqrt(
    (currentA - parameters.photocurrentA) /
      reverseCharacteristic.quadraticCoefficientAperV2,
  );
  const cellsPerSubstring = cellsInSeries / substringCount;
  return (
    reverseJunctionVoltagePerCellV * cellsPerSubstring -
    (currentA * parameters.seriesResistanceOhm) / substringCount
  );
}

function protectedGroupVoltageAtCurrent(
  group: Array<{ solution: ModuleIvSolution | null }>,
  currentA: number,
  substringCount: number,
  cellsInSeriesInput: number | undefined,
  reverseCharacteristic: PvModuleReverseCharacteristic | undefined,
  bypassForwardVoltageV: number,
  bypassResistanceOhm: number,
) {
  const limitingCurrentA = Math.min(
    ...group.map(({ solution }) =>
      solution ? moduleCurrentAtVoltageA(solution, 1e-7) : 0,
    ),
  );
  const cellsInSeries = Math.max(
    substringCount,
    Math.round(cellsInSeriesInput ?? substringCount),
  );
  const branchVoltages = group.map(({ solution }) =>
    solution
      ? substringVoltageAtCurrent(
          solution,
          currentA,
          substringCount,
          cellsInSeries,
          reverseCharacteristic,
        )
      : null,
  );
  const bypassDropV =
    bypassForwardVoltageV +
    Math.max(0, currentA - limitingCurrentA) * bypassResistanceOhm;
  if (branchVoltages.some((voltageV) => voltageV === null)) {
    return -bypassDropV;
  }
  const seriesBranchVoltageV = branchVoltages.reduce<number>(
    (sum, voltageV) => sum + voltageV!,
    0,
  );
  return Math.max(seriesBranchVoltageV, -bypassDropV);
}

function maximizeOnInterval(
  minimum: number,
  maximum: number,
  samples: number,
  evaluator: (value: number) => number,
) {
  let bestInput = minimum;
  let bestOutput = evaluator(minimum);
  for (let index = 1; index <= samples; index += 1) {
    const input = minimum + ((maximum - minimum) * index) / samples;
    const output = evaluator(input);
    if (output > bestOutput) {
      bestInput = input;
      bestOutput = output;
    }
  }
  return { input: bestInput, output: bestOutput };
}

function buildStringCurve(
  string: ModuleLayoutString,
  electrical: ElectricalConfiguration,
  moduleTopology: ManufacturerModuleTopology,
  irradianceWm2: number,
  cellTemperatureC: number,
  bypassForwardVoltageV: number,
  bypassResistanceOhm: number,
  interconnectResistanceOhmPerModule: number,
): { curve: StringCurve; availableModulePowerW: number; idealUnshadedPowerW: number } {
  const moduleSpec = resolveModule(electrical);
  const idealSolution = moduleIvSolution(moduleSpec, irradianceWm2, cellTemperatureC);
  if (!idealSolution) throw new Error("O módulo não possui solução one-diode válida nas condições escolhidas.");
  let availableModulePowerW = 0;
  const physicalCellCount = moduleTopology.cellRows * moduleTopology.cellColumns;
  const samplerCache = new Map<
    string,
    ReturnType<typeof buildCellLevelModuleSampler>
  >();
  const moduleSamplers = string.modules.map((layoutModule) => {
    const cellFactors =
      layoutModule.cellIrradianceFactors?.length === physicalCellCount
        ? layoutModule.cellIrradianceFactors
        : expandSectionFactorsToCells(
            moduleTopology,
            layoutModule.substringIrradianceFactors,
          );
    const pattern = cellFactors.map((factor) => factor.toFixed(4)).join(":");
    let sampler = samplerCache.get(pattern);
    if (!sampler) {
      sampler = buildCellLevelModuleSampler(
        moduleSpec,
        moduleTopology,
        cellFactors,
        irradianceWm2,
        cellTemperatureC,
        bypassForwardVoltageV,
        bypassResistanceOhm,
      );
      samplerCache.set(pattern, sampler);
    }
    availableModulePowerW += sampler.availableCellPowerW;
    return sampler;
  });
  const maxCurrentA = Math.max(
    idealSolution.mppCurrentA * 1.35,
    ...moduleSamplers.map((sampler) => sampler.maxCurrentA),
  );
  const interconnectResistanceOhm =
    string.modules.length * interconnectResistanceOhmPerModule;
  const voltageAtStringCurrent = (currentA: number) =>
    Math.max(
      0,
      moduleSamplers.reduce(
        (stringVoltageV, sampler) =>
          stringVoltageV + sampler.voltageAtCurrent(currentA),
        0,
      ) - currentA * interconnectResistanceOhm,
    );
  const currentSamplesA = Array.from({ length: 121 }, (_, index) =>
    (maxCurrentA * index) / 120,
  );
  const voltageSamplesV = currentSamplesA.map((currentA) =>
    Math.max(0, voltageAtStringCurrent(currentA)),
  );
  const voltageFromSamples = (currentA: number) => {
    if (currentA <= 0) return voltageSamplesV[0];
    if (currentA >= maxCurrentA) return voltageSamplesV[voltageSamplesV.length - 1];
    const position = (currentA / maxCurrentA) * (currentSamplesA.length - 1);
    const lowerIndex = Math.floor(position);
    const upperIndex = Math.min(currentSamplesA.length - 1, lowerIndex + 1);
    const fraction = position - lowerIndex;
    return voltageSamplesV[lowerIndex] +
      (voltageSamplesV[upperIndex] - voltageSamplesV[lowerIndex]) * fraction;
  };
  const optimum = currentSamplesA.reduce(
    (best, currentA, index) => {
      const output = voltageSamplesV[index] * currentA;
      return output > best.output ? { input: currentA, output } : best;
    },
    { input: 0, output: 0 },
  );
  const mppVoltageV = Math.max(0, voltageAtStringCurrent(optimum.input));
  const operatingDiagnostics = moduleSamplers.map((sampler) =>
    sampler.diagnosticsAtCurrent(optimum.input),
  );
  return {
    curve: {
      id: string.id,
      mpptIndex: string.mpptIndex,
      maxCurrentA,
      openCircuitVoltageV: Math.max(0, voltageAtStringCurrent(0)),
      powerAtIndependentMppW: optimum.output,
      currentAtIndependentMppA: optimum.input,
      voltageAtIndependentMppV: mppVoltageV,
      currentSamplesA,
      voltageSamplesV,
      interconnectResistanceOhm,
      interconnectLossAtIndependentMppW:
        optimum.input * optimum.input * interconnectResistanceOhm,
      voltageAtCurrent: voltageFromSamples,
      activeBypassDiodeCount: operatingDiagnostics.reduce(
        (sum, item) => sum + item.activeBypassDiodeCount,
        0,
      ),
      reverseBiasedCellCount: operatingDiagnostics.reduce(
        (sum, item) => sum + item.reverseBiasedCellCount,
        0,
      ),
      zenerClampedCellCount: operatingDiagnostics.reduce(
        (sum, item) => sum + item.zenerClampedCellCount,
        0,
      ),
      hotSpotCellCount: operatingDiagnostics.reduce(
        (sum, item) => sum + item.hotSpotCellCount,
        0,
      ),
      maxCellReverseVoltageV: Math.max(
        0,
        ...operatingDiagnostics.map((item) => item.maxCellReverseVoltageV),
      ),
      maxCellDissipationW: Math.max(
        0,
        ...operatingDiagnostics.map((item) => item.maxCellDissipationW),
      ),
      estimatedMaxCellTemperatureC: Math.max(
        cellTemperatureC,
        ...operatingDiagnostics.map(
          (item) => item.estimatedMaxCellTemperatureC,
        ),
      ),
    },
    availableModulePowerW,
    idealUnshadedPowerW: moduleSamplers.reduce(
      (sum, sampler) => sum + sampler.idealUnshadedPowerW,
      0,
    ),
  };
}

function currentAtStringVoltage(curve: StringCurve, voltageV: number) {
  if (voltageV <= 0) return curve.maxCurrentA;
  if (voltageV >= curve.openCircuitVoltageV) return 0;
  let lowerIndex = 0;
  let upperIndex = curve.voltageSamplesV.length - 1;
  while (upperIndex - lowerIndex > 1) {
    const midpointIndex = Math.floor((lowerIndex + upperIndex) / 2);
    if (curve.voltageSamplesV[midpointIndex] > voltageV) {
      lowerIndex = midpointIndex;
    } else {
      upperIndex = midpointIndex;
    }
  }
  const upperVoltage = curve.voltageSamplesV[lowerIndex];
  const lowerVoltage = curve.voltageSamplesV[upperIndex];
  const fraction = upperVoltage === lowerVoltage
    ? 0
    : (upperVoltage - voltageV) / (upperVoltage - lowerVoltage);
  return curve.currentSamplesA[lowerIndex] +
    (curve.currentSamplesA[upperIndex] - curve.currentSamplesA[lowerIndex]) * fraction;
}

export function calculateModuleLayout(
  layout: ModuleLayoutConfiguration,
  electrical: ElectricalConfiguration,
  referenceIrradianceWm2 = 1000,
  cellTemperatureC = 25,
): ModuleLayoutResult {
  const validation = validateModuleLayout(layout, electrical);
  const blocking = validation.find((issue) => issue.severity === "error");
  if (blocking) throw new Error(blocking.message);
  const moduleSpec = resolveModule(electrical);
  const reverseCharacteristic =
    moduleSpec.oneDiode?.reverseCharacteristic;
  const bypassDiodeForwardVoltageV =
    reverseCharacteristic?.bypassDiodeForwardVoltageV ??
    layout.bypassForwardVoltageV;
  const bypassDiodeResistanceOhm =
    reverseCharacteristic?.bypassDiodeResistanceOhm ?? 0;
  const curveCache = new Map<string, ReturnType<typeof buildStringCurve>>();
  const stringCurves = layout.strings.map((string) => {
    const pattern = string.modules
      .flatMap(
        (module) =>
          module.cellIrradianceFactors ??
          module.substringIrradianceFactors,
      )
      .map((factor) => factor.toFixed(4))
      .join(":");
    const cached = curveCache.get(pattern);
    if (cached) {
      return {
        ...cached,
        curve: {
          ...cached.curve,
          id: string.id,
          mpptIndex: string.mpptIndex,
        },
      };
    }
    const built = buildStringCurve(
      string,
      electrical,
      layout.moduleTopology,
      referenceIrradianceWm2,
      cellTemperatureC,
      bypassDiodeForwardVoltageV,
      bypassDiodeResistanceOhm,
      layout.interconnectResistanceOhmPerModule,
    );
    curveCache.set(pattern, built);
    return built;
  });
  const idealUnshadedPowerW = stringCurves.reduce((sum, item) => sum + item.idealUnshadedPowerW, 0);
  const availableShadedModulePowerW = stringCurves.reduce((sum, item) => sum + item.availableModulePowerW, 0);
  const independentStringPowerW = stringCurves.reduce((sum, item) => sum + item.curve.powerAtIndependentMppW, 0);
  const interconnectLossW = stringCurves.reduce(
    (sum, item) => sum + item.curve.interconnectLossAtIndependentMppW,
    0,
  );
  const mpptIndexes = [...new Set(stringCurves.map((item) => item.curve.mpptIndex))].sort((a, b) => a - b);
  const mppts: ModuleLayoutMpptResult[] = mpptIndexes.map((mpptIndex) => {
    const curves = stringCurves.filter((item) => item.curve.mpptIndex === mpptIndex).map((item) => item.curve);
    const maximumVoltageV = Math.max(...curves.map((curve) => curve.openCircuitVoltageV));
    const optimum = maximizeOnInterval(0, maximumVoltageV, 420, (voltageV) =>
      voltageV * curves.reduce((sum, curve) => sum + currentAtStringVoltage(curve, voltageV), 0),
    );
    const currentA = curves.reduce((sum, curve) => sum + currentAtStringVoltage(curve, optimum.input), 0);
    const independentPowerW = curves.reduce((sum, curve) => sum + curve.powerAtIndependentMppW, 0);
    return {
      mpptIndex,
      stringCount: curves.length,
      mppVoltageV: optimum.input,
      mppCurrentA: currentA,
      mppPowerW: optimum.output,
      independentStringPowerW: independentPowerW,
      parallelMismatchLossW: Math.max(0, independentPowerW - optimum.output),
    };
  });
  const arrayMppPowerW = mppts.reduce((sum, mppt) => sum + mppt.mppPowerW, 0);
  const opticalShadingLossW = Math.max(0, idealUnshadedPowerW - availableShadedModulePowerW);
  const seriesMismatchLossW = Math.max(
    0,
    availableShadedModulePowerW - independentStringPowerW - interconnectLossW,
  );
  const parallelMismatchLossW = Math.max(0, independentStringPowerW - arrayMppPowerW);
  const totalLossW = Math.max(0, idealUnshadedPowerW - arrayMppPowerW);
  const activeBypassDiodeCount = stringCurves.reduce(
    (sum, item) => sum + item.curve.activeBypassDiodeCount,
    0,
  );
  const reverseBiasedCellCount = stringCurves.reduce(
    (sum, item) => sum + item.curve.reverseBiasedCellCount,
    0,
  );
  const zenerClampedCellCount = stringCurves.reduce(
    (sum, item) => sum + item.curve.zenerClampedCellCount,
    0,
  );
  const hotSpotCellCount = stringCurves.reduce(
    (sum, item) => sum + item.curve.hotSpotCellCount,
    0,
  );
  const maxCellReverseVoltageV = Math.max(
    0,
    ...stringCurves.map((item) => item.curve.maxCellReverseVoltageV),
  );
  const maxCellDissipationW = Math.max(
    0,
    ...stringCurves.map((item) => item.curve.maxCellDissipationW),
  );
  const estimatedMaxCellTemperatureC = Math.max(
    cellTemperatureC,
    ...stringCurves.map(
      (item) => item.curve.estimatedMaxCellTemperatureC,
    ),
  );
  return {
    modelVersion: MODULE_LAYOUT_MODEL_VERSION,
    referenceIrradianceWm2,
    cellTemperatureC,
    moduleCount: layout.strings.reduce((sum, string) => sum + string.modules.length, 0),
    stringCount: layout.strings.length,
    mpptCount: mppts.length,
    idealUnshadedPowerW,
    availableShadedModulePowerW,
    independentStringPowerW,
    arrayMppPowerW,
    opticalShadingLossW,
    seriesMismatchLossW,
    parallelMismatchLossW,
    interconnectLossW,
    totalLossW,
    totalLossPercent: idealUnshadedPowerW > 0 ? (totalLossW / idealUnshadedPowerW) * 100 : 0,
    electricalMismatchPercentOfAvailable:
      availableShadedModulePowerW > 0
        ? ((seriesMismatchLossW + parallelMismatchLossW + interconnectLossW) / availableShadedModulePowerW) * 100
        : 0,
    reverseCharacteristicModel: reverseCharacteristic
      ? "pan-quadratic-cell"
      : "immediate-bypass",
    bypassDiodeForwardVoltageV,
    bypassDiodeResistanceOhm,
    topologyModelVersion: MODULE_CELL_TOPOLOGY_MODEL_VERSION,
    topologyFingerprint: manufacturerModuleTopologyFingerprint(
      layout.moduleTopology,
    ),
    topologyKind: layout.moduleTopology.kind,
    topologySource: layout.moduleTopology.source,
    physicalCellCount:
      layout.moduleTopology.cellRows * layout.moduleTopology.cellColumns,
    bypassSectionCount: layout.moduleTopology.bypassSections.length,
    activeBypassDiodeCount,
    reverseBiasedCellCount,
    zenerClampedCellCount,
    hotSpotCellCount,
    maxCellReverseVoltageV,
    maxCellDissipationW,
    estimatedMaxCellTemperatureC,
    strings: stringCurves.map(({ curve }) => ({
      stringId: curve.id,
      mpptIndex: curve.mpptIndex,
      mppVoltageV: curve.voltageAtIndependentMppV,
      mppCurrentA: curve.currentAtIndependentMppA,
      mppPowerW: curve.powerAtIndependentMppW,
      individuallyTrackedPowerW: curve.powerAtIndependentMppW,
    })),
    mppts,
    warnings: [
      `O cálculo usa ${MODULE_CELL_TOPOLOGY_MODEL_VERSION}: ${layout.moduleTopology.cellRows}x${layout.moduleTopology.cellColumns} células físicas, ${layout.moduleTopology.bypassSections.length} seções de bypass e topologia ${layout.moduleTopology.kind}.`,
      "Na simulação anual, a cena 2.5D projeta automaticamente o beam por célula; a difusa espacial permanece uniforme por módulo.",
      layout.moduleTopology.source === "manufacturer"
        ? "O mapa de células foi declarado como proveniente do fabricante."
        : "O mapa de células foi inferido pela tecnologia, contagem celular e diodos; confirme-o contra o datasheet antes de uso contratual.",
      layout.interconnectResistanceOhmPerModule > 0
        ? `A resistencia de interconexao foi aplicada como I2R com ${layout.interconnectResistanceOhmPerModule.toFixed(4)} ohm por modulo; a temperatura local dos condutores nao e iterada.`
        : "A resistencia de interconexao foi configurada como zero.",
      reverseCharacteristic
        ? `A caracteristica reversa quadratica por celula usa ${reverseCharacteristic.coefficientSource}=${reverseCharacteristic.quadraticCoefficientAperV2.toPrecision(5)} A/V2 e limita o grupo pelo diodo PAN (${bypassDiodeForwardVoltageV.toFixed(2)} V + Iexcesso x ${bypassDiodeResistanceOhm.toFixed(4)} ohm).`
        : "O PAN nao declarou a caracteristica reversa completa; acima de Isc o submodulo passa diretamente ao clamp de bypass configurado.",
      hotSpotCellCount > 0
        ? `Triagem de hot-spot: ${hotSpotCellCount} célula(s) atingem ${estimatedMaxCellTemperatureC.toFixed(1)} °C pelo modelo concentrado Rth·P; valide por ensaio/termografia.`
        : `A triagem concentrada não encontrou célula acima de ${layout.moduleTopology.hotSpotTemperatureLimitC.toFixed(0)} °C; máximo estimado ${estimatedMaxCellTemperatureC.toFixed(1)} °C.`,
      zenerClampedCellCount > 0
        ? `${zenerClampedCellCount} célula(s) alcançaram o clamp Zener declarado no PAN.`
        : "Nenhuma célula alcançou o clamp Zener no ponto analisado.",
    ],
  };
}

export function applyModuleLayoutShadePreset(
  layout: ModuleLayoutConfiguration,
  preset: "clear" | "bottom-substring" | "one-module" | "row-edge",
  shadedFactor = 0.15,
): ModuleLayoutConfiguration {
  const factor = clamp(shadedFactor, 0, 1);
  return {
    ...layout,
    strings: layout.strings.map((string, stringIndex) => ({
      ...string,
      modules: string.modules.map((module, moduleIndex) => {
        const substringIrradianceFactors =
          module.substringIrradianceFactors.map(
          (_, substringIndex) => {
            if (preset === "clear") return 1;
            if (preset === "bottom-substring") {
              return substringIndex === module.substringIrradianceFactors.length - 1 ? factor : 1;
            }
            if (preset === "one-module") {
              return stringIndex === 0 && moduleIndex === 0 ? factor : 1;
            }
            return moduleIndex === 0 ? factor : 1;
          },
        );
        return {
          ...module,
          substringIrradianceFactors,
          cellIrradianceFactors: expandSectionFactorsToCells(
            layout.moduleTopology,
            substringIrradianceFactors,
          ),
        };
      }),
    })),
  };
}

/**
 * Topologia interna do módulo.
 *
 * `full-cell` é a construção clássica: as substrings são faixas horizontais
 * empilhadas, todas em série. `half-cut` divide o módulo em duas metades
 * ligadas em PARALELO, cada uma com sua própria cadeia de substrings.
 *
 * A consequência prática é grande e é a razão de o mercado ter migrado: uma
 * sombra na borda inferior — o caso dominante, vinda da fileira da frente —
 * atinge só a metade de baixo. A metade de cima continua entregando corrente
 * pelo ramo paralelo.
 *
 * LIMITE DESTE MODELO: as substrings continuam representadas como faixas
 * horizontais nas DUAS topologias. Num módulo retrato de célula inteira elas
 * correm no sentido do comprimento, e uma sombra horizontal atravessa todas,
 * derrubando o módulo inteiro — é daí que vem o salto de desempenho observado
 * em campo. Aqui a vantagem calculada vem apenas da ligação em paralelo, e
 * portanto SUBESTIMA a diferença real. Fechar isso exige o mapa de células por
 * fabricante, que segue pendente.
 */
export type CellTopology = "full-cell" | "half-cut";

export type ModuleTopologyOptions = {
  topology: CellTopology;
  /**
   * Quantas substrings cada diodo de bypass cobre. Um diodo compartilhado
   * derruba o grupo inteiro quando qualquer membro deixa de conduzir, então
   * agrupar aumenta a perda por sombra.
   */
  substringsPerBypassDiode: number;
  bypassForwardVoltageV: number;
  /** Necessário para converter o ramo reverso por célula em tensão do grupo. */
  cellsInSeries?: number;
  /** Ausente mantém o comportamento legado de acionamento imediato. */
  reverseCharacteristic?: PvModuleReverseCharacteristic;
};

type SubstringSolution = { solution: ModuleIvSolution | null };

function groupSubstrings<T>(substrings: T[], perGroup: number) {
  const size = Math.max(1, Math.round(perGroup));
  const groups: T[][] = [];
  for (let index = 0; index < substrings.length; index += size) {
    groups.push(substrings.slice(index, index + size));
  }
  return groups;
}

/**
 * Tensão de uma cadeia em série de grupos de diodo, na corrente informada.
 * Um grupo é contornado quando o membro mais fraco não consegue conduzir.
 */
function chainVoltageAtCurrent(
  groups: SubstringSolution[][],
  currentA: number,
  substringCount: number,
  bypassForwardVoltageV: number,
  cellsInSeries: number | undefined,
  reverseCharacteristic: PvModuleReverseCharacteristic | undefined,
) {
  return groups.reduce(
    (chainVoltageV, group) =>
      chainVoltageV +
      protectedGroupVoltageAtCurrent(
        group,
        currentA,
        substringCount,
        cellsInSeries,
        reverseCharacteristic,
        bypassForwardVoltageV,
        reverseCharacteristic?.bypassDiodeResistanceOhm ?? 0,
      ),
    0,
  );
}

/**
 * Amostrador de tensão do módulo em função da corrente, para as duas
 * topologias. No half-cut as metades são resolvidas separadamente e compostas
 * em paralelo por amostragem: tensão comum, correntes somadas.
 */
export function buildModuleVoltageSampler(
  substrings: SubstringSolution[],
  options: ModuleTopologyOptions,
) {
  const substringCount = substrings.length;
  const bypassForwardVoltageV =
    options.reverseCharacteristic?.bypassDiodeForwardVoltageV ??
    options.bypassForwardVoltageV;
  const shortCircuitOf = (entry: SubstringSolution) =>
    entry.solution ? moduleCurrentAtVoltageA(entry.solution, 1e-7) : 0;

  if (options.topology === "full-cell" || substringCount < 2) {
    const groups = groupSubstrings(substrings, options.substringsPerBypassDiode);
    const maxCurrentA = Math.max(1e-6, ...substrings.map(shortCircuitOf));
    return {
      maxCurrentA,
      voltageAtCurrent: (currentA: number) =>
        chainVoltageAtCurrent(
          groups,
          currentA,
          substringCount,
          bypassForwardVoltageV,
          options.cellsInSeries,
          options.reverseCharacteristic,
        ),
    };
  }

  // Half-cut: primeira metade da lista é a metade superior, segunda é a
  // inferior. É a ordem que a máscara de sombra já usa ao longo da inclinação.
  const middle = Math.ceil(substringCount / 2);
  const halves = [substrings.slice(0, middle), substrings.slice(middle)];
  const halfSamplers = halves.map((half) => {
    const groups = groupSubstrings(half, options.substringsPerBypassDiode);
    // Cada metade percorre a TENSÃO INTEIRA do módulo com metade da corrente:
    // as células são cortadas ao meio, então há tantas em série quanto no
    // módulo de célula inteira, cada uma com metade da área. Dividir a tensão
    // pelas substrings do módulo daria meia tensão por metade, que é a
    // topologia errada.
    const halfCurrentScale = 0.5;
    const maxCurrentA =
      Math.max(1e-6, ...half.map(shortCircuitOf)) * halfCurrentScale;
    const samples = 81;
    const currents = Array.from(
      { length: samples },
      (_, index) => (maxCurrentA * index) / (samples - 1),
    );
    const voltages = currents.map((currentA) =>
      chainVoltageAtCurrent(
        groups,
        currentA / halfCurrentScale,
        half.length,
        bypassForwardVoltageV,
        options.cellsInSeries,
        options.reverseCharacteristic,
      ),
    );
    // Corrente em função da tensão, por interpolação sobre a amostra. A tensão
    // decresce com a corrente, então a inversa é bem definida.
    const currentAtVoltage = (voltageV: number) => {
      if (voltageV >= voltages[0]) return 0;
      if (voltageV <= voltages[voltages.length - 1]) return maxCurrentA;
      for (let index = 1; index < voltages.length; index += 1) {
        if (voltageV >= voltages[index]) {
          const upper = voltages[index - 1];
          const lower = voltages[index];
          const span = upper - lower;
          const position = span > 1e-12 ? (upper - voltageV) / span : 0;
          return (
            currents[index - 1] +
            (currents[index] - currents[index - 1]) * position
          );
        }
      }
      return maxCurrentA;
    };
    return { maxCurrentA, openVoltageV: voltages[0], currentAtVoltage };
  });

  const maxCurrentA = halfSamplers.reduce(
    (total, half) => total + half.maxCurrentA,
    0,
  );
  const openVoltageV = Math.max(
    ...halfSamplers.map((half) => half.openVoltageV),
  );

  return {
    maxCurrentA,
    voltageAtCurrent: (currentA: number) => {
      if (currentA <= 0) return openVoltageV;
      if (currentA >= maxCurrentA) {
        return -2 *
          (bypassForwardVoltageV +
            currentA *
              (options.reverseCharacteristic?.bypassDiodeResistanceOhm ?? 0));
      }
      // Tensão comum às duas metades cuja soma de correntes é a pedida.
      let lowerV = -2 *
        (bypassForwardVoltageV +
          currentA *
            (options.reverseCharacteristic?.bypassDiodeResistanceOhm ?? 0));
      let upperV = openVoltageV;
      for (let iteration = 0; iteration < 40; iteration += 1) {
        const midpointV = (lowerV + upperV) / 2;
        const total = halfSamplers.reduce(
          (sum, half) => sum + half.currentAtVoltage(midpointV),
          0,
        );
        if (total > currentA) {
          lowerV = midpointV;
        } else {
          upperV = midpointV;
        }
      }
      return (lowerV + upperV) / 2;
    },
  };
}

export function inferModuleTopology(moduleSpec: PvModule): { topology: CellTopology, cellsX: number, cellsY: number } {
  const topology = inferManufacturerModuleTopology(moduleSpec);
  return {
    topology: topology.kind,
    cellsX: topology.cellColumns,
    cellsY: topology.cellRows,
  };
}
