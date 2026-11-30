import { calculateTransposition } from "./transposition.ts";
import { distributeDailyIrradiation } from "./synthetic-climate.ts";
import type { TranspositionModel } from "./transposition.ts";

/**
 * Pré-dimensionamento: a primeira estimativa, em segundos, antes de existir
 * projeto detalhado.
 *
 * Responde a três perguntas de partida — quanta energia uma potência produz,
 * que potência atende um consumo, e que área isso ocupa — usando o método
 * mensal clássico: um dia representativo por mês, com a distribuição horária
 * de Collares-Pereira & Rabl e a transposição do motor.
 *
 * NÃO é o cálculo do projeto. Não há componentes, curva I–V, janela MPPT,
 * sombreamento nem diagrama de perdas: tudo isso é substituído por um único
 * desempenho global. A diferença para o cálculo detalhado é esperada e o
 * resultado diz isso de forma explícita.
 */
export const PRELIMINARY_DESIGN_VERSION = "PVBR Preliminary 0.1";

export const PRELIMINARY_DESIGN_LIMITATIONS = [
  "Estimativa preliminar: substitui toda a cadeia de perdas por um desempenho global único.",
  "Não considera equipamento, sombreamento, janela MPPT, temperatura hora a hora nem limites de rede.",
  "Usa um dia representativo por mês, não 8.760 horas; extremos e sequências não aparecem.",
  "Serve para orientar conversa inicial e dimensionar ordem de grandeza, nunca para proposta firme ou decisão de investimento.",
] as const;

/**
 * Dias médios de Klein: em cada mês, o dia cuja declinação mais se aproxima da
 * média mensal. É a escolha padrão do método mensal.
 */
export const KLEIN_REPRESENTATIVE_DAYS = [
  17, 47, 75, 105, 135, 162, 198, 228, 258, 288, 318, 344,
] as const;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Desempenho global padrão. Não é medição: é uma faixa usual de mercado para
 * sistema conectado à rede bem executado, e existe para dar ordem de grandeza.
 */
export const DEFAULT_PERFORMANCE_RATIO = 0.78;

export type PreliminaryTarget =
  | { kind: "capacity"; capacityKwp: number }
  | { kind: "annual-consumption"; annualKwh: number }
  | { kind: "available-area"; areaM2: number };

export type PreliminaryMonth = {
  month: number;
  representativeDayOfYear: number;
  dailyGhiKwhM2: number;
  dailyPoaKwhM2: number;
  monthlyPoaKwhM2: number;
  monthlyEnergyKwh: number;
};

export type PreliminaryDesignResult = {
  version: typeof PRELIMINARY_DESIGN_VERSION;
  transpositionModel: TranspositionModel;
  performanceRatio: number;
  tiltDeg: number;
  azimuthDeg: number;
  capacityKwp: number;
  /** Área ocupada pelos módulos, sem espaçamento entre fileiras. */
  moduleAreaM2: number;
  annualPoaKwhM2: number;
  annualEnergyKwh: number;
  specificYieldKwhKwp: number;
  months: PreliminaryMonth[];
  /** Preenchido quando o alvo é consumo: cobertura alcançada. */
  consumptionCoverage: {
    annualConsumptionKwh: number;
    coverageFraction: number;
  } | null;
  warnings: string[];
};

export type PreliminaryDesignError = {
  code:
    | "missing-monthly-ghi"
    | "invalid-target"
    | "invalid-performance-ratio"
    | "invalid-module-efficiency";
  message: string;
};

export function runPreliminaryDesign(options: {
  latitude: number;
  longitude: number;
  timeZone: number;
  /** Irradiação global horizontal média diária por mês, em kWh/m²/dia. */
  monthlyDailyGhiKwhM2: number[];
  tiltDeg: number;
  azimuthDeg: number;
  target: PreliminaryTarget;
  albedo?: number;
  transpositionModel?: TranspositionModel;
  performanceRatio?: number;
  /** Rendimento do módulo, para converter entre potência e área. */
  moduleEfficiencyPercent?: number;
}): {
  result: PreliminaryDesignResult | null;
  errors: PreliminaryDesignError[];
} {
  const monthly = options.monthlyDailyGhiKwhM2;
  if (
    !Array.isArray(monthly) ||
    monthly.length !== 12 ||
    monthly.some((value) => !Number.isFinite(value) || value <= 0 || value > 12)
  ) {
    return {
      result: null,
      errors: [
        {
          code: "missing-monthly-ghi",
          message:
            "Informe doze médias mensais de irradiação diária, entre 0 e 12 kWh/m²/dia.",
        },
      ],
    };
  }
  const performanceRatio = options.performanceRatio ?? DEFAULT_PERFORMANCE_RATIO;
  if (!(performanceRatio > 0) || performanceRatio > 1) {
    return {
      result: null,
      errors: [
        {
          code: "invalid-performance-ratio",
          message: "O desempenho global precisa estar entre 0 e 1.",
        },
      ],
    };
  }
  const moduleEfficiencyPercent = options.moduleEfficiencyPercent ?? 21;
  if (!(moduleEfficiencyPercent > 5) || moduleEfficiencyPercent > 30) {
    return {
      result: null,
      errors: [
        {
          code: "invalid-module-efficiency",
          message:
            "O rendimento do módulo precisa estar entre 5% e 30% para converter potência em área.",
        },
      ],
    };
  }

  const transpositionModel = options.transpositionModel ?? "perez-ineichen";
  const albedo = options.albedo ?? 0.2;
  const site = {
    latitude: options.latitude,
    longitude: options.longitude,
    timeZone: options.timeZone,
  };

  // Irradiação no plano, mês a mês, pelo dia representativo.
  const poaByMonth: number[] = [];
  for (let month = 0; month < 12; month += 1) {
    const dayOfYear = KLEIN_REPRESENTATIVE_DAYS[month];
    const hours = distributeDailyIrradiation(
      site,
      dayOfYear,
      monthly[month] * 1000,
    );
    let dailyPoaWhM2 = 0;
    for (const hour of hours) {
      if (hour.solar.cosZenith <= 0) continue;
      const transposed = calculateTransposition({
        configuration: transpositionModel,
        ghiWm2: hour.ghiWm2,
        dhiWm2: hour.dhiWm2,
        dniWm2: hour.dniWm2,
        solarZenithDeg: hour.solar.zenithDeg,
        solarAzimuthDeg: hour.solar.azimuthDeg,
        surfaceTiltDeg: options.tiltDeg,
        surfaceAzimuthDeg: options.azimuthDeg,
        groundAlbedo: albedo,
        dayOfYear,
      });
      dailyPoaWhM2 += transposed.poaGlobalWm2;
    }
    poaByMonth.push(dailyPoaWhM2 / 1000);
  }

  const annualPoaKwhM2 = poaByMonth.reduce(
    (total, daily, month) => total + daily * DAYS_IN_MONTH[month],
    0,
  );
  const specificYieldKwhKwp = annualPoaKwhM2 * performanceRatio;

  // Resolve a potência conforme o alvo declarado.
  let capacityKwp: number;
  let consumptionCoverage: PreliminaryDesignResult["consumptionCoverage"] = null;
  if (options.target.kind === "capacity") {
    capacityKwp = options.target.capacityKwp;
  } else if (options.target.kind === "annual-consumption") {
    capacityKwp =
      specificYieldKwhKwp > 0
        ? options.target.annualKwh / specificYieldKwhKwp
        : 0;
  } else {
    // Área disponível → potência instalável, pelo rendimento do módulo.
    capacityKwp = options.target.areaM2 * (moduleEfficiencyPercent / 100);
  }
  if (!Number.isFinite(capacityKwp) || capacityKwp <= 0) {
    return {
      result: null,
      errors: [
        {
          code: "invalid-target",
          message:
            "O alvo informado não resulta numa potência positiva. Revise potência, consumo ou área.",
        },
      ],
    };
  }
  if (options.target.kind === "annual-consumption") {
    const annual = capacityKwp * specificYieldKwhKwp;
    consumptionCoverage = {
      annualConsumptionKwh: options.target.annualKwh,
      coverageFraction:
        options.target.annualKwh > 0 ? annual / options.target.annualKwh : 0,
    };
  }

  const months: PreliminaryMonth[] = poaByMonth.map((dailyPoa, month) => ({
    month: month + 1,
    representativeDayOfYear: KLEIN_REPRESENTATIVE_DAYS[month],
    dailyGhiKwhM2: monthly[month],
    dailyPoaKwhM2: dailyPoa,
    monthlyPoaKwhM2: dailyPoa * DAYS_IN_MONTH[month],
    monthlyEnergyKwh:
      dailyPoa * DAYS_IN_MONTH[month] * capacityKwp * performanceRatio,
  }));

  return {
    result: {
      version: PRELIMINARY_DESIGN_VERSION,
      transpositionModel,
      performanceRatio,
      tiltDeg: options.tiltDeg,
      azimuthDeg: options.azimuthDeg,
      capacityKwp,
      moduleAreaM2: capacityKwp / (moduleEfficiencyPercent / 100),
      annualPoaKwhM2,
      annualEnergyKwh: capacityKwp * specificYieldKwhKwp,
      specificYieldKwhKwp,
      months,
      consumptionCoverage,
      warnings: [
        `${PRELIMINARY_DESIGN_VERSION}: estimativa preliminar com desempenho global de ${(performanceRatio * 100).toFixed(0)}%.`,
        "Execute o cálculo detalhado antes de qualquer proposta: o resultado detalhado vai diferir.",
        ...PRELIMINARY_DESIGN_LIMITATIONS,
      ],
    },
    errors: [],
  };
}
