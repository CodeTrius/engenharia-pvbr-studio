import type { SimulationResult } from "./simulation.ts";

/**
 * Catálogo de gráficos predefinidos.
 *
 * Cada entrada declara o que o gráfico É — título, eixos com unidade, tipo de
 * marca — e sabe transformar um resultado de simulação em séries prontas. O
 * desenho é da interface; aqui só existem números com rótulo e unidade.
 *
 * Manter as definições num catálogo, e não espalhadas pelas telas, tem uma
 * razão prática: o mesmo gráfico precisa aparecer igual na tela, no relatório
 * e numa exportação, com a mesma unidade e o mesmo eixo. Duplicar a definição
 * é como duas implementações divergem sem ninguém notar.
 */
export const CHART_LIBRARY_VERSION = "PVBR Chart Library 0.1";

export type ChartKind = "bars" | "grouped-bars" | "line" | "scatter" | "histogram" | "waterfall";

export type ChartAxis = {
  label: string;
  unit: string;
};

export type ChartSeries = {
  id: string;
  label: string;
  points: { x: number; y: number; label?: string }[];
};

export type ChartData = {
  id: string;
  title: string;
  kind: ChartKind;
  x: ChartAxis;
  y: ChartAxis;
  series: ChartSeries[];
  notes: string[];
};

export type ChartDefinition = {
  id: string;
  title: string;
  description: string;
  kind: ChartKind;
  x: ChartAxis;
  y: ChartAxis;
  /** Exige que a simulação tenha sido executada com traço horário. */
  requiresHourlyTrace: boolean;
  build: (result: SimulationResult) => ChartSeries[];
};

export type ChartBuildError = {
  code: "unknown-chart" | "missing-hourly-trace" | "insufficient-data";
  message: string;
};

const MONTH_LABELS = [
  "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
];

const monthlyPoints = (
  result: SimulationResult,
  pick: (month: SimulationResult["monthly"][number]) => number,
) =>
  result.monthly.map((month) => ({
    x: month.month,
    y: pick(month),
    label: MONTH_LABELS[month.month - 1],
  }));

function histogram(values: number[], binCount: number) {
  const finite = values.filter((value) => Number.isFinite(value) && value > 0);
  if (finite.length === 0) return [];
  const maximum = Math.max(...finite);
  const width = maximum / binCount;
  const bins = new Array(binCount).fill(0);
  for (const value of finite) {
    const index = Math.min(binCount - 1, Math.floor(value / width));
    bins[index] += 1;
  }
  return bins.map((count, index) => ({
    x: (index + 0.5) * width,
    y: count,
  }));
}

export const CHART_LIBRARY: readonly ChartDefinition[] = [
  {
    id: "monthly-energy",
    title: "Energia injetada por mês",
    description: "Produção mensal entregue no ponto de conexão.",
    kind: "bars",
    x: { label: "Mês", unit: "" },
    y: { label: "Energia", unit: "kWh" },
    requiresHourlyTrace: false,
    build: (result) => [
      {
        id: "energy",
        label: "Energia injetada",
        points: monthlyPoints(result, (month) => month.energyKwh),
      },
    ],
  },
  {
    id: "monthly-irradiation",
    title: "Irradiação mensal no plano horizontal e no plano dos módulos",
    description:
      "Compara o recurso disponível com o que chega efetivamente ao plano inclinado.",
    kind: "grouped-bars",
    x: { label: "Mês", unit: "" },
    y: { label: "Irradiação", unit: "kWh/m²" },
    requiresHourlyTrace: false,
    build: (result) => [
      {
        id: "ghi",
        label: "Horizontal (GHI)",
        points: monthlyPoints(result, (month) => month.ghiKwhM2),
      },
      {
        id: "poa",
        label: "Plano dos módulos",
        points: monthlyPoints(result, (month) => month.poaKwhM2),
      },
      {
        id: "effective",
        label: "Efetiva após perdas ópticas",
        points: monthlyPoints(result, (month) => month.effectivePoaKwhM2),
      },
    ],
  },
  {
    id: "normalized-productions",
    title: "Produções normalizadas",
    description:
      "Yr, Ya e Yf em horas por dia, na convenção da IEC 61724. A distância entre as barras é a perda de cada etapa.",
    kind: "grouped-bars",
    x: { label: "Mês", unit: "" },
    y: { label: "Produção normalizada", unit: "h/dia" },
    requiresHourlyTrace: false,
    build: (result) => {
      const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
      const capacityKwp =
        result.specificYieldKwhKwp > 0
          ? result.annualEnergyKwh / result.specificYieldKwhKwp
          : 0;
      const perDay = (value: number, month: number) =>
        value / daysInMonth[month - 1];
      return [
        {
          id: "yr",
          label: "Yr — recurso no plano",
          points: monthlyPoints(result, (month) =>
            // Irradiação no plano dividida por 1 kW/m²: horas de sol pleno.
            perDay(month.poaKwhM2, month.month),
          ),
        },
        {
          id: "ya",
          label: "Ya — saída do gerador",
          points: monthlyPoints(result, (month) =>
            capacityKwp > 0 ? perDay(month.dcKwh / capacityKwp, month.month) : 0,
          ),
        },
        {
          id: "yf",
          label: "Yf — energia final",
          points: monthlyPoints(result, (month) =>
            capacityKwp > 0
              ? perDay(month.energyKwh / capacityKwp, month.month)
              : 0,
          ),
        },
      ];
    },
  },
  {
    id: "performance-ratio-monthly",
    title: "Desempenho global mensal",
    description: "Relação entre a energia entregue e o recurso disponível.",
    kind: "line",
    x: { label: "Mês", unit: "" },
    y: { label: "Desempenho global", unit: "%" },
    requiresHourlyTrace: false,
    build: (result) => [
      {
        id: "pr",
        label: "Desempenho global",
        points: monthlyPoints(result, (month) => month.performanceRatioPercent),
      },
    ],
  },
  {
    id: "loss-diagram",
    title: "Diagrama de perdas",
    description:
      "Cada etapa da cadeia, do recurso ao ponto de conexão, com o que entra e o que sai.",
    kind: "waterfall",
    x: { label: "Etapa", unit: "" },
    y: { label: "Perda sobre a referência", unit: "%" },
    requiresHourlyTrace: false,
    build: (result) => [
      {
        id: "losses",
        label: "Perdas",
        points: result.losses.map((loss, index) => ({
          x: index,
          y: loss.kind === "gain" ? -loss.percentOfReference : loss.percentOfReference,
          label: loss.label,
        })),
      },
    ],
  },
  {
    id: "daily-input-output",
    title: "Diagrama diário de entrada e saída",
    description:
      "Cada ponto é um dia: irradiação incidente contra energia entregue. A dispersão revela dias com corte ou indisponibilidade.",
    kind: "scatter",
    x: { label: "Irradiação no plano", unit: "kWh/m²/dia" },
    y: { label: "Energia entregue", unit: "kWh/dia" },
    requiresHourlyTrace: true,
    build: (result) => {
      const byDay = new Map<number, { poa: number; energy: number }>();
      for (const record of result.hourlyTrace ?? []) {
        const entry = byDay.get(record.dayOfYear) ?? { poa: 0, energy: 0 };
        entry.poa += record.effectivePoaKwhM2;
        entry.energy += record.pvGenerationKwh;
        byDay.set(record.dayOfYear, entry);
      }
      return [
        {
          id: "days",
          label: "Dias do ano",
          points: [...byDay.entries()].map(([dayOfYear, entry]) => ({
            x: entry.poa,
            y: entry.energy,
            label: `Dia ${dayOfYear}`,
          })),
        },
      ];
    },
  },
  {
    id: "power-distribution",
    title: "Distribuição da potência injetada",
    description:
      "Quantas horas do ano o sistema opera em cada faixa de potência. O acúmulo no extremo direito indica clipping.",
    kind: "histogram",
    x: { label: "Potência injetada", unit: "kW" },
    y: { label: "Horas por ano", unit: "h" },
    requiresHourlyTrace: true,
    build: (result) => [
      {
        id: "hours",
        label: "Horas",
        points: histogram(
          (result.hourlyTrace ?? []).map((record) => record.pvGenerationKwh),
          40,
        ),
      },
    ],
  },
  {
    id: "cumulative-energy",
    title: "Energia acumulada no ano",
    description: "Curva acumulada dia a dia, útil para acompanhar metas.",
    kind: "line",
    x: { label: "Dia do ano", unit: "" },
    y: { label: "Energia acumulada", unit: "kWh" },
    requiresHourlyTrace: true,
    build: (result) => {
      const byDay = new Map<number, number>();
      for (const record of result.hourlyTrace ?? []) {
        byDay.set(
          record.dayOfYear,
          (byDay.get(record.dayOfYear) ?? 0) + record.pvGenerationKwh,
        );
      }
      let running = 0;
      const points = [...byDay.entries()]
        .sort((left, right) => left[0] - right[0])
        .map(([dayOfYear, energy]) => {
          running += energy;
          return { x: dayOfYear, y: running };
        });
      return [{ id: "cumulative", label: "Acumulado", points }];
    },
  },
  {
    id: "irradiance-vs-power",
    title: "Potência injetada contra irradiância incidente",
    description:
      "A nuvem deve ser quase linear; o achatamento no topo é o inversor limitando.",
    kind: "scatter",
    x: { label: "Irradiância efetiva", unit: "kWh/m² por hora" },
    y: { label: "Potência injetada", unit: "kW" },
    requiresHourlyTrace: true,
    build: (result) => [
      {
        id: "hours",
        label: "Horas do ano",
        points: (result.hourlyTrace ?? [])
          .filter((record) => record.effectivePoaKwhM2 > 0)
          .map((record) => ({
            x: record.effectivePoaKwhM2,
            y: record.pvGenerationKwh,
          })),
      },
    ],
  },
  {
    id: "monthly-grid-balance",
    title: "Balanço mensal com a rede",
    description:
      "Energia exportada e importada por mês; sob compensação, é o que define o saldo.",
    kind: "grouped-bars",
    x: { label: "Mês", unit: "" },
    y: { label: "Energia", unit: "kWh" },
    requiresHourlyTrace: false,
    build: (result) => [
      {
        id: "consumption",
        label: "Consumo",
        points: monthlyPoints(result, (month) => month.consumptionKwh),
      },
      {
        id: "import",
        label: "Importado da rede",
        points: monthlyPoints(result, (month) => month.gridImportKwh),
      },
      {
        id: "net",
        label: "Saldo líquido",
        points: monthlyPoints(result, (month) => month.netGridEnergyKwh),
      },
    ],
  },
];

export function listCharts(options?: { hourlyTraceAvailable?: boolean }) {
  return CHART_LIBRARY.filter(
    (definition) =>
      options?.hourlyTraceAvailable !== false || !definition.requiresHourlyTrace,
  );
}

export function buildChart(
  chartId: string,
  result: SimulationResult,
): { chart: ChartData | null; errors: ChartBuildError[] } {
  const definition = CHART_LIBRARY.find((entry) => entry.id === chartId);
  if (!definition) {
    return {
      chart: null,
      errors: [
        {
          code: "unknown-chart",
          message: `Não existe gráfico com identificador "${chartId}".`,
        },
      ],
    };
  }
  if (definition.requiresHourlyTrace && !result.hourlyTrace) {
    return {
      chart: null,
      errors: [
        {
          code: "missing-hourly-trace",
          message: `"${definition.title}" precisa do traço horário. Reexecute a simulação com \`includeHourlyTrace\`.`,
        },
      ],
    };
  }

  const series = definition.build(result);
  if (series.every((entry) => entry.points.length === 0)) {
    return {
      chart: null,
      errors: [
        {
          code: "insufficient-data",
          message: `"${definition.title}" não encontrou dados neste resultado.`,
        },
      ],
    };
  }

  return {
    chart: {
      id: definition.id,
      title: definition.title,
      kind: definition.kind,
      x: definition.x,
      y: definition.y,
      series,
      notes: [
        `${CHART_LIBRARY_VERSION} · ${definition.description}`,
        `Fonte: ${result.modelVersion}, fingerprint ${result.inputFingerprint}.`,
      ],
    },
    errors: [],
  };
}
