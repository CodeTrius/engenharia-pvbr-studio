/**
 * Tarifas homologadas da ANEEL, recortadas para o que o SCEE consome.
 *
 * O instantâneo vem do gerador em `catalog/build-aneel-tariffs.mjs`, que filtra
 * a base pública de 88 MB para as tarifas **de aplicação** vigentes na data em
 * que foi tirado.
 *
 * Duas decisões governam este arquivo.
 *
 * TUSD e TE ficam SEPARADAS. Somá-las na origem destruiria a informação de que
 * o Fio B incide sobre a parcela TUSD da energia compensada — que é o cálculo
 * central da Lei 14.300.
 *
 * A VIGÊNCIA acompanha cada resultado, e o vencimento é declarado em vez de
 * ignorado. Uma tarifa homologada expira; usada em silêncio depois disso, ela
 * produz um faturamento errado com aparência de cálculo certo.
 */

export const ANEEL_TARIFF_CATALOG_VERSION = "PVBR ANEEL Tariffs 1";

export type AneelDistributor = { sigla: string; cnpj: string };

export type AneelValidity = {
  /** Resolução homologatória que fixou estes valores. */
  resolution: string;
  start: string;
  end: string;
};

/** Um posto tarifário: ponta, fora ponta, intermediário ou único. */
export type AneelTariffPost = {
  post: string;
  /** R$/MWh quando `unit` é MWh; R$/kW quando é kW. */
  unit: "MWh" | "kW";
  tusdRsPerUnit: number;
  teRsPerUnit: number;
};

export type AneelTariffQuery = {
  distributorSigla: string;
  subgroup: string;
  modality: string;
  subclass?: string;
  /** `SCEE` traz a tarifa da energia compensada; ausente traz a de consumo. */
  detail?: string;
};

export type AneelTariffResult = {
  distributor: AneelDistributor;
  validity: AneelValidity;
  /** Verdadeiro quando a vigência já passou da data de hoje. */
  expired: boolean;
  subgroup: string;
  modality: string;
  energy: AneelTariffPost[];
  demand: AneelTariffPost[];
};

type AneelTariffFile = {
  generator: string;
  datasetGeneratedAt: string;
  referenceDate: string;
  notes: string[];
  columns: string[];
  distributors: AneelDistributor[];
  validities: AneelValidity[];
  rows: (number | string)[][];
};

export type AneelTariffMetadata = {
  generator: string;
  datasetGeneratedAt: string;
  referenceDate: string;
  notes: string[];
  tariffCount: number;
  distributorCount: number;
};

let cached: AneelTariffFile | null = null;

async function loadFile(): Promise<AneelTariffFile> {
  if (cached) return cached;
  // Módulo comum, e não `.json` com `with: { type: "json" }`. O atributo é
  // obrigatório no Node e quebra no Vite, que reescreve o especificador e
  // serve JavaScript; em produção o mesmo import aponta para um `.json` que
  // nunca é emitido e o navegador leva 404. Um módulo carrega igual nos três
  // ambientes e continua em chunk separado, porque o import é dinâmico.
  cached = ((await import("./aneel-tariffs.data.ts")) as {
    default: AneelTariffFile;
  }).default;
  return cached;
}

export async function aneelTariffMetadata(): Promise<AneelTariffMetadata> {
  const file = await loadFile();
  return {
    generator: file.generator,
    datasetGeneratedAt: file.datasetGeneratedAt,
    referenceDate: file.referenceDate,
    notes: file.notes,
    tariffCount: file.rows.length,
    distributorCount: file.distributors.length,
  };
}

/** Siglas em ordem alfabética, para o seletor. */
export async function listAneelDistributors(): Promise<AneelDistributor[]> {
  const file = await loadFile();
  return [...file.distributors].sort((left, right) =>
    left.sigla.localeCompare(right.sigla, "pt-BR"),
  );
}

/** Subgrupos e modalidades que a distribuidora realmente publica. */
export async function listAneelOptions(distributorSigla: string): Promise<{
  subgroups: string[];
  modalities: string[];
}> {
  const file = await loadFile();
  const column = Object.fromEntries(
    file.columns.map((name, position) => [name, position]),
  );
  const index = file.distributors.findIndex(
    (entry) => entry.sigla === distributorSigla,
  );
  const subgroups = new Set<string>();
  const modalities = new Set<string>();
  for (const row of file.rows) {
    if (row[column.distributorIndex] !== index) continue;
    subgroups.add(String(row[column.subgroup]));
    modalities.add(String(row[column.modality]));
  }
  const sorted = (values: Set<string>) =>
    [...values].sort((left, right) => left.localeCompare(right, "pt-BR"));
  return { subgroups: sorted(subgroups), modalities: sorted(modalities) };
}

export async function findAneelTariff(
  query: AneelTariffQuery,
  today = new Date().toISOString().slice(0, 10),
): Promise<AneelTariffResult | null> {
  const file = await loadFile();
  const column = Object.fromEntries(
    file.columns.map((name, position) => [name, position]),
  );
  const distributorIndex = file.distributors.findIndex(
    (entry) => entry.sigla === query.distributorSigla,
  );
  if (distributorIndex < 0) return null;

  // Sem detalhe pedido, vale a tarifa de consumo — `Não se aplica`. Aceitar
  // qualquer detalhe aqui misturaria a tarifa da energia compensada com a do
  // consumo, que são justamente as duas pontas do cálculo do SCEE.
  const wantedDetail = query.detail ?? "Não se aplica";

  const energy: AneelTariffPost[] = [];
  const demand: AneelTariffPost[] = [];
  let validityIndex: number | null = null;

  for (const row of file.rows) {
    if (row[column.distributorIndex] !== distributorIndex) continue;
    if (row[column.subgroup] !== query.subgroup) continue;
    if (row[column.modality] !== query.modality) continue;
    if (row[column.detail] !== wantedDetail) continue;
    if (query.subclass && row[column.subclass] !== query.subclass) continue;

    validityIndex ??= Number(row[column.validityIndex]);
    const entry: AneelTariffPost = {
      post: String(row[column.post]),
      unit: String(row[column.unit]) === "kW" ? "kW" : "MWh",
      tusdRsPerUnit: Number(row[column.tusd]),
      teRsPerUnit: Number(row[column.te]),
    };
    (entry.unit === "kW" ? demand : energy).push(entry);
  }

  if (validityIndex === null) return null;
  const validity = file.validities[validityIndex];

  return {
    distributor: file.distributors[distributorIndex],
    validity,
    expired: validity.end < today,
    subgroup: query.subgroup,
    modality: query.modality,
    energy,
    demand,
  };
}

const postOf = (posts: AneelTariffPost[], ...names: string[]) =>
  posts.find((entry) => names.includes(entry.post)) ?? null;

/**
 * Converte o resultado para os campos que a unidade consumidora do SCEE espera.
 *
 * A ANEEL publica energia em R$/MWh e demanda em R$/kW; o motor trabalha em
 * R$/kWh e R$/kW. Só a energia é dividida por mil.
 */
export function aneelTariffToSceeFields(result: AneelTariffResult) {
  const perKwh = (value: number) => value / 1000;
  const single = postOf(result.energy, "Não se aplica");
  const peak = postOf(result.energy, "Ponta");
  const offPeak = postOf(result.energy, "Fora ponta");
  const peakDemand = postOf(result.demand, "Ponta");
  const offPeakDemand = postOf(result.demand, "Fora ponta", "Não se aplica");

  return {
    /** Grupo B: tarifa cheia de energia. */
    energyTariffRskWh: single
      ? perKwh(single.tusdRsPerUnit + single.teRsPerUnit)
      : null,
    /** Parcela TUSD da energia, que é a base do Fio B. */
    tusdEnergyRskWh: single ? perKwh(single.tusdRsPerUnit) : null,
    /** Grupo A. */
    teEnergyPeakRskWh: peak ? perKwh(peak.teRsPerUnit) : null,
    teEnergyOffPeakRskWh: offPeak ? perKwh(offPeak.teRsPerUnit) : null,
    energyTariffPeakRskWh: peak
      ? perKwh(peak.tusdRsPerUnit + peak.teRsPerUnit)
      : null,
    energyTariffOffPeakRskWh: offPeak
      ? perKwh(offPeak.tusdRsPerUnit + offPeak.teRsPerUnit)
      : null,
    demandTariffPeakRskW: peakDemand?.tusdRsPerUnit ?? null,
    demandTariffOffPeakRskW: offPeakDemand?.tusdRsPerUnit ?? null,
  };
}
