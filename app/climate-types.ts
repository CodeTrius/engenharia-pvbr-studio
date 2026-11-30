export type ProjectLocation = {
  address: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  altitudeM: number | null;
  source: "preset" | "geocoder" | "manual" | "device";
};

export type ClimateVariable =
  | "ghi"
  | "dni"
  | "dhi"
  | "airTemperature"
  | "windSpeed";

export type ClimateVariableOrigin =
  | "provider"
  | "station-observation"
  | "derived-by-engine"
  | "bias-corrected"
  | "not-provided";

/**
 * Origem da série climática. `tmy` não é um ano observado: é uma composição de
 * meses medidos de anos diferentes, e carrega proveniência própria.
 */
export const CLIMATE_SOURCE_KINDS = [
  "demo",
  "csv",
  "nasa-power",
  "pvgis",
  "nsrdb",
  "era5",
  "inmet",
  "sonda",
  "tmy",
  /** Série horária formada por consenso explícito de fontes independentes. */
  "multi-source-consensus",
  /** Série de referência reconciliada com observações de estação. */
  "bias-corrected",
  /** Série gerada a partir de médias mensais: não há hora medida aqui. */
  "synthetic-monthly",
] as const;

export type ClimateSourceKind = (typeof CLIMATE_SOURCE_KINDS)[number];

export function isClimateSourceKind(value: unknown): value is ClimateSourceKind {
  return CLIMATE_SOURCE_KINDS.includes(value as ClimateSourceKind);
}

/**
 * Resumo da composição de um ano típico, suficiente para o relatório sem
 * carregar o ranking completo de candidatos.
 */
export type TmyCompositionSummary = {
  modelVersion: string;
  candidateYears: number[];
  excludedYears: { year: number; reason: string }[];
  /** Ano escolhido para cada mês, de janeiro a dezembro. */
  monthlySourceYears: number[];
};

export type BankableClimateEvidenceLevel =
  | "rejected"
  | "screening"
  | "quality-controlled"
  | "bankable-candidate";

export type BankableClimateComponentQuality = {
  availableSamples: number;
  missingSamples: number;
  physicallyImpossibleCount: number;
  extremelyRareCount: number;
};

export type BankableClimateStationAdjustmentSummary = {
  modelVersion: string;
  stationChecksum: string;
  referenceChecksum: string;
  sampleCount: number;
  annualGhiBiasBeforePercent: number;
  annualGhiBiasAfterPercent: number;
  meanAbsoluteMonthlyGhiAdjustmentPercent: number;
  monthlyGhiFactors: number[];
  monthlyTemperatureOffsetsC: number[];
  monthlyWindFactors: number[];
  pairedSamplesByMonth: number[];
};

export type BankableClimateQualitySummary = {
  standardVersion: string;
  evidenceLevel: BankableClimateEvidenceLevel;
  recordCount: number;
  expectedRecordCount: number;
  intervalMinutes: 5 | 10 | 15 | 30 | 60;
  completeYear: boolean;
  uniqueTimestampCount: number;
  components: {
    ghi: BankableClimateComponentQuality;
    dni: BankableClimateComponentQuality;
    dhi: BankableClimateComponentQuality;
  };
  closureFailureCount: number;
  diffuseRatioFailureCount: number;
  flaggedRecordCount: number;
  flaggedPercent: number;
  filledRecordCount: number;
  filledPercent: number;
  stationAdjustment?: BankableClimateStationAdjustmentSummary;
  blockers: string[];
  warnings: string[];
};
export type MultiSourceClimateProviderId = "pvgis" | "nsrdb" | "era5";

export type MultiSourceClimateProviderSummary = {
  provider: MultiSourceClimateProviderId;
  checksum: string;
  normalizedWeight: number;
  latitude: number;
  longitude: number;
};

/** Evidência mínima preservada dentro de uma série de consenso. */
export type MultiSourceClimateConsensusSummary = {
  modelVersion: string;
  fingerprint: string;
  providers: MultiSourceClimateProviderSummary[];
  sourceSpreadPercent: number;
  monthlySourceSpreadPercent: number[];
  recommendedClimateSourceUncertaintyPercent: number;
  screeningPassed: boolean;
  certificationEligible: false;
};

export type ProjectClimate = {
  source: ClimateSourceKind;
  label: string;
  year?: number;
  checksum?: string;
  recordCount?: number;
  intervalMinutes?: 5 | 10 | 15 | 30 | 60;
  annualGhiKwhM2?: number;
  meanTemperatureC?: number;
  meanWindSpeedMs?: number;
  timeStandard?: "civil" | "LST" | "UTC";
  apiVersion?: string;
  retrievedAt?: string;
  providerId?: string;
  /** Provedor usado como série de referência antes da reconciliação. */
  referenceProviderId?: string;
  /** Distância entre a estação informada e o ponto do projeto. */
  stationDistanceKm?: number;
  stationId?: string;
  stationName?: string;
  originalFileName?: string;
  variableProvenance?: Partial<
    Record<ClimateVariable, ClimateVariableOrigin>
  >;
  /** A série anual normalizada está guardada no R2 da conta. */
  cloudDatasetStored?: boolean;
  /** Presente somente quando `source` é `tmy`. */
  tmyComposition?: TmyCompositionSummary;
  /** Resultado agregado do controle radiométrico e de proveniência. */
  quality?: BankableClimateQualitySummary;
};
