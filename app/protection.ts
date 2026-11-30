import {
  calculateElectricalDesign,
  resolveInverter,
  resolveModule,
  type ElectricalConfiguration,
} from "./electrical.ts";

export const PROTECTION_MODEL_VERSION = "PVBR Protection 0.1";

export type ProtectionCurvePoint = {
  currentA: number;
  clearingTimeSeconds: number;
};

export type ProtectionDevice = {
  id: string;
  label: string;
  ratedCurrentA: number;
  breakingCapacityKa: number;
  curve: ProtectionCurvePoint[];
};

export type ProtectionConfiguration = {
  schemaVersion: 1;
  dcStringFuseA: number;
  dcDisconnectorCurrentA: number;
  dcDisconnectorVoltageV: number;
  dcSurgeProtectionType: "none" | "type-2" | "type-1+2";
  acBreakerA: number;
  acBreakingCapacityKa: number;
  prospectiveShortCircuitKa: number;
  upstreamDevice: ProtectionDevice;
  downstreamDevice: ProtectionDevice;
  residualCurrentProtectionMa: number;
  acSurgeProtectionType: "none" | "type-2" | "type-1+2";
};

export type ProtectionCheck = {
  id: string;
  category: "DC" | "AC" | "Coordenação" | "Surto";
  severity: "ok" | "warning" | "error";
  label: string;
  actual: string;
  required: string;
  detail: string;
};

export type SelectivityPoint = {
  currentA: number;
  downstreamTimeSeconds: number;
  upstreamTimeSeconds: number;
  selective: boolean;
};

export type ProtectionStudyResult = {
  modelVersion: typeof PROTECTION_MODEL_VERSION;
  designCurrentAcA: number;
  minimumAcBreakerA: number;
  stringShortCircuitCurrentA: number;
  minimumStringFuseA: number;
  reverseCurrentPerStringA: number;
  coldStringVoltageV: number;
  selectivityMarginMinimum: number;
  selectivityPoints: SelectivityPoint[];
  checks: ProtectionCheck[];
  status: "compliant-screening" | "attention" | "blocked";
  warnings: string[];
};

const STANDARD_RATINGS_A = [2, 4, 6, 10, 12, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3200];

const nextStandardRating = (minimumA: number) =>
  STANDARD_RATINGS_A.find((rating) => rating >= minimumA) ?? Math.ceil(minimumA / 100) * 100;

function typicalCurve(
  id: string,
  label: string,
  ratedCurrentA: number,
  breakingCapacityKa: number,
  speed: "fast" | "normal" | "delayed",
): ProtectionDevice {
  const factors = speed === "fast"
    ? [[1.2, 600], [2, 20], [4, 1], [8, 0.08], [12, 0.02]]
    : speed === "delayed"
      ? [[1.2, 1800], [2, 120], [4, 10], [8, 0.8], [12, 0.2]]
      : [[1.2, 900], [2, 60], [4, 4], [8, 0.25], [12, 0.06]];
  return {
    id,
    label,
    ratedCurrentA,
    breakingCapacityKa,
    curve: factors.map(([factor, time]) => ({
      currentA: ratedCurrentA * factor,
      clearingTimeSeconds: time,
    })),
  };
}

export function createDefaultProtectionConfiguration(
  electrical: ElectricalConfiguration,
): ProtectionConfiguration {
  const calculation = calculateElectricalDesign(electrical);
  const minimumStringFuseA = nextStandardRating(calculation.moduleIscMaximumA * 1.25);
  const minimumAcBreakerA = nextStandardRating(
    calculation.acPowerKw * 1000 /
      (Math.sqrt(3) * (electrical.gridVoltageV ?? 380) * Math.max(0.1, electrical.powerFactor ?? 1)) *
      1.25,
  );
  return {
    schemaVersion: 1,
    dcStringFuseA: minimumStringFuseA,
    dcDisconnectorCurrentA: nextStandardRating(calculation.shortCircuitCurrentPerMpptA * 1.25),
    dcDisconnectorVoltageV: calculation.stringVocColdV <= 1000 ? 1000 : 1500,
    dcSurgeProtectionType: "type-2",
    acBreakerA: minimumAcBreakerA,
    acBreakingCapacityKa: 10,
    prospectiveShortCircuitKa: 6,
    upstreamDevice: typicalCurve("upstream", "Disjuntor geral", nextStandardRating(minimumAcBreakerA * 1.6), 25, "delayed"),
    downstreamDevice: typicalCurve("downstream", "Disjuntor do inversor", minimumAcBreakerA, 10, "normal"),
    residualCurrentProtectionMa: 300,
    acSurgeProtectionType: "type-2",
  };
}

export function normalizeProtectionConfiguration(
  input: ProtectionConfiguration | undefined,
  electrical: ElectricalConfiguration,
): ProtectionConfiguration {
  const fallback = createDefaultProtectionConfiguration(electrical);
  if (!input || input.schemaVersion !== 1) return fallback;
  const finite = (value: number, defaultValue: number, minimum = 0) =>
    Number.isFinite(value) ? Math.max(minimum, value) : defaultValue;
  const normalizeDevice = (device: ProtectionDevice | undefined, defaultDevice: ProtectionDevice) => ({
    ...(device ?? defaultDevice),
    ratedCurrentA: finite(device?.ratedCurrentA ?? NaN, defaultDevice.ratedCurrentA, 0.1),
    breakingCapacityKa: finite(device?.breakingCapacityKa ?? NaN, defaultDevice.breakingCapacityKa, 0.1),
    curve: (device?.curve?.length ? device.curve : defaultDevice.curve)
      .filter((point) => Number.isFinite(point.currentA) && point.currentA > 0 && Number.isFinite(point.clearingTimeSeconds) && point.clearingTimeSeconds > 0)
      .sort((a, b) => a.currentA - b.currentA),
  });
  return {
    schemaVersion: 1,
    dcStringFuseA: finite(input.dcStringFuseA, fallback.dcStringFuseA),
    dcDisconnectorCurrentA: finite(input.dcDisconnectorCurrentA, fallback.dcDisconnectorCurrentA),
    dcDisconnectorVoltageV: finite(input.dcDisconnectorVoltageV, fallback.dcDisconnectorVoltageV),
    dcSurgeProtectionType: input.dcSurgeProtectionType ?? fallback.dcSurgeProtectionType,
    acBreakerA: finite(input.acBreakerA, fallback.acBreakerA),
    acBreakingCapacityKa: finite(input.acBreakingCapacityKa, fallback.acBreakingCapacityKa),
    prospectiveShortCircuitKa: finite(input.prospectiveShortCircuitKa, fallback.prospectiveShortCircuitKa),
    upstreamDevice: normalizeDevice(input.upstreamDevice, fallback.upstreamDevice),
    downstreamDevice: normalizeDevice(input.downstreamDevice, fallback.downstreamDevice),
    residualCurrentProtectionMa: finite(input.residualCurrentProtectionMa, fallback.residualCurrentProtectionMa),
    acSurgeProtectionType: input.acSurgeProtectionType ?? fallback.acSurgeProtectionType,
  };
}

function interpolateCurveTime(device: ProtectionDevice, currentA: number) {
  const points = [...device.curve].sort((a, b) => a.currentA - b.currentA);
  if (!points.length || currentA < points[0].currentA) return Number.POSITIVE_INFINITY;
  if (currentA >= points[points.length - 1].currentA) return points[points.length - 1].clearingTimeSeconds;
  const upperIndex = points.findIndex((point) => point.currentA >= currentA);
  const lower = points[Math.max(0, upperIndex - 1)];
  const upper = points[upperIndex];
  const x = Math.log(currentA);
  const x0 = Math.log(lower.currentA);
  const x1 = Math.log(upper.currentA);
  const y0 = Math.log(lower.clearingTimeSeconds);
  const y1 = Math.log(upper.clearingTimeSeconds);
  return Math.exp(y0 + ((x - x0) / Math.max(1e-9, x1 - x0)) * (y1 - y0));
}

export function calculateProtectionStudy(
  electrical: ElectricalConfiguration,
  configuration: ProtectionConfiguration,
): ProtectionStudyResult {
  const normalized = normalizeProtectionConfiguration(configuration, electrical);
  const calculation = calculateElectricalDesign(electrical);
  const moduleSpec = resolveModule(electrical);
  const inverter = resolveInverter(electrical);
  const phaseCount = electrical.gridPhaseCount ?? 3;
  const gridVoltageV = electrical.gridVoltageV ?? (phaseCount === 3 ? 380 : 220);
  const powerFactor = Math.max(0.1, Math.abs(electrical.powerFactor ?? 1));
  const designCurrentAcA =
    calculation.acPowerKw * 1000 /
    (phaseCount === 3 ? Math.sqrt(3) * gridVoltageV * powerFactor : gridVoltageV * powerFactor);
  const minimumAcBreakerA = nextStandardRating(designCurrentAcA * 1.25);
  const minimumStringFuseA = nextStandardRating(calculation.moduleIscMaximumA * 1.25);
  const reverseCurrentPerStringA = Math.max(0, electrical.totalStrings - 1) * calculation.moduleIscMaximumA;
  const coldStringVoltageV = calculation.stringVocColdV;
  const checks: ProtectionCheck[] = [];
  const add = (check: ProtectionCheck) => checks.push(check);
  add({
    id: "dc-fuse",
    category: "DC",
    severity: normalized.dcStringFuseA >= minimumStringFuseA ? "ok" : "error",
    label: "Fusível por string",
    actual: `${normalized.dcStringFuseA.toFixed(0)} A`,
    required: `≥ ${minimumStringFuseA.toFixed(0)} A`,
    detail: "Triagem térmica por 125% da corrente de curto-circuito corrigida. Confirme também a corrente máxima de fusível declarada pelo fabricante.",
  });
  add({
    id: "dc-disconnector-voltage",
    category: "DC",
    severity: normalized.dcDisconnectorVoltageV >= coldStringVoltageV ? "ok" : "error",
    label: "Tensão da seccionadora CC",
    actual: `${normalized.dcDisconnectorVoltageV.toFixed(0)} V`,
    required: `≥ ${coldStringVoltageV.toFixed(0)} V`,
    detail: "A tensão nominal deve superar a Voc da string na temperatura mínima do projeto.",
  });
  add({
    id: "dc-disconnector-current",
    category: "DC",
    severity: normalized.dcDisconnectorCurrentA >= calculation.shortCircuitCurrentPerMpptA * 1.25 ? "ok" : "error",
    label: "Corrente da seccionadora CC",
    actual: `${normalized.dcDisconnectorCurrentA.toFixed(0)} A`,
    required: `≥ ${(calculation.shortCircuitCurrentPerMpptA * 1.25).toFixed(1)} A`,
    detail: "Considera as strings paralelas da entrada MPPT e fator contínuo de 125%.",
  });
  add({
    id: "inverter-sc-current",
    category: "DC",
    severity: calculation.shortCircuitCurrentPerMpptA <= inverter.maxShortCircuitCurrentPerMpptA ? "ok" : "error",
    label: "Isc por MPPT",
    actual: `${calculation.shortCircuitCurrentPerMpptA.toFixed(1)} A`,
    required: `≤ ${inverter.maxShortCircuitCurrentPerMpptA.toFixed(1)} A`,
    detail: "Compara a corrente corrigida do arranjo com o limite declarado no OND/snapshot do inversor.",
  });
  add({
    id: "reverse-current",
    category: "DC",
    severity: reverseCurrentPerStringA > moduleSpec.iscA * 1.35 ? "warning" : "ok",
    label: "Corrente reversa potencial",
    actual: `${reverseCurrentPerStringA.toFixed(1)} A`,
    required: "Verificar fusível máximo do módulo",
    detail: "O catálogo ainda não possui a corrente máxima de fusível série de todos os PAN; uma revisão documental continua obrigatória.",
  });
  add({
    id: "ac-breaker-current",
    category: "AC",
    severity: normalized.acBreakerA >= minimumAcBreakerA ? "ok" : "error",
    label: "Corrente do disjuntor AC",
    actual: `${normalized.acBreakerA.toFixed(0)} A`,
    required: `≥ ${minimumAcBreakerA.toFixed(0)} A`,
    detail: `Corrente de projeto ${designCurrentAcA.toFixed(1)} A em ${gridVoltageV} V, ${phaseCount === 3 ? "trifásico" : "monofásico"}, FP ${powerFactor.toFixed(3)}.`,
  });
  add({
    id: "breaking-capacity",
    category: "AC",
    severity: normalized.acBreakingCapacityKa >= normalized.prospectiveShortCircuitKa ? "ok" : "error",
    label: "Capacidade de interrupção",
    actual: `${normalized.acBreakingCapacityKa.toFixed(1)} kA`,
    required: `≥ ${normalized.prospectiveShortCircuitKa.toFixed(1)} kA`,
    detail: "A corrente de curto no ponto de conexão deve vir de estudo da rede ou medição equivalente.",
  });
  add({
    id: "dc-spd",
    category: "Surto",
    severity: normalized.dcSurgeProtectionType === "none" ? "warning" : "ok",
    label: "DPS CC",
    actual: normalized.dcSurgeProtectionType,
    required: "Coordenar com SPDA e análise de risco",
    detail: "Tipo 1+2 pode ser requerido quando há SPDA ou corrente parcial de raio; o software não substitui a análise NBR 5419.",
  });
  add({
    id: "ac-spd",
    category: "Surto",
    severity: normalized.acSurgeProtectionType === "none" ? "warning" : "ok",
    label: "DPS AC",
    actual: normalized.acSurgeProtectionType,
    required: "Coordenar com SPDA e classe de exposição",
    detail: "A seleção final depende do esquema de aterramento, Uc, Up e coordenação energética.",
  });

  const lowerCurrentA = Math.max(
    normalized.downstreamDevice.ratedCurrentA * 1.2,
    normalized.upstreamDevice.ratedCurrentA * 1.2,
  );
  const upperCurrentA = Math.max(lowerCurrentA * 1.01, normalized.prospectiveShortCircuitKa * 1000);
  const selectivityPoints: SelectivityPoint[] = Array.from({ length: 24 }, (_, index) => {
    const ratio = index / 23;
    const currentA = Math.exp(Math.log(lowerCurrentA) + ratio * (Math.log(upperCurrentA) - Math.log(lowerCurrentA)));
    const downstreamTimeSeconds = interpolateCurveTime(normalized.downstreamDevice, currentA);
    const upstreamTimeSeconds = interpolateCurveTime(normalized.upstreamDevice, currentA);
    return {
      currentA,
      downstreamTimeSeconds,
      upstreamTimeSeconds,
      selective: downstreamTimeSeconds * 1.25 < upstreamTimeSeconds,
    };
  });
  const finiteMargins = selectivityPoints
    .filter((point) => Number.isFinite(point.downstreamTimeSeconds) && Number.isFinite(point.upstreamTimeSeconds) && point.downstreamTimeSeconds > 0)
    .map((point) => point.upstreamTimeSeconds / point.downstreamTimeSeconds);
  const selectivityMarginMinimum = finiteMargins.length ? Math.min(...finiteMargins) : 0;
  add({
    id: "selectivity",
    category: "Coordenação",
    severity: selectivityPoints.every((point) => point.selective) ? "ok" : "warning",
    label: "Seletividade temporal",
    actual: `margem mínima ${selectivityMarginMinimum.toFixed(2)}×`,
    required: "≥ 1,25× em toda a faixa",
    detail: "Compara as curvas tempo-corrente em escala logarítmica até a corrente de curto presumida. Use curvas oficiais do fabricante no projeto executivo.",
  });
  const status = checks.some((check) => check.severity === "error")
    ? "blocked"
    : checks.some((check) => check.severity === "warning")
      ? "attention"
      : "compliant-screening";
  return {
    modelVersion: PROTECTION_MODEL_VERSION,
    designCurrentAcA,
    minimumAcBreakerA,
    stringShortCircuitCurrentA: calculation.moduleIscMaximumA,
    minimumStringFuseA,
    reverseCurrentPerStringA,
    coldStringVoltageV,
    selectivityMarginMinimum,
    selectivityPoints,
    checks,
    status,
    warnings: [
      "Esta é uma triagem de engenharia; conformidade ABNT/IEC exige dados completos dos dispositivos, esquema de aterramento, curto-circuito da rede e responsabilidade técnica.",
      "A coordenação usa as curvas informadas. Curvas típicas são apenas ponto de partida e não certificam seletividade entre fabricantes.",
    ],
  };
}
