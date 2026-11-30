import {
  moduleCurrentAtVoltageA,
  moduleIvSolution,
  type ModuleIvSolution,
  type PvModule,
  type PvModuleReverseCharacteristic,
} from "./electrical.ts";

export const MODULE_CELL_TOPOLOGY_MODEL_VERSION =
  "PVBR Manufacturer Cell Topology 1.0";

export type ModuleCellTopologyKind = "full-cell" | "half-cut";
export type ModuleCellOrientation = "portrait" | "landscape";

export type ModuleCellPath = {
  id: string;
  /** Índices row-major das células físicas ligadas em série neste caminho. */
  cellIndexes: number[];
};

export type ModuleBypassSection = {
  id: string;
  /** Caminhos em paralelo protegidos pelo mesmo diodo de bypass. */
  parallelPaths: ModuleCellPath[];
};

/**
 * Mapa elétrico e geométrico de um módulo de fabricante.
 *
 * As seções estão em série. Dentro de cada seção, um módulo full-cell possui
 * um caminho; um half-cut típico possui dois caminhos de meias-células em
 * paralelo. Cada seção inteira é protegida por um diodo de bypass.
 */
export type ManufacturerModuleTopology = {
  modelVersion: typeof MODULE_CELL_TOPOLOGY_MODEL_VERSION;
  source: "manufacturer" | "inferred";
  kind: ModuleCellTopologyKind;
  orientation: ModuleCellOrientation;
  cellRows: number;
  cellColumns: number;
  /** Células em série equivalentes publicadas no PAN/CEC. */
  seriesCellCount: number;
  bypassSections: ModuleBypassSection[];
  /** Modelo concentrado e auditável; não substitui CFD nem termografia. */
  cellThermalResistanceCPerW: number;
  hotSpotTemperatureLimitC: number;
};

export type ModuleTopologyValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

export type CellModuleOperatingDiagnostics = {
  activeBypassDiodeCount: number;
  bypassDiodeCurrentA: number;
  reverseBiasedCellCount: number;
  zenerClampedCellCount: number;
  hotSpotCellCount: number;
  maxCellReverseVoltageV: number;
  maxCellDissipationW: number;
  estimatedMaxCellTemperatureC: number;
};

export type CellLevelModuleSampler = {
  maxCurrentA: number;
  openCircuitVoltageV: number;
  idealUnshadedPowerW: number;
  availableCellPowerW: number;
  voltageAtCurrent: (currentA: number) => number;
  diagnosticsAtCurrent: (currentA: number) => CellModuleOperatingDiagnostics;
};

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function physicalCellCountFromTechnology(moduleSpec: PvModule, halfCut: boolean) {
  const normalized = moduleSpec.technology
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const explicit = normalized.match(/\b(\d{2,3})\s*(?:meia|meias|half)/)?.[1];
  if (explicit) return Number(explicit);
  const series = Math.max(1, Math.round(moduleSpec.cellsInSeries ?? 72));
  return halfCut ? series * 2 : series;
}

function inferredColumnCount(physicalCellCount: number) {
  if (physicalCellCount % 6 === 0) return 6;
  for (
    let candidate = Math.floor(Math.sqrt(physicalCellCount));
    candidate >= 1;
    candidate -= 1
  ) {
    if (physicalCellCount % candidate === 0) return candidate;
  }
  return 1;
}

function cellsInRectangle(
  columns: number,
  firstRow: number,
  lastRowExclusive: number,
  firstColumn: number,
  lastColumnExclusive: number,
) {
  const indexes: number[] = [];
  for (let row = firstRow; row < lastRowExclusive; row += 1) {
    const forward = (row - firstRow) % 2 === 0;
    if (forward) {
      for (let column = firstColumn; column < lastColumnExclusive; column += 1) {
        indexes.push(row * columns + column);
      }
    } else {
      for (let column = lastColumnExclusive - 1; column >= firstColumn; column -= 1) {
        indexes.push(row * columns + column);
      }
    }
  }
  return indexes;
}

function rotateTopologyToLandscape(
  topology: ManufacturerModuleTopology,
): ManufacturerModuleTopology {
  const oldRows = topology.cellRows;
  const oldColumns = topology.cellColumns;
  const rotateIndex = (index: number) => {
    const row = Math.floor(index / oldColumns);
    const column = index % oldColumns;
    const nextRow = column;
    const nextColumn = oldRows - 1 - row;
    return nextRow * oldRows + nextColumn;
  };
  return {
    ...topology,
    orientation: "landscape",
    cellRows: oldColumns,
    cellColumns: oldRows,
    bypassSections: topology.bypassSections.map((section) => ({
      ...section,
      parallelPaths: section.parallelPaths.map((path) => ({
        ...path,
        cellIndexes: path.cellIndexes.map(rotateIndex),
      })),
    })),
  };
}

/**
 * Infere apenas topologias industriais usuais. A proveniência permanece
 * `inferred`; um mapa fornecido pelo fabricante deve entrar explicitamente.
 */
export function inferManufacturerModuleTopology(
  moduleSpec: PvModule,
  orientation: ModuleCellOrientation = "portrait",
): ManufacturerModuleTopology {
  const normalizedTechnology = moduleSpec.technology
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const halfCut = /half|meia/.test(normalizedTechnology);
  const physicalCellCount = physicalCellCountFromTechnology(moduleSpec, halfCut);
  const columns = inferredColumnCount(physicalCellCount);
  const rows = Math.max(1, Math.ceil(physicalCellCount / columns));
  const seriesCellCount = Math.max(
    1,
    Math.round(moduleSpec.cellsInSeries ?? (halfCut ? physicalCellCount / 2 : physicalCellCount)),
  );
  const sectionCount = Math.max(1, Math.round(moduleSpec.bypassDiodeCount ?? 3));
  const bypassSections: ModuleBypassSection[] = [];

  for (let sectionIndex = 0; sectionIndex < sectionCount; sectionIndex += 1) {
    const firstColumn = Math.floor((sectionIndex * columns) / sectionCount);
    const lastColumn = Math.floor(((sectionIndex + 1) * columns) / sectionCount);
    if (halfCut) {
      const middleRow = Math.floor(rows / 2);
      bypassSections.push({
        id: `bypass-${sectionIndex + 1}`,
        parallelPaths: [
          {
            id: `bypass-${sectionIndex + 1}-upper`,
            cellIndexes: cellsInRectangle(
              columns,
              0,
              middleRow,
              firstColumn,
              lastColumn,
            ),
          },
          {
            id: `bypass-${sectionIndex + 1}-lower`,
            cellIndexes: cellsInRectangle(
              columns,
              middleRow,
              rows,
              firstColumn,
              lastColumn,
            ),
          },
        ],
      });
    } else {
      bypassSections.push({
        id: `bypass-${sectionIndex + 1}`,
        parallelPaths: [
          {
            id: `bypass-${sectionIndex + 1}-series`,
            cellIndexes: cellsInRectangle(
              columns,
              0,
              rows,
              firstColumn,
              lastColumn,
            ),
          },
        ],
      });
    }
  }

  const portrait: ManufacturerModuleTopology = {
    modelVersion: MODULE_CELL_TOPOLOGY_MODEL_VERSION,
    source: "inferred",
    kind: halfCut ? "half-cut" : "full-cell",
    orientation: "portrait",
    cellRows: rows,
    cellColumns: columns,
    seriesCellCount,
    bypassSections,
    cellThermalResistanceCPerW: 2.5,
    hotSpotTemperatureLimitC: 150,
  };
  return orientation === "landscape"
    ? rotateTopologyToLandscape(portrait)
    : portrait;
}

export function normalizeManufacturerModuleTopology(
  input: ManufacturerModuleTopology | undefined,
  moduleSpec: PvModule,
): ManufacturerModuleTopology {
  if (!input) return inferManufacturerModuleTopology(moduleSpec);
  return {
    modelVersion: MODULE_CELL_TOPOLOGY_MODEL_VERSION,
    source: input.source === "manufacturer" ? "manufacturer" : "inferred",
    kind: input.kind === "half-cut" ? "half-cut" : "full-cell",
    orientation: input.orientation === "landscape" ? "landscape" : "portrait",
    cellRows: Math.round(input.cellRows),
    cellColumns: Math.round(input.cellColumns),
    seriesCellCount: Math.round(input.seriesCellCount),
    bypassSections: Array.isArray(input.bypassSections)
      ? input.bypassSections.map((section, sectionIndex) => ({
          id: section.id || `bypass-${sectionIndex + 1}`,
          parallelPaths: Array.isArray(section.parallelPaths)
            ? section.parallelPaths.map((path, pathIndex) => ({
                id: path.id || `path-${pathIndex + 1}`,
                cellIndexes: Array.isArray(path.cellIndexes)
                  ? path.cellIndexes.map((index) => Math.round(index))
                  : [],
              }))
            : [],
        }))
      : [],
    cellThermalResistanceCPerW: Number.isFinite(input.cellThermalResistanceCPerW)
      ? input.cellThermalResistanceCPerW
      : 2.5,
    hotSpotTemperatureLimitC: Number.isFinite(input.hotSpotTemperatureLimitC)
      ? input.hotSpotTemperatureLimitC
      : 150,
  };
}

export function validateManufacturerModuleTopology(
  topology: ManufacturerModuleTopology,
): ModuleTopologyValidation[] {
  const issues: ModuleTopologyValidation[] = [];
  const physicalCellCount = topology.cellRows * topology.cellColumns;
  if (
    !Number.isInteger(topology.cellRows) ||
    !Number.isInteger(topology.cellColumns) ||
    topology.cellRows <= 0 ||
    topology.cellColumns <= 0 ||
    physicalCellCount > 400
  ) {
    issues.push({
      id: "cell-grid",
      severity: "error",
      message: "A grade celular deve ter linhas e colunas inteiras, positivas e no máximo 400 células.",
    });
    return issues;
  }
  if (!topology.bypassSections.length) {
    issues.push({
      id: "bypass-sections",
      severity: "error",
      message: "A topologia deve possuir ao menos uma seção protegida por diodo.",
    });
  }
  const uses = Array.from({ length: physicalCellCount }, () => 0);
  for (const section of topology.bypassSections) {
    if (!section.parallelPaths.length) {
      issues.push({
        id: `paths-${section.id}`,
        severity: "error",
        message: `A seção ${section.id} não possui caminhos elétricos.`,
      });
    }
    for (const path of section.parallelPaths) {
      if (!path.cellIndexes.length) {
        issues.push({
          id: `cells-${path.id}`,
          severity: "error",
          message: `O caminho ${path.id} não possui células.`,
        });
      }
      for (const cellIndex of path.cellIndexes) {
        if (
          !Number.isInteger(cellIndex) ||
          cellIndex < 0 ||
          cellIndex >= physicalCellCount
        ) {
          issues.push({
            id: `cell-index-${path.id}`,
            severity: "error",
            message: `O caminho ${path.id} referencia uma célula fora da grade.`,
          });
          continue;
        }
        uses[cellIndex] += 1;
      }
    }
  }
  if (uses.some((count) => count !== 1)) {
    issues.push({
      id: "cell-coverage",
      severity: "error",
      message: "Cada célula física deve aparecer exatamente uma vez no mapa elétrico.",
    });
  }
  if (
    !Number.isFinite(topology.cellThermalResistanceCPerW) ||
    topology.cellThermalResistanceCPerW < 0 ||
    topology.cellThermalResistanceCPerW > 20
  ) {
    issues.push({
      id: "cell-thermal-resistance",
      severity: "error",
      message: "A resistência térmica celular deve ficar entre 0 e 20 °C/W.",
    });
  }
  if (
    !Number.isFinite(topology.hotSpotTemperatureLimitC) ||
    topology.hotSpotTemperatureLimitC < 60 ||
    topology.hotSpotTemperatureLimitC > 250
  ) {
    issues.push({
      id: "hot-spot-limit",
      severity: "error",
      message: "O limite de triagem de hot-spot deve ficar entre 60 e 250 °C.",
    });
  }
  const pathSeriesCounts = topology.bypassSections.flatMap((section) =>
    section.parallelPaths.map((path) => path.cellIndexes.length),
  );
  const expectedPathCells = topology.seriesCellCount / topology.bypassSections.length;
  if (
    pathSeriesCounts.some(
      (count) => Math.abs(count - expectedPathCells) > 1,
    )
  ) {
    issues.push({
      id: "series-cell-count",
      severity: "warning",
      message: "O mapa físico não fecha uniformemente com o número de células em série declarado; confirme o datasheet do fabricante.",
    });
  }
  return issues;
}

export function manufacturerModuleTopologyFingerprint(
  topology: ManufacturerModuleTopology,
) {
  const canonical = JSON.stringify({
    modelVersion: topology.modelVersion,
    source: topology.source,
    kind: topology.kind,
    orientation: topology.orientation,
    cellRows: topology.cellRows,
    cellColumns: topology.cellColumns,
    seriesCellCount: topology.seriesCellCount,
    bypassSections: topology.bypassSections.map((section) => ({
      id: section.id,
      parallelPaths: section.parallelPaths.map((path) => ({
        id: path.id,
        cellIndexes: path.cellIndexes,
      })),
    })),
    cellThermalResistanceCPerW: Number(
      topology.cellThermalResistanceCPerW.toFixed(6),
    ),
    hotSpotTemperatureLimitC: Number(topology.hotSpotTemperatureLimitC.toFixed(3)),
  });
  let hash = 2166136261;
  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= canonical.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `manufacturer-module-topology-v1-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function expandSectionFactorsToCells(
  topology: ManufacturerModuleTopology,
  sectionFactors: readonly number[],
) {
  const physicalCellCount = topology.cellRows * topology.cellColumns;
  const factors = Array.from({ length: physicalCellCount }, () => 1);
  topology.bypassSections.forEach((section, sectionIndex) => {
    const sourceIndex = Math.min(
      sectionFactors.length - 1,
      Math.floor((sectionIndex * Math.max(1, sectionFactors.length)) /
        topology.bypassSections.length),
    );
    const factor = clamp(Number(sectionFactors[Math.max(0, sourceIndex)] ?? 1), 0, 1.2);
    section.parallelPaths.forEach((path) => {
      path.cellIndexes.forEach((cellIndex) => {
        factors[cellIndex] = factor;
      });
    });
  });
  return factors;
}

export function aggregateCellFactorsByBypassSection(
  topology: ManufacturerModuleTopology,
  cellFactors: readonly number[],
) {
  return topology.bypassSections.map((section) => {
    let minimum = 1.2;
    for (const path of section.parallelPaths) {
      for (const cellIndex of path.cellIndexes) {
        minimum = Math.min(minimum, clamp(Number(cellFactors[cellIndex] ?? 1), 0, 1.2));
      }
    }
    return minimum;
  });
}

function voltageAtCurrent(solution: ModuleIvSolution, currentA: number) {
  const shortCircuitCurrentA = moduleCurrentAtVoltageA(solution, 1e-7);
  if (currentA <= 0) return solution.openCircuitVoltageV;
  if (currentA >= shortCircuitCurrentA) return 0;
  let lowerV = 0;
  let upperV = solution.openCircuitVoltageV;
  for (let iteration = 0; iteration < 22; iteration += 1) {
    const midpointV = (lowerV + upperV) / 2;
    if (moduleCurrentAtVoltageA(solution, midpointV) > currentA) lowerV = midpointV;
    else upperV = midpointV;
  }
  return (lowerV + upperV) / 2;
}

function cellVoltageAtCurrent(
  solution: ModuleIvSolution,
  normalizedModuleCurrentA: number,
  seriesCellCount: number,
  reverseCharacteristic: PvModuleReverseCharacteristic | undefined,
) {
  const shortCircuitCurrentA = moduleCurrentAtVoltageA(solution, 1e-7);
  if (normalizedModuleCurrentA <= shortCircuitCurrentA) {
    return {
      voltageV: voltageAtCurrent(solution, normalizedModuleCurrentA) / seriesCellCount,
      zenerClamped: false,
    };
  }
  if (!reverseCharacteristic) {
    return { voltageV: -1000, zenerClamped: false };
  }
  const excessCurrentA = Math.max(
    0,
    normalizedModuleCurrentA - solution.parameters.photocurrentA,
  );
  let reverseVoltageV = -Math.sqrt(
    excessCurrentA / reverseCharacteristic.quadraticCoefficientAperV2,
  );
  const breakdownVoltageV = reverseCharacteristic.breakdownVoltageV;
  const zenerClamped =
    Number.isFinite(breakdownVoltageV) &&
    reverseVoltageV < -Math.abs(breakdownVoltageV!);
  if (zenerClamped) reverseVoltageV = -Math.abs(breakdownVoltageV!);
  return {
    voltageV:
      reverseVoltageV -
      (normalizedModuleCurrentA * solution.parameters.seriesResistanceOhm) /
        seriesCellCount,
    zenerClamped,
  };
}

type SampledPath = {
  cellIndexes: number[];
  currentsA: number[];
  voltagesV: number[];
  maxCurrentA: number;
  openCircuitVoltageV: number;
  currentAtVoltage: (voltageV: number) => number;
  cellStatesAtCurrent: (currentA: number) => Array<{
    cellIndex: number;
    voltageV: number;
    zenerClamped: boolean;
  }>;
};

function interpolateCurrentAtVoltage(
  currentsA: readonly number[],
  voltagesV: readonly number[],
  voltageV: number,
) {
  if (voltageV >= voltagesV[0]) return 0;
  if (voltageV <= voltagesV[voltagesV.length - 1]) {
    return currentsA[currentsA.length - 1];
  }
  for (let index = 1; index < voltagesV.length; index += 1) {
    if (voltageV >= voltagesV[index]) {
      const upperV = voltagesV[index - 1];
      const lowerV = voltagesV[index];
      const fraction = upperV === lowerV ? 0 : (upperV - voltageV) / (upperV - lowerV);
      return currentsA[index - 1] +
        (currentsA[index] - currentsA[index - 1]) * fraction;
    }
  }
  return currentsA[currentsA.length - 1];
}

/**
 * Resolve um módulo usando o mapa físico de células, seções de bypass e
 * caminhos paralelos. A temperatura de hot-spot é uma triagem concentrada
 * Rth·P; nenhum resultado é apresentado como ensaio térmico do fabricante.
 */
export function buildCellLevelModuleSampler(
  moduleSpec: PvModule,
  topology: ManufacturerModuleTopology,
  cellIrradianceFactors: readonly number[],
  irradianceWm2: number,
  cellTemperatureC: number,
  bypassForwardVoltageV: number,
  bypassResistanceOhm: number,
): CellLevelModuleSampler {
  const validation = validateManufacturerModuleTopology(topology);
  const blocking = validation.find((issue) => issue.severity === "error");
  if (blocking) throw new Error(blocking.message);
  const physicalCellCount = topology.cellRows * topology.cellColumns;
  if (cellIrradianceFactors.length !== physicalCellCount) {
    throw new Error(
      `A máscara celular possui ${cellIrradianceFactors.length} valores; a topologia exige ${physicalCellCount}.`,
    );
  }
  const ideal = moduleIvSolution(moduleSpec, irradianceWm2, cellTemperatureC);
  if (!ideal) throw new Error("O módulo não possui solução one-diode válida para a topologia celular.");
  const reverseCharacteristic = moduleSpec.oneDiode?.reverseCharacteristic;
  const factorKeys = cellIrradianceFactors.map((factor) =>
    clamp(Number(factor), 0, 1.2).toFixed(6),
  );
  const solutions = new Map<string, ModuleIvSolution>();
  const solutionFor = (key: string) => {
    const cached = solutions.get(key);
    if (cached) return cached;
    const factor = Number(key);
    const solution = moduleIvSolution(
      moduleSpec,
      Math.max(0.01, irradianceWm2 * factor),
      cellTemperatureC,
    );
    if (!solution) throw new Error("Falha ao resolver uma célula sombreada pelo modelo one-diode.");
    solutions.set(key, solution);
    return solution;
  };
  const currentScale = topology.kind === "half-cut" ? 0.5 : 1;
  const pathMaximumCurrentA =
    moduleCurrentAtVoltageA(ideal, 1e-7) * currentScale * 1.35;

  const sampledSections = topology.bypassSections.map((section) => {
    const paths: SampledPath[] = section.parallelPaths.map((path) => {
      const grouped = new Map<string, number>();
      path.cellIndexes.forEach((cellIndex) => {
        const key = factorKeys[cellIndex];
        grouped.set(key, (grouped.get(key) ?? 0) + 1);
      });
      const cellStatesAtCurrent = (pathCurrentA: number) =>
        path.cellIndexes.map((cellIndex) => {
          const state = cellVoltageAtCurrent(
            solutionFor(factorKeys[cellIndex]),
            pathCurrentA / currentScale,
            topology.seriesCellCount,
            reverseCharacteristic,
          );
          return { cellIndex, ...state };
        });
      const voltageAtPathCurrent = (pathCurrentA: number) => {
        let voltageV = 0;
        for (const [key, count] of grouped) {
          voltageV +=
            cellVoltageAtCurrent(
              solutionFor(key),
              pathCurrentA / currentScale,
              topology.seriesCellCount,
              reverseCharacteristic,
            ).voltageV * count;
        }
        return voltageV;
      };
      const samples = 81;
      const currentsA = Array.from(
        { length: samples },
        (_, index) => (pathMaximumCurrentA * index) / (samples - 1),
      );
      const voltagesV = currentsA.map(voltageAtPathCurrent);
      return {
        cellIndexes: path.cellIndexes,
        currentsA,
        voltagesV,
        maxCurrentA: pathMaximumCurrentA,
        openCircuitVoltageV: voltagesV[0],
        currentAtVoltage: (voltageV: number) =>
          interpolateCurrentAtVoltage(currentsA, voltagesV, voltageV),
        cellStatesAtCurrent,
      };
    });
    const totalMaximumCurrentA = paths.reduce((sum, path) => sum + path.maxCurrentA, 0);
    const openCircuitVoltageV = Math.max(...paths.map((path) => path.openCircuitVoltageV));
    const rawVoltageAtCurrent = (moduleCurrentA: number) => {
      if (moduleCurrentA <= 0) return openCircuitVoltageV;
      let lowerV = Math.min(...paths.map((path) => path.voltagesV[path.voltagesV.length - 1]));
      let upperV = openCircuitVoltageV;
      for (let iteration = 0; iteration < 36; iteration += 1) {
        const midpointV = (lowerV + upperV) / 2;
        const totalCurrentA = paths.reduce(
          (sum, path) => sum + path.currentAtVoltage(midpointV),
          0,
        );
        if (totalCurrentA > moduleCurrentA) lowerV = midpointV;
        else upperV = midpointV;
      }
      return (lowerV + upperV) / 2;
    };
    const stateAtCurrent = (moduleCurrentA: number) => {
      const rawVoltageV = rawVoltageAtCurrent(moduleCurrentA);
      const bypassClampV = -(
        bypassForwardVoltageV +
        Math.max(0, moduleCurrentA) * bypassResistanceOhm
      );
      const bypassActive = rawVoltageV < bypassClampV;
      const voltageV = Math.max(rawVoltageV, bypassClampV);
      const pathCurrentsA = paths.map((path) => path.currentAtVoltage(voltageV));
      const pathCurrentA = pathCurrentsA.reduce((sum, currentA) => sum + currentA, 0);
      return {
        voltageV,
        bypassActive,
        bypassCurrentA: bypassActive ? Math.max(0, moduleCurrentA - pathCurrentA) : 0,
        pathCurrentsA,
      };
    };
    return { paths, totalMaximumCurrentA, openCircuitVoltageV, stateAtCurrent };
  });

  const maxCurrentA = Math.max(
    ideal.mppCurrentA * 1.35,
    ...sampledSections.map((section) => section.totalMaximumCurrentA),
  );
  const voltageAtCurrent = (currentA: number) =>
    sampledSections.reduce(
      (sum, section) => sum + section.stateAtCurrent(currentA).voltageV,
      0,
    );
  const diagnosticsAtCurrent = (currentA: number): CellModuleOperatingDiagnostics => {
    let activeBypassDiodeCount = 0;
    let bypassDiodeCurrentA = 0;
    let reverseBiasedCellCount = 0;
    let zenerClampedCellCount = 0;
    let hotSpotCellCount = 0;
    let maxCellReverseVoltageV = 0;
    let maxCellDissipationW = 0;
    let estimatedMaxCellTemperatureC = cellTemperatureC;
    sampledSections.forEach((section) => {
      const sectionState = section.stateAtCurrent(currentA);
      if (sectionState.bypassActive) activeBypassDiodeCount += 1;
      bypassDiodeCurrentA += sectionState.bypassCurrentA;
      section.paths.forEach((path, pathIndex) => {
        const pathCurrentA = sectionState.pathCurrentsA[pathIndex];
        path.cellStatesAtCurrent(pathCurrentA).forEach((cell) => {
          if (cell.voltageV >= 0) return;
          reverseBiasedCellCount += 1;
          if (cell.zenerClamped) zenerClampedCellCount += 1;
          const reverseVoltageV = Math.abs(cell.voltageV);
          const dissipationW = reverseVoltageV * pathCurrentA;
          const estimatedTemperatureC =
            cellTemperatureC +
            dissipationW * topology.cellThermalResistanceCPerW;
          maxCellReverseVoltageV = Math.max(maxCellReverseVoltageV, reverseVoltageV);
          maxCellDissipationW = Math.max(maxCellDissipationW, dissipationW);
          estimatedMaxCellTemperatureC = Math.max(
            estimatedMaxCellTemperatureC,
            estimatedTemperatureC,
          );
          if (estimatedTemperatureC >= topology.hotSpotTemperatureLimitC) {
            hotSpotCellCount += 1;
          }
        });
      });
    });
    return {
      activeBypassDiodeCount,
      bypassDiodeCurrentA,
      reverseBiasedCellCount,
      zenerClampedCellCount,
      hotSpotCellCount,
      maxCellReverseVoltageV,
      maxCellDissipationW,
      estimatedMaxCellTemperatureC,
    };
  };

  const availableCellPowerW =
    factorKeys.reduce((sum, key) => {
      const factor = Number(key);
      if (factor <= 0) return sum;
      return sum +
        (moduleIvSolution(moduleSpec, irradianceWm2 * factor, cellTemperatureC)
          ?.mppPowerW ?? 0);
    }, 0) / physicalCellCount;

  return {
    maxCurrentA,
    openCircuitVoltageV: voltageAtCurrent(0),
    idealUnshadedPowerW: ideal.mppPowerW,
    availableCellPowerW,
    voltageAtCurrent,
    diagnosticsAtCurrent,
  };
}
