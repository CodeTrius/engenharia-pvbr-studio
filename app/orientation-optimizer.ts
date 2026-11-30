import {
  calculateSolarPosition,
  type ClimateDataset,
  type SimulationConfiguration,
} from "./simulation.ts";
import {
  calculateTransposition,
  type TranspositionModel,
} from "./transposition.ts";

/**
 * Otimização de orientação: varredura de inclinação e azimute buscando o
 * melhor aproveitamento do recurso.
 *
 * A varredura usa SOMENTE a transposição, isto é, a irradiação que chega ao
 * plano dos módulos. Isso não é economia de esforço: a orientação é decidida
 * pelo recurso incidente, e a cadeia elétrica atua praticamente como um
 * multiplicador constante ao longo da grade. Rodar 8.760 horas da cadeia
 * completa em cada ponto tornaria a ferramenta inutilizável sem mudar o ponto
 * ótimo de forma relevante.
 *
 * O que essa escolha custa está declarado: sombra próxima, horizonte e limites
 * do inversor não entram. Depois de escolher a orientação, o cálculo completo
 * deve ser executado para confirmar.
 */
export const ORIENTATION_OPTIMIZER_VERSION =
  "PVBR Orientation Sweep 0.1";

export const ORIENTATION_OPTIMIZER_LIMITATIONS = [
  "A varredura considera apenas a irradiação incidente: sombra próxima, horizonte, IAM, sujidade e limites do inversor não participam.",
  "Orientações próximas do ótimo diferem por frações de por cento; a escolha final costuma ser decidida por estrutura, vento e manutenção, não por essa diferença.",
  "Para plantas com tracker a varredura não se aplica: a orientação é dinâmica.",
  "O ótimo é o do recurso no período escolhido; sob compensação de energia, o ótimo econômico pode ser outro.",
] as const;

export type OrientationObjective =
  | { kind: "annual" }
  /** Meses de 1 a 12; útil para priorizar inverno ou período seco. */
  | { kind: "months"; months: number[] }
  /** Doze pesos, para casar com um perfil de consumo. */
  | { kind: "monthly-weights"; weights: number[] };

export type OrientationGridPoint = {
  tiltDeg: number;
  azimuthDeg: number;
  annualPoaKwhM2: number;
  monthlyPoaKwhM2: number[];
  /** Valor conforme o objetivo escolhido. */
  objectiveValue: number;
  /** Fração do ótimo, de 0 a 1. */
  relativeToOptimum: number;
};

export type OrientationOptimizationResult = {
  version: typeof ORIENTATION_OPTIMIZER_VERSION;
  transpositionModel: TranspositionModel;
  objective: OrientationObjective;
  grid: OrientationGridPoint[];
  optimum: OrientationGridPoint;
  /** Orientação informada como referência, se houver. */
  current: (OrientationGridPoint & { lossVsOptimumPercent: number }) | null;
  warnings: string[];
};

export type OrientationOptimizationError = {
  code: "empty-dataset" | "invalid-range" | "invalid-objective";
  message: string;
};

const DEFAULT_TILT_STEPS = 13;
const DEFAULT_AZIMUTH_STEPS = 13;

function objectiveValueOf(
  monthly: number[],
  annual: number,
  objective: OrientationObjective,
) {
  if (objective.kind === "annual") return annual;
  if (objective.kind === "months") {
    return objective.months.reduce(
      (total, month) => total + (monthly[month - 1] ?? 0),
      0,
    );
  }
  return objective.weights.reduce(
    (total, weight, index) => total + weight * monthly[index],
    0,
  );
}

function validateObjective(
  objective: OrientationObjective,
): OrientationOptimizationError | null {
  if (objective.kind === "months") {
    if (
      objective.months.length === 0 ||
      objective.months.some(
        (month) => !Number.isInteger(month) || month < 1 || month > 12,
      )
    ) {
      return {
        code: "invalid-objective",
        message: "Os meses do objetivo devem ser inteiros entre 1 e 12.",
      };
    }
  }
  if (objective.kind === "monthly-weights") {
    if (
      objective.weights.length !== 12 ||
      objective.weights.some((weight) => !Number.isFinite(weight) || weight < 0)
    ) {
      return {
        code: "invalid-objective",
        message:
          "Os pesos mensais devem ser doze valores finitos e não negativos.",
      };
    }
    if (objective.weights.every((weight) => weight === 0)) {
      return {
        code: "invalid-objective",
        message: "Ao menos um peso mensal precisa ser maior que zero.",
      };
    }
  }
  return null;
}

export function optimizeOrientation(
  dataset: ClimateDataset,
  configuration: SimulationConfiguration,
  options: {
    tiltRangeDeg?: [number, number];
    azimuthRangeDeg?: [number, number];
    tiltSteps?: number;
    azimuthSteps?: number;
    objective?: OrientationObjective;
    /** Orientação atual, para medir quanto se perde mantendo-a. */
    current?: { tiltDeg: number; azimuthDeg: number };
  } = {},
): {
  result: OrientationOptimizationResult | null;
  errors: OrientationOptimizationError[];
} {
  if (!dataset.records || dataset.records.length === 0) {
    return {
      result: null,
      errors: [
        { code: "empty-dataset", message: "A série climática está vazia." },
      ],
    };
  }
  const objective = options.objective ?? { kind: "annual" };
  const objectiveError = validateObjective(objective);
  if (objectiveError) return { result: null, errors: [objectiveError] };

  const [tiltMin, tiltMax] = options.tiltRangeDeg ?? [0, 60];
  const [azimuthMin, azimuthMax] = options.azimuthRangeDeg ?? [0, 360];
  const tiltSteps = Math.max(2, Math.round(options.tiltSteps ?? DEFAULT_TILT_STEPS));
  const azimuthSteps = Math.max(
    2,
    Math.round(options.azimuthSteps ?? DEFAULT_AZIMUTH_STEPS),
  );
  if (
    !(tiltMax > tiltMin) ||
    !(azimuthMax > azimuthMin) ||
    tiltMin < 0 ||
    tiltMax > 90
  ) {
    return {
      result: null,
      errors: [
        {
          code: "invalid-range",
          message:
            "Informe uma faixa de inclinação entre 0° e 90° e uma faixa de azimute crescente.",
        },
      ],
    };
  }

  // Posição solar depende só do instante, não da orientação: calculada uma vez
  // e reutilizada em toda a grade. É o que torna a varredura viável.
  const solarByRecord = dataset.records.map((record) =>
    calculateSolarPosition(
      record.dayOfYear,
      record.hour + 0.5,
      dataset.latitude,
      dataset.longitude,
      dataset.timeZone,
    ),
  );

  const transpositionModel = configuration.transposition.model;
  const albedo = configuration.albedo;

  const evaluate = (tiltDeg: number, azimuthDeg: number) => {
    const monthly = new Array(12).fill(0);
    let annual = 0;
    for (const [index, record] of dataset.records.entries()) {
      const solar = solarByRecord[index];
      if (solar.cosZenith <= 0) continue;
      const transposed = calculateTransposition({
        configuration: transpositionModel,
        ghiWm2: record.ghiWm2,
        dhiWm2: record.dhiWm2 ?? 0,
        dniWm2: record.dniWm2 ?? 0,
        solarZenithDeg: solar.zenithDeg,
        solarAzimuthDeg: solar.azimuthDeg,
        surfaceTiltDeg: tiltDeg,
        surfaceAzimuthDeg: azimuthDeg,
        groundAlbedo: albedo,
        dayOfYear: record.dayOfYear,
      });
      const kwh = transposed.poaGlobalWm2 / 1000;
      annual += kwh;
      monthly[record.month - 1] += kwh;
    }
    return { annual, monthly };
  };

  const grid: OrientationGridPoint[] = [];
  for (let tiltIndex = 0; tiltIndex < tiltSteps; tiltIndex += 1) {
    const tiltDeg =
      tiltMin + ((tiltMax - tiltMin) * tiltIndex) / (tiltSteps - 1);
    for (
      let azimuthIndex = 0;
      azimuthIndex < azimuthSteps;
      azimuthIndex += 1
    ) {
      const azimuthDeg =
        azimuthMin +
        ((azimuthMax - azimuthMin) * azimuthIndex) / (azimuthSteps - 1);
      const { annual, monthly } = evaluate(tiltDeg, azimuthDeg % 360);
      grid.push({
        tiltDeg,
        azimuthDeg: azimuthDeg % 360,
        annualPoaKwhM2: annual,
        monthlyPoaKwhM2: monthly,
        objectiveValue: objectiveValueOf(monthly, annual, objective),
        relativeToOptimum: 0,
      });
    }
  }

  const bestValue = Math.max(...grid.map((point) => point.objectiveValue));
  for (const point of grid) {
    point.relativeToOptimum =
      bestValue > 0 ? point.objectiveValue / bestValue : 0;
  }
  const optimum = grid.reduce((best, point) =>
    point.objectiveValue > best.objectiveValue ? point : best,
  );

  let current: OrientationOptimizationResult["current"] = null;
  if (options.current) {
    const { annual, monthly } = evaluate(
      options.current.tiltDeg,
      ((options.current.azimuthDeg % 360) + 360) % 360,
    );
    const objectiveValue = objectiveValueOf(monthly, annual, objective);
    current = {
      tiltDeg: options.current.tiltDeg,
      azimuthDeg: options.current.azimuthDeg,
      annualPoaKwhM2: annual,
      monthlyPoaKwhM2: monthly,
      objectiveValue,
      relativeToOptimum: bestValue > 0 ? objectiveValue / bestValue : 0,
      lossVsOptimumPercent:
        bestValue > 0 ? (1 - objectiveValue / bestValue) * 100 : 0,
    };
  }

  return {
    result: {
      version: ORIENTATION_OPTIMIZER_VERSION,
      transpositionModel,
      objective,
      grid,
      optimum,
      current,
      warnings: [
        `Varredura de ${grid.length} orientações usando ${transpositionModel}; somente irradiação incidente.`,
        ...ORIENTATION_OPTIMIZER_LIMITATIONS,
      ],
    },
    errors: [],
  };
}
