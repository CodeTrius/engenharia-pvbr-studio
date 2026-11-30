import {
  PARITY_STAGE_METADATA,
  compareHourlyReference,
  type HourlyParityResult,
  type HourlyReferenceDataset,
  type ParityEnergyBasis,
  type ParityStage,
  type HourlyTimestampConvention,
} from "./parity.ts";
import type { HourlySimulationTraceRecord } from "./simulation.ts";

export const PUBLIC_PARITY_CASE_SCHEMA_VERSION = 1 as const;
export const PUBLIC_PARITY_SUITE_VERSION = "PVBR Public Parity 1.0";
export const PUBLIC_PVSYST_ACCEPTANCE_PROFILE_ID =
  "pvsyst-hourly-stage-gates-v1" as const;

const ALL_PARITY_STAGES = Object.keys(PARITY_STAGE_METADATA) as ParityStage[];

export type PublicParityStageGate = {
  maxAnnualBiasPercent: number;
  maxValidationBiasPercent: number;
  maxValidationNrmsePercent: number;
  minValidationR2: number;
};

/**
 * Gates fixos para impedir que um manifesto relaxe a tolerância até conseguir
 * aprovação. GHI parte do mesmo arquivo climático e, portanto, deve ser quase
 * idêntico. Os demais limites seguem a ordem de grandeza documentada pelo
 * PVsyst para MBE anual (1–2%) e dispersão horária (RMSE próximo de 8%).
 */
export const PUBLIC_PVSYST_STAGE_GATES: Readonly<
  Record<ParityStage, PublicParityStageGate>
> = Object.freeze({
  ghi: Object.freeze({
    maxAnnualBiasPercent: 0.1,
    maxValidationBiasPercent: 0.2,
    maxValidationNrmsePercent: 0.5,
    minValidationR2: 0.999,
  }),
  poa: Object.freeze({
    maxAnnualBiasPercent: 1,
    maxValidationBiasPercent: 1.5,
    maxValidationNrmsePercent: 5,
    minValidationR2: 0.995,
  }),
  "effective-poa": Object.freeze({
    maxAnnualBiasPercent: 1.5,
    maxValidationBiasPercent: 2,
    maxValidationNrmsePercent: 6,
    minValidationR2: 0.99,
  }),
  "dc-array": Object.freeze({
    maxAnnualBiasPercent: 2,
    maxValidationBiasPercent: 2.5,
    maxValidationNrmsePercent: 8,
    minValidationR2: 0.98,
  }),
  "ac-inverter": Object.freeze({
    maxAnnualBiasPercent: 2,
    maxValidationBiasPercent: 2.5,
    maxValidationNrmsePercent: 8,
    minValidationR2: 0.98,
  }),
  grid: Object.freeze({
    maxAnnualBiasPercent: 2,
    maxValidationBiasPercent: 2.5,
    maxValidationNrmsePercent: 8,
    minValidationR2: 0.98,
  }),
});

export type PublicParityReview =
  | {
      status: "candidate";
      reviewer: null;
      organization: null;
      evidenceUrl: null;
      reviewedAt: null;
    }
  | {
      status: "independently-reviewed";
      reviewer: string;
      organization: string;
      evidenceUrl: string;
      reviewedAt: string;
    };

export type PublicParityCaseManifest = {
  schemaVersion: typeof PUBLIC_PARITY_CASE_SCHEMA_VERSION;
  suiteVersion: typeof PUBLIC_PARITY_SUITE_VERSION;
  caseId: string;
  revision: number;
  title: string;
  description: string;
  scope: "stage-specific" | "end-to-end";
  acceptanceProfileId: typeof PUBLIC_PVSYST_ACCEPTANCE_PROFILE_ID;
  requiredStages: ParityStage[];
  reference: {
    software: "PVsyst";
    softwareVersion: string;
    sourceFile: string;
    checksum: string;
    timestampConvention: HourlyTimestampConvention;
    basis: ParityEnergyBasis;
    exportedAt: string;
    redistribution: "public" | "restricted";
    sourceUrl: string | null;
  };
  expected: {
    simulationInputFingerprint: string;
    climateChecksum: string;
    simulationModelVersion: string;
  };
  review: PublicParityReview;
  notes: string[];
};

export type PublicParityManifestParseResult = {
  manifest: PublicParityCaseManifest | null;
  errors: string[];
};

export type PublicParityStageResult = {
  stage: ParityStage;
  label: string;
  status: "passed" | "failed" | "blocked";
  gate: PublicParityStageGate;
  annualBiasPercent: number | null;
  validationBiasPercent: number | null;
  validationNrmsePercent: number | null;
  validationR2: number | null;
  failures: string[];
};

export type PublicParityCaseResult = {
  suiteVersion: typeof PUBLIC_PARITY_SUITE_VERSION;
  caseSchemaVersion: typeof PUBLIC_PARITY_CASE_SCHEMA_VERSION;
  caseId: string;
  revision: number;
  title: string;
  scope: PublicParityCaseManifest["scope"];
  verdict: "passed" | "failed" | "blocked";
  claimEligible: boolean;
  reviewStatus: PublicParityReview["status"];
  acceptanceProfileId: typeof PUBLIC_PVSYST_ACCEPTANCE_PROFILE_ID;
  referenceSoftwareVersion: string;
  referenceChecksum: string;
  simulationInputFingerprint: string;
  climateChecksum: string;
  simulationModelVersion: string;
  coveragePercent: number;
  alignedHourCount: number;
  stages: PublicParityStageResult[];
  blockers: string[];
  warnings: string[];
  evidenceFingerprint: string;
  executedAt: string;
};

export type PublicParitySuiteResult = {
  suiteVersion: typeof PUBLIC_PARITY_SUITE_VERSION;
  executedAt: string;
  caseCount: number;
  passedCount: number;
  failedCount: number;
  blockedCount: number;
  claimEligibleCount: number;
  claimLevel: "none" | "case-specific-only";
  results: PublicParityCaseResult[];
  warnings: string[];
};

const finite = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isIsoDate = (value: unknown) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  Number.isFinite(Date.parse(value));

const isHttpUrl = (value: unknown) => {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableValue(value[key])]),
  );
}

function checksum(value: unknown) {
  const text = JSON.stringify(stableValue(value));
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function uniqueStages(value: unknown): ParityStage[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((stage): stage is ParityStage =>
    typeof stage === "string" && ALL_PARITY_STAGES.includes(stage as ParityStage),
  ))];
}

export function validatePublicParityManifest(
  manifest: PublicParityCaseManifest,
): string[] {
  const errors: string[] = [];
  if (!isObject(manifest)) {
    return ["O manifesto precisa ser um objeto JSON."];
  }
  if (manifest.schemaVersion !== PUBLIC_PARITY_CASE_SCHEMA_VERSION) {
    errors.push("Versão do contrato do caso público não suportada.");
  }
  if (manifest.suiteVersion !== PUBLIC_PARITY_SUITE_VERSION) {
    errors.push("Versão da suíte pública não suportada.");
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.caseId)) {
    errors.push("O identificador do caso deve usar apenas minúsculas, números e hífens.");
  }
  if (!Number.isInteger(manifest.revision) || manifest.revision < 1) {
    errors.push("A revisão do caso deve ser um inteiro positivo.");
  }
  if (
    typeof manifest.title !== "string" ||
    typeof manifest.description !== "string" ||
    !manifest.title.trim() ||
    !manifest.description.trim()
  ) {
    errors.push("Título e descrição do caso são obrigatórios.");
  }
  if (manifest.scope !== "stage-specific" && manifest.scope !== "end-to-end") {
    errors.push("O escopo do caso deve ser stage-specific ou end-to-end.");
  }
  if (manifest.acceptanceProfileId !== PUBLIC_PVSYST_ACCEPTANCE_PROFILE_ID) {
    errors.push("O perfil de aceitação não é reconhecido; tolerâncias livres não são aceitas.");
  }
  const stages = uniqueStages(manifest.requiredStages);
  if (!stages.length || stages.length !== manifest.requiredStages.length) {
    errors.push("Os estágios obrigatórios devem ser conhecidos, únicos e não vazios.");
  }
  if (
    manifest.scope === "end-to-end" &&
    ALL_PARITY_STAGES.some((stage) => !stages.includes(stage))
  ) {
    errors.push("Um caso end-to-end deve exigir os seis estágios da cadeia energética.");
  }
  if (!isObject(manifest.reference)) {
    errors.push("Os metadados da referência PVsyst são obrigatórios.");
    return errors;
  }
  if (manifest.reference.software !== "PVsyst") {
    errors.push("A suíte de paridade pública aceita somente exportações declaradas do PVsyst.");
  }
  if (
    typeof manifest.reference.softwareVersion !== "string" ||
    !manifest.reference.softwareVersion.trim()
  ) {
    errors.push("Informe a versão exata do PVsyst que gerou a referência.");
  }
  if (
    typeof manifest.reference.sourceFile !== "string" ||
    !manifest.reference.sourceFile.trim() ||
    typeof manifest.reference.checksum !== "string" ||
    !/^fnv1a-[0-9a-f]{8}$/.test(manifest.reference.checksum)
  ) {
    errors.push("Arquivo de referência e checksum FNV-1a válido são obrigatórios.");
  }
  if (!["interval-start", "interval-center", "interval-end"].includes(manifest.reference.timestampConvention)) {
    errors.push("A convenção temporal da referência é inválida.");
  }
  if (!["net-grid", "pv-generation", "export"].includes(manifest.reference.basis)) {
    errors.push("A grandeza de energia da referência é inválida.");
  }
  if (!["public", "restricted"].includes(manifest.reference.redistribution)) {
    errors.push("A condição de redistribuição da referência é inválida.");
  }
  if (!isIsoDate(manifest.reference.exportedAt)) {
    errors.push("A data de exportação da referência é inválida.");
  }
  if (
    manifest.reference.sourceUrl !== null &&
    !isHttpUrl(manifest.reference.sourceUrl)
  ) {
    errors.push("A URL pública da referência deve usar HTTP ou HTTPS.");
  }
  if (
    !isObject(manifest.expected) ||
    typeof manifest.expected.simulationInputFingerprint !== "string" ||
    typeof manifest.expected.climateChecksum !== "string" ||
    typeof manifest.expected.simulationModelVersion !== "string" ||
    !manifest.expected.simulationInputFingerprint.trim() ||
    !manifest.expected.climateChecksum.trim() ||
    !manifest.expected.simulationModelVersion.trim()
  ) {
    errors.push("Fingerprint da entrada, checksum climático e versão do motor são obrigatórios.");
  }
  if (!isObject(manifest.review) || !["candidate", "independently-reviewed"].includes(manifest.review.status as string)) {
    errors.push("O estado de revisão do caso é inválido.");
  } else if (manifest.review.status === "independently-reviewed") {
    if (
      !manifest.review.reviewer.trim() ||
      !manifest.review.organization.trim() ||
      !isHttpUrl(manifest.review.evidenceUrl) ||
      !isIsoDate(manifest.review.reviewedAt)
    ) {
      errors.push("Revisão independente exige responsável, organização, evidência pública e data.");
    }
    if (manifest.reference.redistribution !== "public") {
      errors.push("Um caso revisado só é elegível quando a referência pode ser redistribuída publicamente.");
    }
  }
  if (
    !Array.isArray(manifest.notes) ||
    manifest.notes.some((note) => typeof note !== "string")
  ) {
    errors.push("As notas do caso devem ser uma lista de textos.");
  }
  return errors;
}

export function parsePublicParityManifestJson(
  text: string,
): PublicParityManifestParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { manifest: null, errors: ["O manifesto não é um JSON válido."] };
  }
  if (!isObject(raw)) {
    return { manifest: null, errors: ["O manifesto precisa ser um objeto JSON."] };
  }
  const manifest = raw as unknown as PublicParityCaseManifest;
  try {
    const errors = validatePublicParityManifest(manifest);
    return errors.length ? { manifest: null, errors } : { manifest, errors: [] };
  } catch {
    return { manifest: null, errors: ["O manifesto não segue o contrato da suíte pública."] };
  }
}

export function buildPublicParityCandidateManifest(options: {
  caseId: string;
  title: string;
  description: string;
  softwareVersion: string;
  reference: HourlyReferenceDataset;
  simulationInputFingerprint: string;
  climateChecksum: string;
  simulationModelVersion: string;
  scope?: PublicParityCaseManifest["scope"];
  requiredStages?: ParityStage[];
  exportedAt?: string;
}): PublicParityCaseManifest {
  const requiredStages = options.requiredStages ?? [...options.reference.availableStages];
  const coversEnergyChain = ALL_PARITY_STAGES.every((stage) =>
    requiredStages.includes(stage),
  );
  return {
    schemaVersion: PUBLIC_PARITY_CASE_SCHEMA_VERSION,
    suiteVersion: PUBLIC_PARITY_SUITE_VERSION,
    caseId: options.caseId,
    revision: 1,
    title: options.title,
    description: options.description,
    scope: options.scope ?? (coversEnergyChain ? "end-to-end" : "stage-specific"),
    acceptanceProfileId: PUBLIC_PVSYST_ACCEPTANCE_PROFILE_ID,
    requiredStages,
    reference: {
      software: "PVsyst",
      softwareVersion: options.softwareVersion,
      sourceFile: options.reference.label,
      checksum: options.reference.checksum,
      timestampConvention: options.reference.timestampConvention,
      basis: options.reference.basis,
      exportedAt: options.exportedAt ?? options.reference.importedAt,
      redistribution: "restricted",
      sourceUrl: null,
    },
    expected: {
      simulationInputFingerprint: options.simulationInputFingerprint,
      climateChecksum: options.climateChecksum,
      simulationModelVersion: options.simulationModelVersion,
    },
    review: {
      status: "candidate",
      reviewer: null,
      organization: null,
      evidenceUrl: null,
      reviewedAt: null,
    },
    notes: [
      "Manifesto candidato: revise metadados, licença e evidência antes de publicação.",
      "Um resultado aprovado neste estado não autoriza alegação pública de equivalência.",
    ],
  };
}

function annualBiasPercent(
  result: HourlyParityResult["stages"][number],
) {
  const denominator = Math.abs(result.metric.referenceTotal);
  return denominator > 1e-12
    ? Math.abs(
        ((result.metric.simulatedTotal - result.metric.referenceTotal) /
          denominator) *
          100,
      )
    : Math.abs(result.metric.meanBiasPercent);
}

export function evaluatePublicParityCase(options: {
  manifest: PublicParityCaseManifest;
  reference: HourlyReferenceDataset;
  trace: HourlySimulationTraceRecord[];
  simulationInputFingerprint: string;
  climateChecksum: string;
  simulationModelVersion: string;
  executedAt?: string;
}): PublicParityCaseResult {
  const blockers = validatePublicParityManifest(options.manifest);
  const manifest = options.manifest;
  if (options.reference.source !== "pvsyst") {
    blockers.push("A referência carregada não foi classificada como exportação PVsyst.");
  }
  if (options.reference.checksum !== manifest.reference.checksum) {
    blockers.push("O checksum do CSV não corresponde ao manifesto público.");
  }
  if (options.reference.timestampConvention !== manifest.reference.timestampConvention) {
    blockers.push("A convenção temporal do CSV difere do manifesto.");
  }
  if (options.reference.basis !== manifest.reference.basis) {
    blockers.push("A grandeza de energia do CSV difere do manifesto.");
  }
  if (options.simulationInputFingerprint !== manifest.expected.simulationInputFingerprint) {
    blockers.push("O fingerprint da simulação não corresponde ao caso congelado.");
  }
  if (options.climateChecksum !== manifest.expected.climateChecksum) {
    blockers.push("O checksum climático não corresponde ao caso congelado.");
  }
  if (options.simulationModelVersion !== manifest.expected.simulationModelVersion) {
    blockers.push("A versão do motor PVBR não corresponde ao caso congelado.");
  }
  if (options.reference.coveragePercent < 99) {
    blockers.push("A referência pública precisa cobrir pelo menos 99% do ano canônico.");
  }
  for (const stage of manifest.requiredStages) {
    if (!options.reference.availableStages.includes(stage)) {
      blockers.push(`A referência não contém o estágio obrigatório ${PARITY_STAGE_METADATA[stage].label}.`);
    }
  }

  let comparison: HourlyParityResult | null = null;
  if (!blockers.length) {
    comparison = compareHourlyReference(
      options.trace,
      options.simulationInputFingerprint,
      options.reference,
    );
  }

  const stages = manifest.requiredStages.map((stage): PublicParityStageResult => {
    const gate = PUBLIC_PVSYST_STAGE_GATES[stage];
    const compared = comparison?.stages.find((item) => item.stage === stage);
    const validation = compared?.validationPartition;
    if (!compared || !validation) {
      return {
        stage,
        label: PARITY_STAGE_METADATA[stage].label,
        status: "blocked",
        gate,
        annualBiasPercent: null,
        validationBiasPercent: null,
        validationNrmsePercent: null,
        validationR2: null,
        failures: ["O estágio não possui partição de validação horária suficiente."],
      };
    }
    const annualBias = annualBiasPercent(compared);
    const validationBias = Math.abs(validation.meanBiasPercent);
    const validationNrmse = Math.abs(validation.normalizedRmsePercent);
    const validationR2 = validation.coefficientOfDetermination;
    const failures = [
      ...(annualBias > gate.maxAnnualBiasPercent
        ? [`Bias anual ${annualBias.toFixed(3)}% > ${gate.maxAnnualBiasPercent.toFixed(3)}%.`]
        : []),
      ...(validationBias > gate.maxValidationBiasPercent
        ? [`Bias de validação ${validationBias.toFixed(3)}% > ${gate.maxValidationBiasPercent.toFixed(3)}%.`]
        : []),
      ...(validationNrmse > gate.maxValidationNrmsePercent
        ? [`nRMSE de validação ${validationNrmse.toFixed(3)}% > ${gate.maxValidationNrmsePercent.toFixed(3)}%.`]
        : []),
      ...(validationR2 === null || validationR2 < gate.minValidationR2
        ? [`R² de validação ${validationR2 === null ? "indisponível" : validationR2.toFixed(5)} < ${gate.minValidationR2.toFixed(5)}.`]
        : []),
    ];
    return {
      stage,
      label: compared.label,
      status: failures.length ? "failed" : "passed",
      gate,
      annualBiasPercent: annualBias,
      validationBiasPercent: validationBias,
      validationNrmsePercent: validationNrmse,
      validationR2,
      failures,
    };
  });

  const verdict = blockers.length || stages.some((stage) => stage.status === "blocked")
    ? "blocked"
    : stages.some((stage) => stage.status === "failed")
      ? "failed"
      : "passed";
  const claimEligible =
    verdict === "passed" && manifest.review.status === "independently-reviewed";
  const fingerprintPayload = {
    caseId: manifest.caseId,
    revision: manifest.revision,
    referenceChecksum: options.reference.checksum,
    simulationInputFingerprint: options.simulationInputFingerprint,
    climateChecksum: options.climateChecksum,
    simulationModelVersion: options.simulationModelVersion,
    acceptanceProfileId: manifest.acceptanceProfileId,
    stages: stages.map((stage) => ({
      stage: stage.stage,
      status: stage.status,
      annualBiasPercent: finite(stage.annualBiasPercent),
      validationBiasPercent: finite(stage.validationBiasPercent),
      validationNrmsePercent: finite(stage.validationNrmsePercent),
      validationR2: finite(stage.validationR2),
    })),
    blockers,
  };
  return {
    suiteVersion: PUBLIC_PARITY_SUITE_VERSION,
    caseSchemaVersion: PUBLIC_PARITY_CASE_SCHEMA_VERSION,
    caseId: manifest.caseId,
    revision: manifest.revision,
    title: manifest.title,
    scope: manifest.scope,
    verdict,
    claimEligible,
    reviewStatus: manifest.review.status,
    acceptanceProfileId: manifest.acceptanceProfileId,
    referenceSoftwareVersion: manifest.reference.softwareVersion,
    referenceChecksum: options.reference.checksum,
    simulationInputFingerprint: options.simulationInputFingerprint,
    climateChecksum: options.climateChecksum,
    simulationModelVersion: options.simulationModelVersion,
    coveragePercent: options.reference.coveragePercent,
    alignedHourCount: comparison?.alignedHourCount ?? 0,
    stages,
    blockers,
    warnings: [
      ...(comparison?.warnings ?? options.reference.warnings),
      ...manifest.notes,
      ...(claimEligible
        ? ["A aprovação sustenta somente este caso e esta revisão; não prova equivalência global entre motores."]
        : ["Caso candidato ou não aprovado: nenhuma alegação pública de equivalência foi liberada."]),
    ],
    evidenceFingerprint: checksum(fingerprintPayload),
    executedAt: options.executedAt ?? new Date().toISOString(),
  };
}

export function summarizePublicParitySuite(
  results: PublicParityCaseResult[],
  executedAt = new Date().toISOString(),
): PublicParitySuiteResult {
  const passedCount = results.filter((result) => result.verdict === "passed").length;
  const failedCount = results.filter((result) => result.verdict === "failed").length;
  const blockedCount = results.filter((result) => result.verdict === "blocked").length;
  const claimEligibleCount = results.filter((result) => result.claimEligible).length;
  return {
    suiteVersion: PUBLIC_PARITY_SUITE_VERSION,
    executedAt,
    caseCount: results.length,
    passedCount,
    failedCount,
    blockedCount,
    claimEligibleCount,
    claimLevel: claimEligibleCount > 0 ? "case-specific-only" : "none",
    results,
    warnings: [
      "A suíte nunca converte automaticamente casos isolados em equivalência global com o PVsyst.",
      ...(results.length === 0
        ? ["Nenhum caso público foi executado."]
        : []),
    ],
  };
}
