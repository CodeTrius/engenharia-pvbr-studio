import {
  parseNasaPowerClimate,
  type ClimateDataset,
  type NasaPowerPayload,
  type WeatherRecord,
} from "./simulation.ts";

/**
 * Ano meteorológico típico montado a partir de vários anos completos do mesmo
 * sítio. O método é o Finkelstein-Schafer ponderado, usado pelo ISO 15927-4 e
 * pelo TMY3 do Sandia: para cada mês do calendário, escolhe-se o ano cuja
 * distribuição diária mais se aproxima da distribuição de longo prazo.
 *
 * O resultado é uma composição de meses REAIS medidos, não uma série
 * sintética. Nenhum valor é inventado, interpolado ou suavizado — o que muda é
 * de qual ano cada mês veio, e isso fica registrado na proveniência.
 */
export const TMY_MODEL_VERSION =
  "PVBR TMY 0.1 · Finkelstein-Schafer ponderado (ISO 15927-4 / Sandia)";

export const TMY_MODEL_LIMITATIONS = [
  "A seleção usa agregados diários; o filtro de persistência do TMY3 do Sandia, que descarta candidatos com sequências extremas, não é aplicado.",
  "As emendas entre meses de anos diferentes não são suavizadas: a descontinuidade permanece visível em vez de ser mascarada por interpolação.",
  "Um TMY representa o comportamento típico do período amostrado; ele não substitui análise de variabilidade interanual nem produz P90.",
  "Quanto menor a quantidade de anos, menos significativa é a distribuição de longo prazo; abaixo de dez anos o resultado é indicativo.",
] as const;

export type TmyVariable = "ghi" | "dni" | "tempAir" | "windSpeed";

/**
 * Pesos por variável. O padrão concentra na irradiância, que é o que determina
 * a produção fotovoltaica; o ISO 15927-4 usa um conjunto voltado a conforto
 * térmico e não serve aqui sem ajuste.
 */
export const DEFAULT_TMY_WEIGHTS: Readonly<Record<TmyVariable, number>> =
  Object.freeze({
    ghi: 0.6,
    dni: 0.2,
    tempAir: 0.15,
    windSpeed: 0.05,
  });

export type TmyCandidateScore = {
  year: number;
  compositeScore: number;
  perVariable: Record<TmyVariable, number>;
};

export type TmyMonthSelection = {
  month: number;
  selectedYear: number;
  compositeScore: number;
  perVariable: Record<TmyVariable, number>;
  candidates: TmyCandidateScore[];
};

export type TmyProvenance = {
  modelVersion: typeof TMY_MODEL_VERSION;
  weights: Record<TmyVariable, number>;
  sourceLabel: string;
  /** Anos oferecidos como candidatos, em ordem crescente. */
  candidateYears: number[];
  /** Checksum de cada ano contribuinte, para rastrear a origem exata. */
  sourceChecksums: { year: number; checksum: string }[];
  /**
   * Anos pedidos que não puderam entrar, com o motivo. Descartar um ano muda a
   * distribuição de longo prazo, então isso nunca fica implícito.
   */
  excludedYears: { year: number; reason: string }[];
  months: TmyMonthSelection[];
};

export type TmyResult = {
  dataset: ClimateDataset;
  provenance: TmyProvenance;
};

export type TmyBuildError = {
  code:
    | "insufficient-years"
    | "site-mismatch"
    | "time-standard-mismatch"
    | "incomplete-year"
    | "duplicate-year"
    | "missing-year"
    | "invalid-weights";
  message: string;
};

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const HOURS_IN_TMY = 8760;

function dailyAggregates(records: WeatherRecord[], month: number) {
  const byDay = new Map<
    number,
    { ghi: number; dni: number; tempSum: number; windSum: number; count: number }
  >();
  for (const record of records) {
    if (record.month !== month) continue;
    // 29 de fevereiro não existe no ano típico de 8.760 horas.
    if (month === 2 && record.dayOfMonth > 28) continue;
    const entry = byDay.get(record.dayOfMonth) ?? {
      ghi: 0,
      dni: 0,
      tempSum: 0,
      windSum: 0,
      count: 0,
    };
    entry.ghi += Math.max(0, record.ghiWm2);
    entry.dni += Math.max(0, record.dniWm2 ?? 0);
    entry.tempSum += record.tempAirC;
    entry.windSum += Math.max(0, record.windSpeedMs);
    entry.count += 1;
    byDay.set(record.dayOfMonth, entry);
  }
  return [...byDay.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([, entry]) => ({
      ghi: entry.ghi,
      dni: entry.dni,
      tempAir: entry.count > 0 ? entry.tempSum / entry.count : 0,
      windSpeed: entry.count > 0 ? entry.windSum / entry.count : 0,
    }));
}

/**
 * Estatística de Finkelstein-Schafer: a distância média entre a distribuição
 * acumulada empírica do ano candidato e a de longo prazo, avaliada nos valores
 * diários do próprio candidato.
 */
function finkelsteinSchafer(
  candidateValues: number[],
  longTermValues: number[],
) {
  if (candidateValues.length === 0 || longTermValues.length === 0) return 0;
  const sortedLongTerm = [...longTermValues].sort((a, b) => a - b);
  const sortedCandidate = [...candidateValues].sort((a, b) => a - b);
  let total = 0;
  for (let index = 0; index < sortedCandidate.length; index += 1) {
    const value = sortedCandidate[index];
    // CDF empírica do candidato no próprio ponto, pela posição ordenada.
    const candidateCdf = (index + 1) / sortedCandidate.length;
    let below = 0;
    while (below < sortedLongTerm.length && sortedLongTerm[below] <= value) {
      below += 1;
    }
    const longTermCdf = below / sortedLongTerm.length;
    total += Math.abs(candidateCdf - longTermCdf);
  }
  return total / sortedCandidate.length;
}

function normalizedWeights(
  weights: Partial<Record<TmyVariable, number>> | undefined,
) {
  const merged = { ...DEFAULT_TMY_WEIGHTS, ...(weights ?? {}) };
  const variables = Object.keys(merged) as TmyVariable[];
  const sum = variables.reduce((total, key) => total + merged[key], 0);
  if (
    !Number.isFinite(sum) ||
    sum <= 0 ||
    variables.some((key) => !Number.isFinite(merged[key]) || merged[key] < 0)
  ) {
    return null;
  }
  return Object.fromEntries(
    variables.map((key) => [key, merged[key] / sum]),
  ) as Record<TmyVariable, number>;
}

function checksumOf(text: string) {
  // FNV-1a de 32 bits: determinístico e suficiente para rastrear composição.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `tmy-${hash.toString(16).padStart(8, "0")}`;
}

export function validateTmyInput(
  datasets: readonly ClimateDataset[],
): TmyBuildError[] {
  const errors: TmyBuildError[] = [];
  if (datasets.length < 2) {
    errors.push({
      code: "insufficient-years",
      message:
        "Um ano típico exige pelo menos dois anos completos; com um único ano não existe distribuição de longo prazo.",
    });
    return errors;
  }
  const [reference] = datasets;
  const years = new Set<number>();
  for (const dataset of datasets) {
    if (dataset.year === undefined) {
      errors.push({
        code: "missing-year",
        message: `A série "${dataset.label}" não declara o ano de origem e não pode compor um TMY.`,
      });
      continue;
    }
    if (years.has(dataset.year)) {
      errors.push({
        code: "duplicate-year",
        message: `O ano ${dataset.year} foi informado mais de uma vez.`,
      });
    }
    years.add(dataset.year);
    if (
      Math.abs(dataset.latitude - reference.latitude) > 1e-6 ||
      Math.abs(dataset.longitude - reference.longitude) > 1e-6
    ) {
      errors.push({
        code: "site-mismatch",
        message: `A série de ${dataset.year} pertence a outro ponto geográfico; um TMY não mistura sítios.`,
      });
    }
    if (
      (dataset.timeStandard ?? "civil") !== (reference.timeStandard ?? "civil")
    ) {
      errors.push({
        code: "time-standard-mismatch",
        message: `A série de ${dataset.year} usa outro padrão temporal (${dataset.timeStandard}); alinhe antes de compor.`,
      });
    }
    for (let month = 1; month <= 12; month += 1) {
      const days = new Set(
        dataset.records
          .filter(
            (record) =>
              record.month === month &&
              !(month === 2 && record.dayOfMonth > 28),
          )
          .map((record) => record.dayOfMonth),
      );
      if (days.size !== DAYS_IN_MONTH[month - 1]) {
        errors.push({
          code: "incomplete-year",
          message: `A série de ${dataset.year} tem ${days.size} dias no mês ${month}; são necessários ${DAYS_IN_MONTH[month - 1]} dias completos.`,
        });
        break;
      }
    }
  }
  return errors;
}

export function buildTypicalMeteorologicalYear(
  datasets: readonly ClimateDataset[],
  options?: {
    weights?: Partial<Record<TmyVariable, number>>;
    label?: string;
    excludedYears?: { year: number; reason: string }[];
  },
): { result: TmyResult | null; errors: TmyBuildError[] } {
  const errors = validateTmyInput(datasets);
  const weights = normalizedWeights(options?.weights);
  if (!weights) {
    errors.push({
      code: "invalid-weights",
      message: "Os pesos precisam ser finitos, não negativos e somar mais que zero.",
    });
  }
  if (errors.length > 0 || !weights) return { result: null, errors };

  const ordered = [...datasets].sort(
    (left, right) => (left.year ?? 0) - (right.year ?? 0),
  );
  const variables: TmyVariable[] = ["ghi", "dni", "tempAir", "windSpeed"];
  const months: TmyMonthSelection[] = [];
  const records: WeatherRecord[] = [];

  for (let month = 1; month <= 12; month += 1) {
    const perYear = ordered.map((dataset) => ({
      dataset,
      year: dataset.year!,
      daily: dailyAggregates(dataset.records, month),
    }));
    const longTerm = Object.fromEntries(
      variables.map((variable) => [
        variable,
        perYear.flatMap((entry) => entry.daily.map((day) => day[variable])),
      ]),
    ) as Record<TmyVariable, number[]>;

    const candidates: TmyCandidateScore[] = perYear.map((entry) => {
      const perVariable = Object.fromEntries(
        variables.map((variable) => [
          variable,
          finkelsteinSchafer(
            entry.daily.map((day) => day[variable]),
            longTerm[variable],
          ),
        ]),
      ) as Record<TmyVariable, number>;
      const compositeScore = variables.reduce(
        (total, variable) => total + weights[variable] * perVariable[variable],
        0,
      );
      return { year: entry.year, compositeScore, perVariable };
    });

    const ranked = [...candidates].sort((left, right) => {
      const delta = left.compositeScore - right.compositeScore;
      // Empate resolvido pelo ano mais antigo, para a escolha ser determinística.
      return delta !== 0 ? delta : left.year - right.year;
    });
    const winner = ranked[0];
    months.push({
      month,
      selectedYear: winner.year,
      compositeScore: winner.compositeScore,
      perVariable: winner.perVariable,
      candidates: ranked,
    });

    const selected = ordered.find((dataset) => dataset.year === winner.year)!;
    const monthRecords = selected.records
      .filter(
        (record) =>
          record.month === month && !(month === 2 && record.dayOfMonth > 28),
      )
      .sort((left, right) =>
        left.dayOfMonth !== right.dayOfMonth
          ? left.dayOfMonth - right.dayOfMonth
          : left.hour - right.hour,
      );
    records.push(...monthRecords);
  }

  // Renumera o dia do ano na sequência do ano típico; os demais campos são os
  // valores medidos originais, sem alteração.
  let dayOfYear = 0;
  let previousDay = -1;
  for (const record of records) {
    if (record.dayOfMonth !== previousDay) {
      dayOfYear += 1;
      previousDay = record.dayOfMonth;
    }
    record.dayOfYear = dayOfYear;
  }

  const annualGhiKwhM2 = records.reduce(
    (total, record) => total + Math.max(0, record.ghiWm2) / 1000,
    0,
  );
  const meanTemperatureC =
    records.reduce((total, record) => total + record.tempAirC, 0) /
    Math.max(1, records.length);
  const reference = ordered[0];
  const provenance: TmyProvenance = {
    modelVersion: TMY_MODEL_VERSION,
    weights,
    sourceLabel: reference.label,
    candidateYears: ordered.map((dataset) => dataset.year!),
    sourceChecksums: ordered.map((dataset) => ({
      year: dataset.year!,
      checksum: dataset.checksum,
    })),
    excludedYears: options?.excludedYears ?? [],
    months,
  };

  const dataset: ClimateDataset = {
    source: "tmy",
    label: `TMY ${provenance.candidateYears[0]}–${provenance.candidateYears[provenance.candidateYears.length - 1]} · ${reference.label}`,
    checksum: checksumOf(
      JSON.stringify({
        model: TMY_MODEL_VERSION,
        weights,
        months: months.map((entry) => [entry.month, entry.selectedYear]),
        sources: provenance.sourceChecksums,
      }),
    ),
    latitude: reference.latitude,
    longitude: reference.longitude,
    timeZone: reference.timeZone,
    records,
    annualGhiKwhM2,
    meanTemperatureC,
    timeStandard: reference.timeStandard,
    apiVersion: reference.apiVersion,
    tmyComposition: tmyCompositionSummary(provenance),
    warnings: [
      `Ano típico composto por meses de anos diferentes (${provenance.candidateYears.length} anos candidatos); não representa nenhum ano civil observado.`,
      ...(provenance.excludedYears.length > 0
        ? [
            `${provenance.excludedYears.length} ano(s) pedidos ficaram de fora da distribuição: ${provenance.excludedYears
              .map((entry) => `${entry.year} (${entry.reason})`)
              .join("; ")}.`,
          ]
        : []),
      ...TMY_MODEL_LIMITATIONS,
    ],
  };

  if (records.length !== HOURS_IN_TMY) {
    return {
      result: null,
      errors: [
        {
          code: "incomplete-year",
          message: `A composição resultou em ${records.length} horas em vez de ${HOURS_IN_TMY}.`,
        },
      ],
    };
  }

  return { result: { dataset, provenance }, errors: [] };
}

/**
 * Compõe um ano típico a partir de um único payload da NASA POWER cobrindo
 * vários anos. O parser horário já filtra por ano, então o mesmo corpo é lido
 * uma vez por ano sem transformação intermediária.
 *
 * Anos que o parser recusar — lacuna, dia incompleto, padrão temporal errado —
 * não interrompem a composição, mas saem registrados na proveniência e nos
 * avisos, porque cada ano ausente muda a distribuição de longo prazo.
 */
export function buildTmyFromNasaPowerPayload(
  payload: NasaPowerPayload,
  options: {
    city: string;
    state: string;
    latitude: number;
    longitude: number;
    startYear: number;
    endYear: number;
    retrievedAt?: string;
    weights?: Partial<Record<TmyVariable, number>>;
  },
): { result: TmyResult | null; errors: string[] } {
  if (
    !Number.isInteger(options.startYear) ||
    !Number.isInteger(options.endYear) ||
    options.endYear < options.startYear
  ) {
    return { result: null, errors: ["A faixa de anos informada é inválida."] };
  }
  const datasets: ClimateDataset[] = [];
  const excludedYears: { year: number; reason: string }[] = [];
  for (let year = options.startYear; year <= options.endYear; year += 1) {
    const parsed = parseNasaPowerClimate(payload, {
      city: options.city,
      state: options.state,
      latitude: options.latitude,
      longitude: options.longitude,
      year,
      retrievedAt: options.retrievedAt,
    });
    if (parsed.dataset) {
      datasets.push(parsed.dataset);
      continue;
    }
    excludedYears.push({
      year,
      reason: parsed.errors[0] ?? "a série do ano não pôde ser interpretada",
    });
  }
  if (datasets.length < 2) {
    return {
      result: null,
      errors: [
        `Apenas ${datasets.length} ano(s) utilizáveis na faixa ${options.startYear}–${options.endYear}; um ano típico exige pelo menos dois.`,
        ...excludedYears.map((entry) => `${entry.year}: ${entry.reason}`),
      ],
    };
  }
  const { result, errors } = buildTypicalMeteorologicalYear(datasets, {
    weights: options.weights,
    excludedYears,
  });
  return {
    result,
    errors: errors.map((error) => error.message),
  };
}

/** Resumo da composição para gravar no projeto e exibir no relatório. */
export function tmyCompositionSummary(provenance: TmyProvenance) {
  return {
    modelVersion: provenance.modelVersion,
    candidateYears: [...provenance.candidateYears],
    excludedYears: provenance.excludedYears.map((entry) => ({ ...entry })),
    monthlySourceYears: provenance.months
      .slice()
      .sort((left, right) => left.month - right.month)
      .map((month) => month.selectedYear),
  };
}
