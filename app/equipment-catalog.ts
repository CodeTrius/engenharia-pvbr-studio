import {
  BATTERY_CATALOG, TRANSFORMER_CATALOG,
  INVERTER_CATALOG,
  MODULE_CATALOG,
  inverterEffectiveMaxInputCurrentPerMpptA,
  inverterPowerModel,
  moduleUsesOneDiode,
  type Battery,
  type Transformer,
  type Inverter,
  type ElectricalConfiguration,
  type PvModule,
  type PvModuleOneDiode,
  type PvModuleReverseCharacteristic,
} from "./electrical.ts";
import {
  createInmetroEquipmentEvidence,
  isInmetroEquipmentEvidence,
  type InmetroEquipmentEvidence,
  type InmetroLookupResult,
} from "./inmetro-registry.ts";

export const EQUIPMENT_LIBRARY_SCHEMA_VERSION = 1 as const;
export const EQUIPMENT_PARSER_VERSION = 4 as const;

export type CatalogIssue = {
  code: string;
  severity: "warning" | "error";
  message: string;
  field?: string;
  line?: number;
};

export type CatalogStatus = "ready" | "review" | "unsupported";
export type OndPowerUnit = "kw" | "w";

export type CatalogProvenance = {
  /**
   * `cec` e a lista publica da California Energy Commission. Nao e um PAN: os
   * parametros vem da forma De Soto, traduzidos com aproximacoes declaradas.
   * Marcar como `pvsyst-pan` faria numero aproximado passar por dado de
   * fabricante.
   */
  sourceFormat: "builtin" | "pvsyst-pan" | "pvsyst-ond" | "cec";
  fileName: string;
  pvsystVersion: string | null;
  encoding: string;
  importedAt: string;
  parserVersion: typeof EQUIPMENT_PARSER_VERSION;
  rawFingerprint: string;
  ondPowerUnit?: OndPowerUnit;
  sourceMetadata: Record<string, string | number | boolean | null>;
};

export type EquipmentProvenance = CatalogProvenance;

export type PvsystRawField = {
  path: string;
  key: string;
  value: string;
  line: number;
  rawLine: string;
  recognized: boolean;
  /** Destino do campo na importação, sem confundir preservação com cálculo. */
  usage: "model" | "identity" | "preserved" | "unknown";
};

export type PvsystRawDocument = {
  text: string;
  rootObject: "pvModule" | "pvInverter";
  declaredRootObject: "pvModule" | "pvInverter" | "pvGInverter";
  fields: PvsystRawField[];
  unknownFields: PvsystRawField[];
};

export type ModuleOneDiodeModel = {
  cellsInSeries: number;
  cellsInParallel?: number;
  bypassDiodes?: number;
  referenceIrradianceWm2: number;
  referenceTemperatureC: number;
  alphaIscAperK: number;
  rSeriesOhm: number;
  rShuntReferenceOhm: number;
  rShuntZeroOhm: number;
  rShuntExponent: number;
  gammaReference: number;
  muGammaPerK?: number;
  photocurrentRefA?: number;
  saturationCurrentRefA?: number;
  /** `d2MuTau` do PAN: d²/(µτ) em volts, presente só em amorfo. */
  recombinationParameterV?: number;
  /** `VBi` do PAN, por célula. Padrão 0,9 V quando ausente. */
  builtInVoltagePerCellV?: number;
  /** Característica reversa já normalizada para as unidades SI do motor. */
  reverseCharacteristic?: PvModuleReverseCharacteristic;
};

export type InverterEfficiencyPoint = {
  inputPowerW: number;
  outputPowerW: number;
  efficiency: number;
};

export type InverterEfficiencyCurve = {
  inputVoltageV?: number;
  points: InverterEfficiencyPoint[];
};

export type InverterOperatingModel = {
  powerUnit: OndPowerUnit;
  nominalAcPowerW?: number;
  maximumAcPowerW?: number;
  startPowerW?: number;
  efficiencyCurve?: InverterEfficiencyCurve;
  /** Curvas por tensão CC declaradas no OND, quando o conjunto está completo. */
  voltageEfficiencyCurves?: InverterEfficiencyCurve[];
  mpptWindowMode?: "limit" | "cut";
  overloadMode?: "limit" | "cut" | "cut-until-morning";
  fixedOperatingVoltageV?: number;
  minimumVoltageForNominalPowerV?: number;
  maximumDcInputCurrentA?: number;
  effectiveMaxInputCurrentPerMpptA?: number;
  standbyPowerW?: number;
  nightPowerW?: number;
};

type CatalogRecordBase = {
  id: string;
  revision: number;
  fingerprint: string;
  status: CatalogStatus;
  issues: CatalogIssue[];
  provenance: CatalogProvenance;
  raw: PvsystRawDocument | null;
  inmetroVerifications?: InmetroEquipmentEvidence[];
};

export type CatalogModuleRecord = CatalogRecordBase & {
  kind: "module";
  normalized: Partial<PvModule>;
  oneDiode?: ModuleOneDiodeModel;
};

export type CatalogInverterRecord = CatalogRecordBase & {
  kind: "inverter";
  normalized: Partial<Inverter>;
  operatingModel: InverterOperatingModel;
};

export type CatalogBatteryRecord = CatalogRecordBase & {
  kind: "battery";
  normalized: Partial<Battery>;
  manufacturer: string;
  model: string;
  technology: Battery["technology"];
  nominalVoltageV: number;
  capacityAh: number;
  maxChargeCurrentA: number;
  maxDischargeCurrentA: number;
  roundTripEfficiencyPercent: number;
  dodMaxPercent: number;
};

export type CatalogTransformerRecord = CatalogRecordBase & {
  kind: "transformer";
  normalized: Partial<Transformer>;
  manufacturer: string;
  model: string;
  nominalPowerKva: number;
  primaryVoltageV: number;
  secondaryVoltageV: number;
  noLoadLossKw: number;
  fullLoadLossKw: number;
  /** `ukr` de placa; sem ela o curto no lado de baixa não se calcula. */
  shortCircuitVoltagePercent: number;
};

export type CatalogEquipmentRecord =
  | CatalogModuleRecord
  | CatalogInverterRecord
  | CatalogBatteryRecord
  | CatalogTransformerRecord;

/** Chave imutável de uma revisão; use-a para download, auditoria e exclusão pontual. */
export function equipmentRecordRevisionKey(
  record: Pick<CatalogEquipmentRecord, "id" | "fingerprint">,
) {
  return `${record.id}@${record.fingerprint}`;
}

export type UsableModuleRecord = CatalogModuleRecord & {
  status: "ready";
  normalized: PvModule;
};

export type UsableInverterRecord = CatalogInverterRecord & {
  status: "ready";
  normalized: Inverter;
};

export type UsableBatteryRecord = CatalogBatteryRecord & {
  status: "ready";
  normalized: Battery;
};

export type UsableTransformerRecord = CatalogTransformerRecord & {
  status: "ready";
  normalized: Transformer;
};

export type EquipmentLibrary = {
  schemaVersion: typeof EQUIPMENT_LIBRARY_SCHEMA_VERSION;
  records: CatalogEquipmentRecord[];
  updatedAt: string | null;
};

export const EMPTY_EQUIPMENT_LIBRARY: EquipmentLibrary = Object.freeze({
  schemaVersion: EQUIPMENT_LIBRARY_SCHEMA_VERSION,
  records: Object.freeze([]) as unknown as CatalogEquipmentRecord[],
  updatedAt: null,
});

export type ParsePvsystComponentOptions = {
  fileName: string;
  encoding?: string;
  ondPowerUnit?: OndPowerUnit;
  importedAt?: string;
};

export class PvsystParseError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PvsystParseError";
    this.code = code;
  }
}

const GENERIC_KEYS = new Set([
  "version",
  "flags",
  "comment",
  "manufacturer",
  "model",
  "datasource",
  "yearbeg",
  "yearend",
  "width",
  "height",
  "depth",
  "weight",
  "npieces",
  "pricedate",
]);

const MODULE_KEYS = new Set([
  ...GENERIC_KEYS,
  "technol",
  "ncels",
  "ncelp",
  "ndiode",
  "gref",
  "tref",
  "pnom",
  "pnomtollow",
  "pnomtolup",
  "isc",
  "voc",
  "imp",
  "vmp",
  "muisc",
  "muvocspec",
  "mupmpreq",
  "muvmpspec",
  "muvmp",
  "muimpspec",
  "muimp",
  "rshunt",
  "rp_0",
  "rp_exp",
  "rserie",
  "gamma",
  "mugamma",
  "egref",
  "egap",
  "vmaxiec",
  "vmaxul",
  "absorb",
  "arev",
  "brev",
  "rdiode",
  "vrevdiode",
  "vbreakdown",
  "airmassref",
  "cellarea",
  "sandiaamcorr",
  "d2mutau",
  "vbi",
]);

const INVERTER_KEYS = new Set([
  ...GENERIC_KEYS,
  "converter",
  "pnomconv",
  "pnomac",
  "pmaxout",
  "pmaxpv",
  "pmaxdc",
  "voutconv",
  "vmppmin",
  "vmppmax",
  "vmpp_pmax",
  "vabsmax",
  "pseuil",
  "pthresh",
  "efficmax",
  "efficeuro",
  "efficnom",
  "efficcec",
  "fresnorm",
  "modeoper",
  "comppmax",
  "compvmax",
  "compvmpp",
  "monotri",
  "modeaffenum",
  "unitaffenum",
  "idcmax",
  "imax_inmppt",
  "imaxinmppt",
  "imaxscinmppt",
  "imaxshortcircuitpermppt",
  "inomac",
  "imaxac",
  "nbmppt",
  "nbmpptinputs",
  "nbinputspermppt",
  "inputportspermppt",
  "tpnom",
  "tpmax",
  "tplim1",
  "tplimabs",
  "plim1",
  "plimabs",
  "vnomeff",
  "vnomeffic",
  "profilpiov1",
  "profilpiov2",
  "profilpiov3",
  "npts",
  "nptsmax",
  "nptseff",
  "pineffmax",
  "pthresheff",
  "hasdefaultpthresh",
  "profilpin",
  "profilpout",
  "profileffic",
  "pineff",
  "pouteff",
  "efficeff",
  "effcurve_pin",
  "effcurve_pout",
  "effcurve_effic",
  "efficiencycurvepin",
  "efficiencycurvepout",
  "efficiencycurveeffic",
  "veff",
  "vineff",
  "effcurve_vdc",
  "voperfix",
  "vfix",
  "paux",
  "pcons",
  "pconsoper",
  "pnight",
  "pconsnight",
]);

const IDENTITY_KEYS = new Set([
  "version",
  "manufacturer",
  "model",
  "datasource",
  "technol",
  "monotri",
]);

const MODULE_MODEL_KEYS = new Set([
  "width", "height", "ncels", "ncelp", "ndiode", "gref", "tref",
  "pnom", "pnomtollow", "pnomtolup", "isc", "voc", "imp", "vmp", "muisc", "muvocspec",
  "mupmpreq", "muvmpspec", "muvmp", "muimpspec", "muimp",
  "rshunt", "rp_0", "rp_exp", "rserie", "gamma", "mugamma",
  "egref", "egap", "vmaxiec", "vmaxul", "absorb", "d2mutau", "vbi",
]);

const INVERTER_MODEL_KEYS = new Set([
  "pnomconv", "pnomac", "pmaxout", "pmaxpv", "pmaxdc", "vmppmin",
  "vmppmax", "vabsmax", "pseuil", "pthresh", "efficmax", "efficnom",
  "modeoper", "comppmax", "compvmax", "compvmpp", "imax_inmppt",
  "imaxinmppt", "imaxscinmppt", "imaxshortcircuitpermppt", "nbmppt",
  "nbmpptinputs", "nbinputspermppt", "inputportspermppt", "tpnom",
  "tpmax", "tplim1", "tplimabs", "plim1", "plimabs", "vnomeff",
  "vnomeffic", "profilpiov1", "profilpiov2", "profilpiov3", "profilpin",
  "profilpout", "profileffic", "pineff", "pouteff", "efficeff",
  "effcurve_pin", "effcurve_pout", "effcurve_effic", "efficiencycurvepin",
  "efficiencycurvepout", "efficiencycurveeffic", "veff", "vineff",
  "effcurve_vdc", "voperfix", "vfix", "paux", "pcons", "pconsoper",
  "pnight", "pconsnight", "vmpp_pmax", "idcmax",
]);

const UNMODELED_MODULE_PHYSICS: Record<string, string> = {};

const UNMODELED_INVERTER_PHYSICS: Record<string, string> = {};

const MODULE_REQUIRED_FIELDS: Array<[keyof PvModule, string]> = [
  ["manufacturer", "Manufacturer"],
  ["model", "Model"],
  ["technology", "Technol"],
  ["pmaxW", "PNom"],
  ["vocV", "Voc"],
  ["vmpV", "Vmp"],
  ["iscA", "Isc"],
  ["impA", "Imp"],
  ["betaVocPercentC", "muVocSpec"],
  ["betaVmpPercentC", "muVmpSpec"],
  ["alphaIscPercentC", "muISC"],
  ["alphaImpPercentC", "muImpSpec"],
  ["gammaPmaxPercentC", "muPmpReq"],
  ["maxSystemVoltageV", "VMaxIEC/VMaxUL"],
  ["widthM", "Width"],
  ["heightM", "Height"],
];

const INVERTER_REQUIRED_FIELDS: Array<[keyof Inverter, string]> = [
  ["manufacturer", "Manufacturer"],
  ["model", "Model"],
  ["topology", "MonoTri"],
  ["nominalAcKw", "PNomConv"],
  ["maxDcPowerKw", "PMaxPV/PMaxDC"],
  ["maxDcVoltageV", "VAbsMax"],
  ["mpptMinVoltageV", "VMppMin"],
  ["mpptMaxVoltageV", "VMPPMax"],
  ["mpptCount", "NbMPPT"],
  ["inputPortsPerMppt", "NbInputsPerMPPT"],
  ["maxInputCurrentPerMpptA", "IMax_InMPPT"],
  ["maxShortCircuitCurrentPerMpptA", "IMaxSCInMPPT"],
  ["nominalEfficiencyPercent", "EfficNom"],
  ["maxEfficiencyPercent", "EfficMax"],
];

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
    .join(",")}}`;
}

export function hashText(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first ^= code;
    first = Math.imul(first, 0x01000193) >>> 0;
    second ^= code + index;
    second = Math.imul(second, 0x85ebca6b) >>> 0;
  }
  return `fnv1a64-${first.toString(16).padStart(8, "0")}${second
    .toString(16)
    .padStart(8, "0")}`;
}

function slug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function componentId(
  kind: "module" | "inverter",
  manufacturer: string | undefined,
  model: string | undefined,
  rawFingerprint: string,
) {
  const identity = [manufacturer, model].filter(nonEmptyString).join("-");
  const identityHash = hashText(identity).replace(/^fnv1a64-/, "").slice(0, 10);
  const suffix = identity
    ? `${slug(identity) || "component"}-${identityHash}`
    : rawFingerprint.replace(/^fnv1a64-/, "");
  return `pvsyst-${kind}-${suffix}`;
}

function looksBinary(text: string) {
  if (text.includes("\0")) return true;
  if (text.length === 0) return false;
  let controlCharacters = 0;
  for (let index = 0; index < Math.min(text.length, 8192); index += 1) {
    const code = text.charCodeAt(index);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      controlCharacters += 1;
    }
  }
  return controlCharacters / Math.min(text.length, 8192) > 0.02;
}

function rawFieldUsage(
  rootObject: PvsystRawDocument["rootObject"],
  key: string,
  path: string,
): PvsystRawField["usage"] {
  const normalizedKey = key.toLowerCase();
  if (IDENTITY_KEYS.has(normalizedKey)) return "identity";
  if (
    rootObject === "pvInverter" &&
    /^point_\d+$/.test(normalizedKey) &&
    /\/profilpiov[1-3]$/i.test(path)
  ) {
    return "model";
  }
  const modelKeys = rootObject === "pvModule"
    ? MODULE_MODEL_KEYS
    : INVERTER_MODEL_KEYS;
  if (modelKeys.has(normalizedKey)) return "model";
  const knownKeys = rootObject === "pvModule" ? MODULE_KEYS : INVERTER_KEYS;
  return knownKeys.has(normalizedKey) ? "preserved" : "unknown";
}

function parseRawDocument(text: string): PvsystRawDocument {
  if (looksBinary(text)) {
    throw new PvsystParseError(
      "binary-file",
      "O arquivo parece binário. Esta versão importa apenas PAN/OND em texto do PVsyst 6.40 ou posterior.",
    );
  }
  if (text.length > 5_000_000) {
    throw new PvsystParseError(
      "file-too-large",
      "O arquivo excede o limite de 5 MB para componentes PAN/OND.",
    );
  }

  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const rootLineIndex = lines.findIndex((line) =>
    /^\s*PVObject_\s*=\s*pv(?:Module|G?Inverter)\s*$/i.test(line),
  );
  if (rootLineIndex < 0) {
    throw new PvsystParseError(
      "missing-root-object",
      "O arquivo não contém PVObject_=pvModule, pvInverter nem pvGInverter.",
    );
  }
  const rootMatch = lines[rootLineIndex].match(
    /=\s*(pvModule|pvG?Inverter)\s*$/i,
  );
  const declaredRootObject =
    rootMatch?.[1].toLowerCase() === "pvmodule"
      ? "pvModule"
      : rootMatch?.[1].toLowerCase() === "pvginverter"
        ? "pvGInverter"
        : "pvInverter";
  const rootObject =
    declaredRootObject === "pvModule" ? "pvModule" : "pvInverter";
  const fields: PvsystRawField[] = [];
  const objectStack = [rootObject];
  // Seções tipadas (`Chave=TAlgo` … `End of TAlgo`) qualificam o caminho dos
  // campos internos. Sem isso os `Point_n` de perfis diferentes colidiriam.
  // Só abrimos uma seção quando o arquivo realmente a fecha, para que um OND
  // simplificado, sem os marcadores de fim, continue sendo lido como antes.
  const closedSectionTypes = new Set<string>();
  for (const line of lines) {
    const match = /^End of\s+(T[A-Za-z0-9_]*)\s*$/i.exec(line.trim());
    if (match) closedSectionTypes.add(match[1].toLowerCase());
  }
  const sectionStack: { key: string; type: string }[] = [];
  const currentPath = () =>
    [...objectStack, ...sectionStack.map((section) => section.key)].join("/");

  for (let index = rootLineIndex + 1; index < lines.length; index += 1) {
    const rawLine = lines[index];
    if (rawLine.length > 100_000) {
      throw new PvsystParseError(
        "line-too-long",
        `A linha ${index + 1} excede o limite seguro de 100.000 caracteres.`,
      );
    }
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^End of PVObject\b/i.test(trimmed)) {
      if (objectStack.length > 1) objectStack.pop();
      continue;
    }
    const sectionEnd = /^End of\s+(T[A-Za-z0-9_]*)\s*$/i.exec(trimmed);
    if (sectionEnd) {
      const type = sectionEnd[1].toLowerCase();
      const openIndex = sectionStack.findLastIndex(
        (section) => section.type === type,
      );
      if (openIndex >= 0) sectionStack.length = openIndex;
      continue;
    }
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    if (/^PVObject_/i.test(key)) {
      if (objectStack.length >= 32) {
        throw new PvsystParseError(
          "object-depth",
          "O arquivo excede a profundidade máxima de 32 objetos.",
        );
      }
      objectStack.push(value);
      continue;
    }
    const path = currentPath();
    const usage = rawFieldUsage(rootObject, key, path);
    fields.push({
      path,
      key,
      value,
      line: index + 1,
      rawLine,
      recognized: usage !== "unknown",
      usage,
    });
    if (
      /^T[A-Za-z0-9_]*$/.test(value) &&
      closedSectionTypes.has(value.toLowerCase())
    ) {
      if (sectionStack.length >= 32) {
        throw new PvsystParseError(
          "object-depth",
          "O arquivo excede a profundidade máxima de 32 objetos.",
        );
      }
      sectionStack.push({ key, type: value.toLowerCase() });
    }
  }

  return {
    text,
    rootObject,
    declaredRootObject,
    fields,
    unknownFields: fields.filter((field) => !field.recognized),
  };
}

function addUnmodeledPhysicsIssues(
  raw: PvsystRawDocument,
  definitions: Record<string, string>,
  issues: CatalogIssue[],
) {
  const emitted = new Set<string>();
  for (const field of raw.fields) {
    const normalizedKey = field.key.toLowerCase();
    const description = definitions[normalizedKey];
    if (!description || emitted.has(normalizedKey)) continue;
    emitted.add(normalizedKey);
    issues.push({
      code: "preserved-unmodeled-physical-field",
      severity: "warning",
      field: field.key,
      line: field.line,
      message: `${field.key} (${description}) foi preservado, mas ainda não participa do motor; esta revisão não pode ser marcada como pronta.`,
    });
  }
}

function matchingFields(raw: PvsystRawDocument, aliases: string[]) {
  const normalizedAliases = new Set(aliases.map((alias) => alias.toLowerCase()));
  return raw.fields.filter((field) =>
    normalizedAliases.has(field.key.toLowerCase()),
  );
}

function rawTextValue(
  raw: PvsystRawDocument,
  aliases: string[],
  issues: CatalogIssue[],
  canonicalField: string,
) {
  const matches = matchingFields(raw, aliases);
  if (matches.length === 0) return undefined;
  const distinctValues = new Set(matches.map((field) => field.value));
  if (distinctValues.size > 1) {
    issues.push({
      code: "conflicting-field",
      severity: "error",
      field: canonicalField,
      line: matches.at(-1)?.line,
      message: `Há valores conflitantes para ${canonicalField}.`,
    });
  } else if (matches.length > 1) {
    issues.push({
      code: "duplicate-field",
      severity: "warning",
      field: canonicalField,
      line: matches.at(-1)?.line,
      message: `${canonicalField} aparece mais de uma vez; foi usado o último valor.`,
    });
  }
  return matches.at(-1)?.value;
}

function rawNumberValue(
  raw: PvsystRawDocument,
  aliases: string[],
  issues: CatalogIssue[],
  canonicalField: string,
) {
  const value = rawTextValue(raw, aliases, issues, canonicalField);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    issues.push({
      code: "invalid-number",
      severity: "error",
      field: canonicalField,
      message: `${canonicalField} deve ser um número finito com separador decimal por ponto.`,
    });
    return undefined;
  }
  return parsed;
}

function parseModuleReverseCharacteristic(
  raw: PvsystRawDocument,
  issues: CatalogIssue[],
): PvModuleReverseCharacteristic | undefined {
  const reverseFields = matchingFields(raw, [
    "ARev",
    "BRev",
    "RDiode",
    "VRevDiode",
    "VBreakdown",
  ]);
  if (!reverseFields.length) return undefined;

  const aRevMilliAmpPerV2 = rawNumberValue(raw, ["ARev"], issues, "ARev");
  const bRevMilliAmpPerV2 = rawNumberValue(raw, ["BRev"], issues, "BRev");
  const bypassDiodeResistanceOhm = rawNumberValue(
    raw,
    ["RDiode"],
    issues,
    "RDiode",
  );
  const reverseDiodeVoltageV = rawNumberValue(
    raw,
    ["VRevDiode"],
    issues,
    "VRevDiode",
  );
  let breakdownVoltageV = rawNumberValue(
    raw,
    ["VBreakdown"],
    issues,
    "VBreakdown",
  );
  if (!finiteNumber(breakdownVoltageV)) {
    breakdownVoltageV = 15.0; // Fallback usual do PVsyst
  } else if (breakdownVoltageV < 0) {
    breakdownVoltageV = Math.abs(breakdownVoltageV);
  }

  const hasCoefficient =
    finiteNumber(aRevMilliAmpPerV2) || finiteNumber(bRevMilliAmpPerV2);
  if (
    !hasCoefficient ||
    !finiteNumber(bypassDiodeResistanceOhm) ||
    !finiteNumber(reverseDiodeVoltageV)
  ) {
    issues.push({
      code: "incomplete-reverse-characteristic",
      severity: "error",
      field: "reverseCharacteristic",
      line: reverseFields.at(-1)?.line,
      message:
        "A característica reversa exige ARev ou BRev, RDiode e VRevDiode no mesmo PAN.",
    });
    return undefined;
  }

  let invalid = false;
  for (const [field, value] of [
    ["ARev", aRevMilliAmpPerV2],
    ["BRev", bRevMilliAmpPerV2],
  ] as const) {
    if (finiteNumber(value) && value <= 0) {
      invalid = true;
      issues.push({
        code: "invalid-reverse-coefficient",
        severity: "error",
        field,
        message: `${field} deve ser positivo e é interpretado em mA/V² por célula.`,
      });
    }
  }
  if (bypassDiodeResistanceOhm < 0) {
    invalid = true;
    issues.push({
      code: "invalid-bypass-diode-resistance",
      severity: "error",
      field: "RDiode",
      message: "RDiode deve ser maior ou igual a zero ohm.",
    });
  }
  if (reverseDiodeVoltageV >= -0.05 || reverseDiodeVoltageV < -5) {
    invalid = true;
    issues.push({
      code: "invalid-bypass-diode-voltage",
      severity: "error",
      field: "VRevDiode",
      message:
        "VRevDiode deve ser negativo e ter módulo entre 0,05 V e 5 V.",
    });
  }
  if (invalid) return undefined;

  const aRevQuadraticCoefficientAperV2 = finiteNumber(aRevMilliAmpPerV2)
    ? aRevMilliAmpPerV2 / 1000
    : undefined;
  const bRevQuadraticCoefficientAperV2 = finiteNumber(bRevMilliAmpPerV2)
    ? bRevMilliAmpPerV2 / 1000
    : undefined;
  // PANs tradicionais carregam ARev=3,2 junto de um BRev calculado a partir
  // de Isc; PANs IBC modernos elevam ARev para descrever a baixa tensão
  // reversa. Ambos descrevem a região quadrática: o maior coeficiente é a
  // característica dominante e evita descartar a declaração especial IBC.
  const coefficientSource =
    aRevQuadraticCoefficientAperV2 !== undefined &&
    aRevQuadraticCoefficientAperV2 >
      (bRevQuadraticCoefficientAperV2 ?? Number.NEGATIVE_INFINITY)
      ? ("ARev" as const)
      : ("BRev" as const);
  const quadraticCoefficientAperV2 =
    coefficientSource === "ARev"
      ? aRevQuadraticCoefficientAperV2!
      : bRevQuadraticCoefficientAperV2!;
  for (const field of reverseFields) field.usage = "model";
  return {
    ...(aRevQuadraticCoefficientAperV2 !== undefined
      ? { aRevQuadraticCoefficientAperV2 }
      : {}),
    ...(bRevQuadraticCoefficientAperV2 !== undefined
      ? { bRevQuadraticCoefficientAperV2 }
      : {}),
    quadraticCoefficientAperV2,
    coefficientSource,
    bypassDiodeResistanceOhm,
    bypassDiodeForwardVoltageV: Math.abs(reverseDiodeVoltageV),
    breakdownVoltageV,
  };
}

function rawNumberList(
  raw: PvsystRawDocument,
  aliases: string[],
  issues: CatalogIssue[],
  canonicalField: string,
) {
  const value = rawTextValue(raw, aliases, issues, canonicalField);
  if (value === undefined) return undefined;
  const tokens = value
    .split(/[;,]/)
    .map((token) => token.trim())
    .filter(Boolean);
  const numbers = tokens.map(Number);
  if (numbers.length === 0 || numbers.some((item) => !Number.isFinite(item))) {
    issues.push({
      code: "invalid-number-list",
      severity: "error",
      field: canonicalField,
      message: `${canonicalField} contém uma lista numérica inválida.`,
    });
    return undefined;
  }
  return numbers;
}

function assignDefined<T extends object, K extends keyof T>(
  target: Partial<T>,
  key: K,
  value: T[K] | undefined,
) {
  if (value !== undefined) target[key] = value;
}

function addMissingIssues<T extends object>(
  normalized: Partial<T>,
  required: Array<[keyof T, string]>,
  issues: CatalogIssue[],
) {
  for (const [key, rawName] of required) {
    if (normalized[key] === undefined) {
      issues.push({
        code: "missing-required-field",
        severity: "error",
        field: String(key),
        message: `O campo obrigatório ${rawName} não foi encontrado; nenhum valor foi presumido.`,
      });
    }
  }
}

function hasAllFields<T extends object>(
  value: Partial<T>,
  required: Array<[keyof T, string]>,
): value is T {
  return required.every(([key]) => value[key] !== undefined);
}

function positiveInteger(value: unknown): value is number {
  return finiteNumber(value) && Number.isInteger(value) && value > 0;
}

function normalizedSource(
  provenance: CatalogProvenance,
  kind: "pan" | "ond",
  id: string,
): NonNullable<PvModule["source"]> {
  return {
    kind,
    label: provenance.fileName,
    fileName: provenance.fileName,
    ...(provenance.pvsystVersion
      ? { formatVersion: provenance.pvsystVersion }
      : {}),
    checksum: provenance.rawFingerprint,
    revisionId: `${id}@${provenance.rawFingerprint}`,
    importedAt: provenance.importedAt,
    parserVersion: String(provenance.parserVersion),
  };
}

function deriveEngineOneDiode(
  normalized: Partial<PvModule>,
  rawModel: ModuleOneDiodeModel | undefined,
  energyGapEv: number | undefined,
  issues: CatalogIssue[],
): PvModuleOneDiode | undefined {
  if (!rawModel) return undefined;
  const { iscA, vocV } = normalized;
  if (!finiteNumber(iscA) || !finiteNumber(vocV) || !finiteNumber(rawModel.muGammaPerK)) {
    issues.push({
      code: "missing-one-diode-derived-input",
      severity: "error",
      field: "oneDiode",
      message:
        "Isc, Voc e muGamma são necessários para derivar ILref e I0ref sem presumir valores do componente.",
    });
    return undefined;
  }
  if (
    Math.abs(rawModel.referenceIrradianceWm2 - 1000) > 1e-6 ||
    Math.abs(rawModel.referenceTemperatureC - 25) > 1e-6
  ) {
    issues.push({
      code: "unsupported-one-diode-reference",
      severity: "error",
      field: "oneDiode",
      message:
        "O motor atual exige GRef=1000 W/m² e TRef=25 °C; esta ficha precisa de conversão antes do uso.",
    });
    return undefined;
  }
  const effectiveEnergyGapEv = energyGapEv ?? 1.12;
  if (energyGapEv === undefined) {
    issues.push({
      code: "silicon-energy-gap-model-constant",
      severity: "warning",
      field: "oneDiode.energyGapEv",
      message:
        "A ficha não declara EgRef; foi usada a constante explícita de modelo 1,12 eV para silício cristalino.",
    });
  }
  const boltzmannJPerK = 1.380649e-23;
  const elementaryChargeC = 1.602176634e-19;
  const referenceTemperatureK = rawModel.referenceTemperatureC + 273.15;
  const thermalVoltageV =
    rawModel.gammaReference *
    rawModel.cellsInSeries *
    boltzmannJPerK *
    referenceTemperatureK /
    elementaryChargeC;
  // RShunt no PAN é o valor na irradiância de referência, não a base
  // assintótica da curva exponencial.
  const shuntAtReferenceOhm = rawModel.rShuntReferenceOhm;
  const shortCircuitExponent = Math.min(
    700,
    (iscA * rawModel.rSeriesOhm) / thermalVoltageV,
  );
  const openCircuitExponent = Math.min(700, vocV / thermalVoltageV);
  const saturationNumeratorA =
    iscA -
    (vocV - iscA * rawModel.rSeriesOhm) / shuntAtReferenceOhm;
  const saturationDenominator =
    Math.exp(openCircuitExponent) - Math.exp(shortCircuitExponent);
  const saturationCurrentRefA = saturationNumeratorA / saturationDenominator;
  const photocurrentRefA =
    iscA +
    saturationCurrentRefA * (Math.exp(shortCircuitExponent) - 1) +
    (iscA * rawModel.rSeriesOhm) / shuntAtReferenceOhm;
  if (
    !finiteNumber(effectiveEnergyGapEv) ||
    effectiveEnergyGapEv <= 0 ||
    !finiteNumber(thermalVoltageV) ||
    thermalVoltageV <= 0 ||
    !finiteNumber(shuntAtReferenceOhm) ||
    shuntAtReferenceOhm <= 0 ||
    !finiteNumber(photocurrentRefA) ||
    photocurrentRefA <= 0 ||
    !finiteNumber(saturationCurrentRefA) ||
    saturationCurrentRefA <= 0
  ) {
    issues.push({
      code: "one-diode-derivation-failed",
      severity: "error",
      field: "oneDiode",
      message:
        "Os pontos Isc/Voc e os parâmetros PAN não produzem ILref/I0ref fisicamente válidos.",
    });
    return undefined;
  }
  rawModel.photocurrentRefA = photocurrentRefA;
  rawModel.saturationCurrentRefA = saturationCurrentRefA;
  // A presença de `d2MuTau` no PAN é o que declara um módulo de camada
  // intrínseca. É o próprio arquivo do fabricante dizendo que existe
  // recombinação a modelar, e não uma inferência pelo nome da tecnologia.
  const hasRecombination =
    finiteNumber(rawModel.recombinationParameterV) &&
    rawModel.recombinationParameterV! > 0;
  return {
    model: hasRecombination
      ? ("amorphous-recombination" as const)
      : ("crystalline-silicon" as const),
    ...(hasRecombination
      ? {
          recombinationParameterV: rawModel.recombinationParameterV!,
          builtInVoltagePerCellV: rawModel.builtInVoltagePerCellV ?? 0.9,
        }
      : {}),
    seriesResistanceOhm: rawModel.rSeriesOhm,
    shuntResistanceRefOhm: rawModel.rShuntReferenceOhm,
    shuntResistanceZeroOhm: rawModel.rShuntZeroOhm,
    shuntExponent: rawModel.rShuntExponent,
    diodeQualityFactor: rawModel.gammaReference,
    photocurrentRefA,
    saturationCurrentRefA,
    energyGapEv: effectiveEnergyGapEv,
    temperatureCoefficientDiodeQualityPercentC:
      (rawModel.muGammaPerK / rawModel.gammaReference) * 100,
    ...(rawModel.reverseCharacteristic
      ? {
          reverseCharacteristic: {
            ...rawModel.reverseCharacteristic,
          },
        }
      : {}),
  };
}

function validateModule(
  normalized: Partial<PvModule>,
  oneDiode: ModuleOneDiodeModel | undefined,
  issues: CatalogIssue[],
) {
  addMissingIssues(normalized, MODULE_REQUIRED_FIELDS, issues);
  if (!oneDiode) {
    issues.push({
      code: "missing-one-diode-model",
      severity: "error",
      field: "oneDiode",
      message:
        "O conjunto one-diode está incompleto; Rs, Rsh, Rsh(0), expoente, Gamma, células, GRef, TRef e muISC são necessários.",
    });
  }
  const { impA, iscA, vmpV, vocV, pmaxW } = normalized;
  const toleranceLow = normalized.nominalPowerToleranceLowPercent;
  const toleranceHigh = normalized.nominalPowerToleranceHighPercent;
  if ((toleranceLow === undefined) !== (toleranceHigh === undefined)) {
    issues.push({
      code: "incomplete-nominal-power-tolerance",
      severity: "error",
      field: "nominalPowerTolerance",
      message:
        "PNomTolLow e PNomTolUp devem ser informados juntos; uma faixa parcial não gera recomendação de qualidade.",
    });
  } else if (
    finiteNumber(toleranceLow) &&
    finiteNumber(toleranceHigh) &&
    (toleranceLow < -100 ||
      toleranceLow > 100 ||
      toleranceHigh < -100 ||
      toleranceHigh > 100 ||
      toleranceLow > toleranceHigh)
  ) {
    issues.push({
      code: "invalid-nominal-power-tolerance",
      severity: "error",
      field: "nominalPowerTolerance",
      message:
        "A tolerância nominal deve ser uma faixa crescente entre −100% e +100%.",
    });
  }
  if (finiteNumber(impA) && finiteNumber(iscA) && !(impA > 0 && impA <= iscA)) {
    issues.push({
      code: "invalid-current-order",
      severity: "error",
      field: "impA",
      message: "Imp deve ser positivo e menor ou igual a Isc.",
    });
  }
  if (finiteNumber(vmpV) && finiteNumber(vocV) && !(vmpV > 0 && vmpV < vocV)) {
    issues.push({
      code: "invalid-voltage-order",
      severity: "error",
      field: "vmpV",
      message: "Vmp deve ser positivo e menor que Voc.",
    });
  }
  if (
    finiteNumber(impA) &&
    finiteNumber(vmpV) &&
    finiteNumber(pmaxW) &&
    pmaxW > 0
  ) {
    const deviation = Math.abs(impA * vmpV - pmaxW) / pmaxW;
    if (deviation > 0.05) {
      issues.push({
        code: "nominal-power-mismatch",
        severity: "error",
        field: "pmaxW",
        message: "Vmp × Imp difere mais de 5% da potência nominal.",
      });
    } else if (deviation > 0.01) {
      issues.push({
        code: "nominal-power-review",
        severity: "warning",
        field: "pmaxW",
        message: "Vmp × Imp difere mais de 1% da potência nominal.",
      });
    }
  }
  if (oneDiode) {
    const invalid =
      !positiveInteger(oneDiode.cellsInSeries) ||
      oneDiode.referenceIrradianceWm2 <= 0 ||
      oneDiode.rSeriesOhm < 0 ||
      oneDiode.rShuntReferenceOhm <= 0 ||
      oneDiode.rShuntZeroOhm < oneDiode.rShuntReferenceOhm ||
      oneDiode.rShuntExponent < 0 ||
      oneDiode.gammaReference <= 0;
    if (invalid) {
      issues.push({
        code: "invalid-one-diode-model",
        severity: "error",
        field: "oneDiode",
        message: "O conjunto one-diode contém valores fisicamente inválidos.",
      });
    }
  }
}

function parseModule(
  raw: PvsystRawDocument,
  provenance: CatalogProvenance,
  baseIssues: CatalogIssue[],
): CatalogModuleRecord {
  const issues = [...baseIssues];
  addUnmodeledPhysicsIssues(raw, UNMODELED_MODULE_PHYSICS, issues);
  const manufacturer = rawTextValue(raw, ["Manufacturer"], issues, "manufacturer");
  const model = rawTextValue(raw, ["Model"], issues, "model");
  const id = componentId(
    "module",
    manufacturer,
    model,
    provenance.rawFingerprint,
  );
  const normalized: Partial<PvModule> = { id };
  const technology = rawTextValue(raw, ["Technol"], issues, "technology");
  const pmaxW = rawNumberValue(raw, ["PNom"], issues, "pmaxW");
  const nominalPowerToleranceLowPercent = rawNumberValue(
    raw,
    ["PNomTolLow"],
    issues,
    "nominalPowerToleranceLowPercent",
  );
  const nominalPowerToleranceHighPercent = rawNumberValue(
    raw,
    ["PNomTolUp"],
    issues,
    "nominalPowerToleranceHighPercent",
  );
  const vocV = rawNumberValue(raw, ["Voc"], issues, "vocV");
  const vmpV = rawNumberValue(raw, ["Vmp"], issues, "vmpV");
  const iscA = rawNumberValue(raw, ["Isc"], issues, "iscA");
  const impA = rawNumberValue(raw, ["Imp"], issues, "impA");
  const muIscMilliAmpPerK = rawNumberValue(
    raw,
    ["muISC"],
    issues,
    "alphaIsc",
  );
  const muVocMilliVoltPerK = rawNumberValue(
    raw,
    ["muVocSpec"],
    issues,
    "betaVoc",
  );
  const muVmpMilliVoltPerK = rawNumberValue(
    raw,
    ["muVmpSpec", "muVmp"],
    issues,
    "betaVmp",
  );
  const muImpMilliAmpPerK = rawNumberValue(
    raw,
    ["muImpSpec", "muImp"],
    issues,
    "alphaImp",
  );
  const gammaPmaxPercentC = rawNumberValue(
    raw,
    ["muPmpReq"],
    issues,
    "gammaPmaxPercentC",
  );
  const vmaxIec = rawNumberValue(raw, ["VMaxIEC"], issues, "VMaxIEC");
  const vmaxUl = rawNumberValue(raw, ["VMaxUL"], issues, "VMaxUL");
  const widthM = rawNumberValue(raw, ["Width"], issues, "widthM");
  const heightM = rawNumberValue(raw, ["Height"], issues, "heightM");
  const absorptionFactor = rawNumberValue(
    raw,
    ["Absorb"],
    issues,
    "absorptionFactor",
  );
  const airMassReference = rawNumberValue(
    raw,
    ["AirMassRef"],
    issues,
    "airMassReference",
  );
  const sandiaAirMassCorrectionParameter = rawNumberValue(
    raw,
    ["SandiaAMCorr"],
    issues,
    "sandiaAirMassCorrectionParameter",
  );

  assignDefined(normalized, "manufacturer", manufacturer);
  assignDefined(normalized, "model", model);
  assignDefined(normalized, "technology", technology);
  assignDefined(normalized, "pmaxW", pmaxW);
  assignDefined(
    normalized,
    "nominalPowerToleranceLowPercent",
    nominalPowerToleranceLowPercent,
  );
  assignDefined(
    normalized,
    "nominalPowerToleranceHighPercent",
    nominalPowerToleranceHighPercent,
  );
  assignDefined(normalized, "vocV", vocV);
  assignDefined(normalized, "vmpV", vmpV);
  assignDefined(normalized, "iscA", iscA);
  assignDefined(normalized, "impA", impA);
  if (finiteNumber(muIscMilliAmpPerK) && finiteNumber(iscA) && iscA !== 0) {
    normalized.alphaIscPercentC = (muIscMilliAmpPerK / 1000 / iscA) * 100;
  }
  if (finiteNumber(muVocMilliVoltPerK) && finiteNumber(vocV) && vocV !== 0) {
    normalized.betaVocPercentC = (muVocMilliVoltPerK / 1000 / vocV) * 100;
  }
  if (finiteNumber(muVmpMilliVoltPerK) && finiteNumber(vmpV) && vmpV !== 0) {
    normalized.betaVmpPercentC = (muVmpMilliVoltPerK / 1000 / vmpV) * 100;
  }
  if (finiteNumber(muImpMilliAmpPerK) && finiteNumber(impA) && impA !== 0) {
    normalized.alphaImpPercentC = (muImpMilliAmpPerK / 1000 / impA) * 100;
  }
  assignDefined(normalized, "gammaPmaxPercentC", gammaPmaxPercentC);
  assignDefined(normalized, "maxSystemVoltageV", vmaxIec ?? vmaxUl);
  assignDefined(normalized, "widthM", widthM);
  assignDefined(normalized, "heightM", heightM);
  assignDefined(normalized, "absorptionFactor", absorptionFactor);
  if (finiteNumber(airMassReference) && airMassReference > 0) {
    normalized.airMassReference = airMassReference;
  }
  if (
    finiteNumber(sandiaAirMassCorrectionParameter) &&
    sandiaAirMassCorrectionParameter >= 0
  ) {
    normalized.sandiaAirMassCorrectionParameter =
      sandiaAirMassCorrectionParameter;
  }
  if (
    (finiteNumber(airMassReference) && airMassReference <= 0) ||
    (finiteNumber(sandiaAirMassCorrectionParameter) &&
      sandiaAirMassCorrectionParameter < 0)
  ) {
    issues.push({
      code: "invalid-sandia-air-mass-reference",
      severity: "warning",
      field: "AirMassRef/SandiaAMCorr",
      message:
        "AirMassRef deve ser positivo e SandiaAMCorr não pode ser negativo; os valores inválidos foram preservados apenas no documento bruto.",
    });
  }
  if (
    finiteNumber(airMassReference) !==
    finiteNumber(sandiaAirMassCorrectionParameter)
  ) {
    issues.push({
      code: "incomplete-sandia-air-mass-reference",
      severity: "warning",
      field: "AirMassRef/SandiaAMCorr",
      message:
        "O PAN informa apenas um dos campos AirMassRef/SandiaAMCorr; a referência Sandia está incompleta e não altera a simulação.",
    });
  } else if (
    finiteNumber(airMassReference) &&
    finiteNumber(sandiaAirMassCorrectionParameter)
  ) {
    issues.push({
      code: "sandia-air-mass-reference-only",
      severity: "warning",
      field: "AirMassRef/SandiaAMCorr",
      message:
        "AirMassRef e SandiaAMCorr foram preservados como referência. Eles não contêm os coeficientes Sandia A0…A4, por isso nenhuma curva espectral foi fabricada ou aplicada.",
    });
  }
  normalized.source = normalizedSource(provenance, "pan", id);

  const cellsInSeries = rawNumberValue(raw, ["NCelS"], issues, "cellsInSeries");
  const cellsInParallel = rawNumberValue(
    raw,
    ["NCelP"],
    issues,
    "cellsInParallel",
  );
  const bypassDiodes = rawNumberValue(raw, ["NDiode"], issues, "bypassDiodes");
  const referenceIrradianceWm2 = rawNumberValue(
    raw,
    ["GRef"],
    issues,
    "referenceIrradianceWm2",
  );
  const referenceTemperatureC = rawNumberValue(
    raw,
    ["TRef"],
    issues,
    "referenceTemperatureC",
  );
  const rSeriesOhm = rawNumberValue(raw, ["RSerie"], issues, "rSeriesOhm");
  const rShuntReferenceOhm = rawNumberValue(
    raw,
    ["RShunt"],
    issues,
    "rShuntReferenceOhm",
  );
  const rShuntZeroOhm = rawNumberValue(
    raw,
    ["Rp_0"],
    issues,
    "rShuntZeroOhm",
  );
  const rShuntExponent = rawNumberValue(
    raw,
    ["Rp_Exp"],
    issues,
    "rShuntExponent",
  );
  const gammaReference = rawNumberValue(
    raw,
    ["Gamma"],
    issues,
    "gammaReference",
  );
  const muGammaPerK = rawNumberValue(
    raw,
    ["muGamma"],
    issues,
    "muGammaPerK",
  );
  const energyGapEv = rawNumberValue(raw, ["EgRef", "EGap"], issues, "energyGapEv");
  // Presente apenas em módulos de camada intrínseca. Ausente no cristalino, e
  // é essa ausência que mantém o caminho antigo intacto.
  const recombinationParameterV = rawNumberValue(
    raw,
    ["d2MuTau", "D2MuTau"],
    issues,
    "recombinationParameterV",
  );
  const builtInVoltagePerCellV = rawNumberValue(
    raw,
    ["VBi", "Vbi"],
    issues,
    "builtInVoltagePerCellV",
  );
  const reverseCharacteristic = parseModuleReverseCharacteristic(raw, issues);
  const alphaIscAperK = finiteNumber(muIscMilliAmpPerK)
    ? muIscMilliAmpPerK / 1000
    : undefined;

  let oneDiode: ModuleOneDiodeModel | undefined;
  if (
    finiteNumber(cellsInSeries) &&
    finiteNumber(referenceIrradianceWm2) &&
    finiteNumber(referenceTemperatureC) &&
    finiteNumber(alphaIscAperK) &&
    finiteNumber(rSeriesOhm) &&
    finiteNumber(rShuntReferenceOhm) &&
    finiteNumber(rShuntZeroOhm) &&
    finiteNumber(rShuntExponent) &&
    finiteNumber(gammaReference)
  ) {
    oneDiode = {
      cellsInSeries,
      referenceIrradianceWm2,
      referenceTemperatureC,
      alphaIscAperK,
      rSeriesOhm,
      rShuntReferenceOhm,
      rShuntZeroOhm,
      rShuntExponent,
      gammaReference,
    };
    if (finiteNumber(cellsInParallel)) oneDiode.cellsInParallel = cellsInParallel;
    if (finiteNumber(bypassDiodes)) oneDiode.bypassDiodes = bypassDiodes;
    if (finiteNumber(muGammaPerK)) oneDiode.muGammaPerK = muGammaPerK;
    if (reverseCharacteristic) {
      oneDiode.reverseCharacteristic = reverseCharacteristic;
    }
    if (finiteNumber(recombinationParameterV) && recombinationParameterV > 0) {
      oneDiode.recombinationParameterV = recombinationParameterV;
      if (finiteNumber(builtInVoltagePerCellV)) {
        oneDiode.builtInVoltagePerCellV = builtInVoltagePerCellV;
      }
    }
  }

  assignDefined(normalized, "cellsInSeries", cellsInSeries);
  assignDefined(normalized, "bypassDiodeCount", bypassDiodes);
  const engineOneDiode = deriveEngineOneDiode(
    normalized,
    oneDiode,
    energyGapEv,
    issues,
  );
  if (engineOneDiode) normalized.oneDiode = engineOneDiode;

  validateModule(normalized, oneDiode, issues);
  for (const [field, value] of [
    ["cellsInSeries", normalized.cellsInSeries],
    ["bypassDiodeCount", normalized.bypassDiodeCount],
  ] as const) {
    if (!positiveInteger(value)) {
      issues.push({
        code: "missing-or-invalid-module-layout",
        severity: "error",
        field,
        message: `${field} deve ser um inteiro positivo informado pela ficha PAN.`,
      });
    }
  }
  if (
    !finiteNumber(normalized.absorptionFactor) ||
    normalized.absorptionFactor <= 0 ||
    normalized.absorptionFactor > 1
  ) {
    issues.push({
      code: "missing-or-invalid-absorption-factor",
      severity: "error",
      field: "absorptionFactor",
      message: "Absorb deve ser informado entre 0 e 1 para o balanço térmico.",
    });
  }
  if (
    engineOneDiode &&
    nonEmptyString(normalized.technology) &&
    !moduleUsesOneDiode(normalized as PvModule)
  ) {
    issues.push({
      code: "unsupported-module-technology-model",
      severity: "error",
      field: "technology",
      message:
        "A tecnologia declarada não é reconhecida como silício cristalino pelo modelo one-diode atual.",
    });
  }
  const status: CatalogStatus = baseIssues.some(
    (issue) => issue.code === "unsupported-pvsyst-version",
  )
    ? "unsupported"
    : hasAllFields(normalized, MODULE_REQUIRED_FIELDS) &&
        oneDiode !== undefined &&
        engineOneDiode !== undefined &&
        positiveInteger(normalized.cellsInSeries) &&
        positiveInteger(normalized.bypassDiodeCount) &&
        finiteNumber(normalized.absorptionFactor) &&
        normalized.absorptionFactor > 0 &&
        normalized.absorptionFactor <= 1 &&
        moduleUsesOneDiode(normalized) &&
        !issues.some(
          (issue) => issue.code === "preserved-unmodeled-physical-field",
        ) &&
        !issues.some((issue) => issue.severity === "error")
      ? "ready"
      : "review";
  const fingerprint = hashText(
    stableStringify({
      kind: "module",
      rawFingerprint: provenance.rawFingerprint,
      normalized: { ...normalized, source: undefined },
      oneDiode,
    }),
  );
  return {
    id,
    kind: "module",
    revision: 1,
    fingerprint,
    status,
    issues,
    provenance,
    raw,
    normalized,
    ...(oneDiode ? { oneDiode } : {}),
  };
}

function powerToW(value: number | undefined, unit: OndPowerUnit) {
  if (!finiteNumber(value)) return undefined;
  return unit === "kw" ? value * 1000 : value;
}

function powerToKw(value: number | undefined, unit: OndPowerUnit) {
  const watts = powerToW(value, unit);
  return watts === undefined ? undefined : watts / 1000;
}

function parseEfficiencyCurve(
  raw: PvsystRawDocument,
  powerUnit: OndPowerUnit,
  issues: CatalogIssue[],
): InverterEfficiencyCurve | undefined {
  const input = rawNumberList(
    raw,
    ["ProfilPIn", "PInEff", "EffCurve_PIn", "EfficiencyCurvePIn"],
    issues,
    "efficiencyCurve.inputPower",
  );
  const output = rawNumberList(
    raw,
    ["ProfilPOut", "POutEff", "EffCurve_POut", "EfficiencyCurvePOut"],
    issues,
    "efficiencyCurve.outputPower",
  );
  const efficiencyPercent = rawNumberList(
    raw,
    ["ProfilEffic", "EfficEff", "EffCurve_Effic", "EfficiencyCurveEffic"],
    issues,
    "efficiencyCurve.efficiency",
  );
  const inputVoltageV = rawNumberValue(
    raw,
    ["VEff", "VInEff", "EffCurve_Vdc"],
    issues,
    "efficiencyCurve.inputVoltageV",
  );
  if (!input && !output && !efficiencyPercent) return undefined;
  if (!input || (!output && !efficiencyPercent)) {
    issues.push({
      code: "incomplete-efficiency-curve",
      severity: "error",
      field: "efficiencyCurve",
      message:
        "A curva reconhecida precisa de potências de entrada e de potências de saída ou eficiências.",
    });
    return undefined;
  }
  const companion = output ?? efficiencyPercent;
  if (!companion || companion.length !== input.length || input.length < 2) {
    issues.push({
      code: "invalid-efficiency-curve-length",
      severity: "error",
      field: "efficiencyCurve",
      message: "As séries da curva devem ter o mesmo tamanho e pelo menos dois pontos.",
    });
    return undefined;
  }
  if (input.length > 8) {
    issues.push({
      code: "efficiency-curve-point-limit",
      severity: "warning",
      field: "efficiencyCurve",
      message: "A curva possui mais de oito pontos; o PVsyst documenta até oito.",
    });
  }
  const points: InverterEfficiencyPoint[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const inputPowerW = powerToW(input[index], powerUnit) ?? Number.NaN;
    const outputPowerW = output
      ? (powerToW(output[index], powerUnit) ?? Number.NaN)
      : inputPowerW * ((efficiencyPercent?.[index] ?? Number.NaN) / 100);
    const efficiency = inputPowerW > 0 ? outputPowerW / inputPowerW : 0;
    if (
      !Number.isFinite(inputPowerW) ||
      !Number.isFinite(outputPowerW) ||
      inputPowerW <= 0 ||
      outputPowerW < 0 ||
      efficiency <= 0 ||
      efficiency > 1
    ) {
      issues.push({
        code: "invalid-efficiency-point",
        severity: "error",
        field: "efficiencyCurve",
        message: `O ponto ${index + 1} da curva é fisicamente inválido.`,
      });
      return undefined;
    }
    if (index > 0 && inputPowerW <= points[index - 1].inputPowerW) {
      issues.push({
        code: "unsorted-efficiency-curve",
        severity: "error",
        field: "efficiencyCurve",
        message: "As potências de entrada da curva devem ser estritamente crescentes.",
      });
      return undefined;
    }
    points.push({ inputPowerW, outputPowerW, efficiency });
  }
  return {
    ...(finiteNumber(inputVoltageV) ? { inputVoltageV } : {}),
    points,
  };
}

/**
 * Pontos `Point_n=Pentrada,Psaída` de um perfil nomeado. O caminho qualificado
 * do campo é o que separa os perfis de tensões diferentes; sem ele os pontos
 * de ProfilPIOV1 e ProfilPIOV2 seriam indistinguíveis.
 */
function sectionEfficiencyPoints(
  raw: PvsystRawDocument,
  sectionKey: string,
  powerUnit: OndPowerUnit,
) {
  const suffix = `/${sectionKey.toLowerCase()}`;
  const rows = raw.fields
    .filter(
      (field) =>
        field.path.toLowerCase().endsWith(suffix) &&
        /^point_\d+$/i.test(field.key),
    )
    .sort(
      (left, right) =>
        Number(left.key.slice(6)) - Number(right.key.slice(6)),
    );
  if (rows.length < 2) return undefined;
  const points: InverterEfficiencyPoint[] = [];
  for (const row of rows) {
    const parts = row.value.split(/[;,]/).map((token) => Number(token.trim()));
    if (parts.length < 2) return undefined;
    const inputPowerW = powerToW(parts[0], powerUnit);
    const outputPowerW = powerToW(parts[1], powerUnit);
    if (inputPowerW === undefined || outputPowerW === undefined) {
      return undefined;
    }
    // O PVsyst começa o perfil na origem; a origem não é um ponto de operação.
    if (inputPowerW <= 0) continue;
    const efficiency = outputPowerW / inputPowerW;
    if (!Number.isFinite(efficiency) || efficiency <= 0 || efficiency > 1) {
      return undefined;
    }
    if (
      points.length > 0 &&
      inputPowerW <= points[points.length - 1].inputPowerW
    ) {
      return undefined;
    }
    points.push({ inputPowerW, outputPowerW, efficiency });
  }
  return points.length >= 2 ? points : undefined;
}

/**
 * Curvas de eficiência por tensão CC declaradas no OND. Um conjunto parcial é
 * descartado por inteiro e registrado: usar duas das três tensões daria a
 * impressão de que o equipamento foi medido onde não foi.
 */
function parseVoltageEfficiencyCurves(
  raw: PvsystRawDocument,
  powerUnit: OndPowerUnit,
  issues: CatalogIssue[],
): InverterEfficiencyCurve[] | undefined {
  const voltages = rawNumberList(
    raw,
    ["VNomEff", "VNomEffic"],
    issues,
    "efficiencyCurves.inputVoltageV",
  );
  if (!voltages || voltages.length < 2) return undefined;
  if (voltages.length > 3) {
    issues.push({
      code: "unsupported-voltage-efficiency-curve-count",
      severity: "error",
      field: "efficiencyCurves",
      message: `O arquivo declara ${voltages.length} tensões de eficiência; o formato OND suportado admite no máximo três.`,
    });
    return undefined;
  }
  const curves: InverterEfficiencyCurve[] = [];
  for (let index = 0; index < voltages.length; index += 1) {
    const sectionKey = `ProfilPIOV${index + 1}`;
    const points = sectionEfficiencyPoints(raw, sectionKey, powerUnit);
    if (!points) {
      issues.push({
        code: "incomplete-voltage-efficiency-curves",
        severity: "warning",
        field: "efficiencyCurves",
        message: `O arquivo declara ${voltages.length} tensões de eficiência, mas o perfil ${sectionKey} não pôde ser lido; as curvas por tensão foram descartadas.`,
      });
      return undefined;
    }
    curves.push({ inputVoltageV: voltages[index], points });
  }
  return curves.length >= 2 ? curves : undefined;
}

function validateInverter(
  normalized: Partial<Inverter>,
  operatingModel: InverterOperatingModel,
  issues: CatalogIssue[],
) {
  addMissingIssues(normalized, INVERTER_REQUIRED_FIELDS, issues);
  if (!finiteNumber(operatingModel.startPowerW)) {
    issues.push({
      code: "missing-start-power",
      severity: "error",
      field: "operatingModel.startPowerW",
      message: "PSeuil/Pthresh não foi encontrado; nenhum limiar foi presumido.",
    });
  } else if (operatingModel.startPowerW < 0) {
    issues.push({
      code: "invalid-start-power",
      severity: "error",
      field: "operatingModel.startPowerW",
      message: "PSeuil/Pthresh não pode ser negativo.",
    });
  }
  if (
    !operatingModel.efficiencyCurve &&
    !operatingModel.voltageEfficiencyCurves
  ) {
    issues.push({
      code: "missing-efficiency-curve",
      severity: "error",
      field: "operatingModel.efficiencyCurve",
      message: "Nenhuma curva explícita reconhecida foi encontrada.",
    });
  }
  const { mpptMinVoltageV, mpptMaxVoltageV, maxDcVoltageV } = normalized;
  if (
    finiteNumber(mpptMinVoltageV) &&
    finiteNumber(mpptMaxVoltageV) &&
    !(mpptMinVoltageV > 0 && mpptMinVoltageV < mpptMaxVoltageV)
  ) {
    issues.push({
      code: "invalid-mppt-window",
      severity: "error",
      field: "mpptMinVoltageV",
      message: "A janela MPPT deve ter limites positivos e crescentes.",
    });
  }
  if (
    finiteNumber(mpptMaxVoltageV) &&
    finiteNumber(maxDcVoltageV) &&
    mpptMaxVoltageV > maxDcVoltageV
  ) {
    issues.push({
      code: "mppt-above-absolute-voltage",
      severity: "error",
      field: "mpptMaxVoltageV",
      message: "A tensão MPPT máxima excede a tensão CC absoluta.",
    });
  }
  if (
    finiteNumber(normalized.minimumVoltageForNominalPowerV) &&
    finiteNumber(mpptMinVoltageV) &&
    finiteNumber(mpptMaxVoltageV) &&
    (normalized.minimumVoltageForNominalPowerV < mpptMinVoltageV ||
      normalized.minimumVoltageForNominalPowerV > mpptMaxVoltageV)
  ) {
    issues.push({
      code: "nominal-power-voltage-outside-mppt-window",
      severity: "error",
      field: "minimumVoltageForNominalPowerV",
      message:
        "VMpp_PMax deve permanecer dentro da janela MPPT para representar um limite de corrente válido.",
    });
  }
  for (const key of ["nominalEfficiencyPercent", "maxEfficiencyPercent"] as const) {
    const value = normalized[key];
    if (finiteNumber(value) && !(value > 0 && value <= 100)) {
      issues.push({
        code: "invalid-efficiency",
        severity: "error",
        field: key,
        message: `${key} deve estar entre 0 e 100%.`,
      });
    }
  }
  for (const key of ["mpptCount", "inputPortsPerMppt"] as const) {
    if (normalized[key] !== undefined && !positiveInteger(normalized[key])) {
      issues.push({
        code: "invalid-positive-integer",
        severity: "error",
        field: key,
        message: `${key} deve ser um inteiro positivo.`,
      });
    }
  }
  for (const key of [
    "nominalAcKw",
    "maxDcPowerKw",
    "maxDcVoltageV",
    "maxInputCurrentPerMpptA",
    "maxShortCircuitCurrentPerMpptA",
    "minimumVoltageForNominalPowerV",
    "maximumDcInputCurrentA",
  ] as const) {
    const value = normalized[key];
    if (finiteNumber(value) && value <= 0) {
      issues.push({
        code: "invalid-positive-value",
        severity: "error",
        field: key,
        message: `${key} deve ser positivo.`,
      });
    }
  }
}

function parseInverter(
  raw: PvsystRawDocument,
  provenance: CatalogProvenance,
  baseIssues: CatalogIssue[],
  powerUnit: OndPowerUnit,
): CatalogInverterRecord {
  const issues = [...baseIssues];
  addUnmodeledPhysicsIssues(raw, UNMODELED_INVERTER_PHYSICS, issues);
  const manufacturer = rawTextValue(raw, ["Manufacturer"], issues, "manufacturer");
  const model = rawTextValue(raw, ["Model"], issues, "model");
  const id = componentId(
    "inverter",
    manufacturer,
    model,
    provenance.rawFingerprint,
  );
  const normalized: Partial<Inverter> = { id };
  const topology = rawTextValue(raw, ["MonoTri"], issues, "topology");
  const nominalAcRaw = rawNumberValue(
    raw,
    ["PNomConv", "PNomAC"],
    issues,
    "nominalAcPower",
  );
  const maximumAcRaw = rawNumberValue(
    raw,
    ["PMaxOUT"],
    issues,
    "maximumAcPower",
  );
  const maximumDcRaw = rawNumberValue(
    raw,
    ["PMaxPV", "PMaxDC"],
    issues,
    "maxDcPower",
  );
  const maxDcVoltageV = rawNumberValue(
    raw,
    ["VAbsMax"],
    issues,
    "maxDcVoltageV",
  );
  const mpptMinVoltageV = rawNumberValue(
    raw,
    ["VMppMin"],
    issues,
    "mpptMinVoltageV",
  );
  const mpptMaxVoltageV = rawNumberValue(
    raw,
    ["VMPPMax"],
    issues,
    "mpptMaxVoltageV",
  );
  const mpptCount = rawNumberValue(
    raw,
    ["NbMPPT", "NbMPPTInputs"],
    issues,
    "mpptCount",
  );
  const inputPortsPerMppt = rawNumberValue(
    raw,
    ["NbInputsPerMPPT", "InputPortsPerMPPT"],
    issues,
    "inputPortsPerMppt",
  );
  const maxInputCurrentPerMpptA = rawNumberValue(
    raw,
    ["IMax_InMPPT", "IMaxInMPPT"],
    issues,
    "maxInputCurrentPerMpptA",
  );
  const minimumVoltageForNominalPowerV = rawNumberValue(
    raw,
    ["VMpp_PMax"],
    issues,
    "minimumVoltageForNominalPowerV",
  );
  const maximumDcInputCurrentA = rawNumberValue(
    raw,
    ["IdcMax"],
    issues,
    "maximumDcInputCurrentA",
  );
  const maxShortCircuitCurrentPerMpptA = rawNumberValue(
    raw,
    ["IMaxSCInMPPT", "IMaxShortCircuitPerMPPT"],
    issues,
    "maxShortCircuitCurrentPerMpptA",
  );
  const nominalEfficiencyPercent = rawNumberValue(
    raw,
    ["EfficNom"],
    issues,
    "nominalEfficiencyPercent",
  );
  const maxEfficiencyPercent = rawNumberValue(
    raw,
    ["EfficMax"],
    issues,
    "maxEfficiencyPercent",
  );
  const startPowerRaw = rawNumberValue(
    raw,
    ["PSeuil", "Pthresh"],
    issues,
    "startPower",
  );
  const mpptBehaviorRaw = rawTextValue(
    raw,
    ["CompVMax", "CompVMPP"],
    issues,
    "mpptWindowMode",
  );
  const overloadBehaviorRaw = rawTextValue(
    raw,
    ["CompPMax"],
    issues,
    "overloadMode",
  );
  const operatingModeRaw = rawTextValue(
    raw,
    ["ModeOper"],
    issues,
    "operatingMode",
  );
  const fixedOperatingVoltageV = rawNumberValue(
    raw,
    ["VOperFix", "VFix"],
    issues,
    "fixedOperatingVoltageV",
  );
  const standbyPowerRaw = rawNumberValue(
    raw,
    ["Paux", "PAux", "PCons", "PConsOper"],
    issues,
    "standbyPower",
  );
  const nightPowerRaw = rawNumberValue(
    raw,
    ["PNight", "PConsNight", "Pnight"],
    issues,
    "nightPower",
  );
  const mpptWindowMode = /^cut/i.test(mpptBehaviorRaw ?? "")
    ? "cut" as const
    : mpptBehaviorRaw
      ? "limit" as const
      : undefined;
  const overloadMode = /morn|even/i.test(overloadBehaviorRaw ?? "")
    ? "cut-until-morning" as const
    : /^cut/i.test(overloadBehaviorRaw ?? "")
      ? "cut" as const
      : overloadBehaviorRaw
        ? "limit" as const
        : undefined;
  const nominalAcPowerW = powerToW(nominalAcRaw, powerUnit);
  const maximumAcPowerW = powerToW(maximumAcRaw, powerUnit);
  const startPowerW = powerToW(startPowerRaw, powerUnit);
  const nominalDcPowerW =
    finiteNumber(nominalAcPowerW) &&
    nominalAcPowerW > 0 &&
    finiteNumber(nominalEfficiencyPercent) &&
    nominalEfficiencyPercent > 0
      ? nominalAcPowerW / (nominalEfficiencyPercent / 100)
      : undefined;
  const currentFromMinimumVoltagePerMpptA =
    finiteNumber(nominalDcPowerW) &&
    finiteNumber(minimumVoltageForNominalPowerV) &&
    minimumVoltageForNominalPowerV > 0 &&
    positiveInteger(mpptCount)
      ? nominalDcPowerW / minimumVoltageForNominalPowerV / mpptCount
      : undefined;
  const currentFromGlobalLimitPerMpptA =
    finiteNumber(maximumDcInputCurrentA) &&
    maximumDcInputCurrentA > 0 &&
    positiveInteger(mpptCount)
      ? maximumDcInputCurrentA / mpptCount
      : undefined;
  const derivedCurrentLimits = [
    currentFromMinimumVoltagePerMpptA,
    currentFromGlobalLimitPerMpptA,
  ].filter(finiteNumber);
  const fallbackMaxInputCurrentPerMpptA = derivedCurrentLimits.length
    ? Math.min(...derivedCurrentLimits)
    : undefined;
  const resolvedMaxInputCurrentPerMpptA =
    finiteNumber(maxInputCurrentPerMpptA) && maxInputCurrentPerMpptA > 0
      ? maxInputCurrentPerMpptA
      : fallbackMaxInputCurrentPerMpptA ?? maxInputCurrentPerMpptA;
  if (
    finiteNumber(maxInputCurrentPerMpptA) &&
    maxInputCurrentPerMpptA > 0 &&
    finiteNumber(currentFromMinimumVoltagePerMpptA) &&
    Math.abs(
      maxInputCurrentPerMpptA - currentFromMinimumVoltagePerMpptA,
    ) /
      Math.min(
        maxInputCurrentPerMpptA,
        currentFromMinimumVoltagePerMpptA,
      ) >
      0.05
  ) {
    issues.push({
      code: "inverter-current-limit-disagreement",
      severity: "warning",
      field: "VMpp_PMax",
      message:
        `IMax_InMPPT (${maxInputCurrentPerMpptA.toFixed(2)} A) e VMpp_PMax ` +
        `(${currentFromMinimumVoltagePerMpptA.toFixed(2)} A por MPPT) diferem mais de 5%; o motor usa o menor limite.`,
    });
  }

  assignDefined(normalized, "manufacturer", manufacturer);
  assignDefined(normalized, "model", model);
  assignDefined(normalized, "topology", topology);
  assignDefined(normalized, "nominalAcKw", powerToKw(nominalAcRaw, powerUnit));
  assignDefined(normalized, "maxDcPowerKw", powerToKw(maximumDcRaw, powerUnit));
  assignDefined(normalized, "maxDcVoltageV", maxDcVoltageV);
  assignDefined(normalized, "mpptMinVoltageV", mpptMinVoltageV);
  assignDefined(normalized, "mpptMaxVoltageV", mpptMaxVoltageV);
  assignDefined(normalized, "mpptCount", mpptCount);
  assignDefined(normalized, "inputPortsPerMppt", inputPortsPerMppt);
  assignDefined(
    normalized,
    "maxInputCurrentPerMpptA",
    resolvedMaxInputCurrentPerMpptA,
  );
  assignDefined(
    normalized,
    "minimumVoltageForNominalPowerV",
    minimumVoltageForNominalPowerV,
  );
  if (maximumDcInputCurrentA !== 0) {
    assignDefined(
      normalized,
      "maximumDcInputCurrentA",
      maximumDcInputCurrentA,
    );
  }
  assignDefined(
    normalized,
    "maxShortCircuitCurrentPerMpptA",
    maxShortCircuitCurrentPerMpptA,
  );
  assignDefined(normalized, "nominalEfficiencyPercent", nominalEfficiencyPercent);
  assignDefined(normalized, "maxEfficiencyPercent", maxEfficiencyPercent);
  assignDefined(normalized, "maximumAcPowerKw", powerToKw(maximumAcRaw, powerUnit));
  assignDefined(normalized, "mpptWindowMode", mpptWindowMode);
  assignDefined(normalized, "overloadMode", overloadMode);
  if (/fix/i.test(operatingModeRaw ?? "")) {
    assignDefined(normalized, "fixedOperatingVoltageV", fixedOperatingVoltageV);
  }
  assignDefined(normalized, "standbyPowerKw", powerToKw(standbyPowerRaw, powerUnit));
  assignDefined(normalized, "nightPowerKw", powerToKw(nightPowerRaw, powerUnit));
  normalized.source = normalizedSource(provenance, "ond", id);

  const efficiencyCurve = parseEfficiencyCurve(raw, powerUnit, issues);
  const voltageEfficiencyCurves = parseVoltageEfficiencyCurves(
    raw,
    powerUnit,
    issues,
  );
  const effectiveMaxInputCurrentPerMpptA =
    inverterEffectiveMaxInputCurrentPerMpptA(normalized as Inverter);
  const operatingModel: InverterOperatingModel = {
    powerUnit,
    ...(nominalAcPowerW !== undefined ? { nominalAcPowerW } : {}),
    ...(maximumAcPowerW !== undefined ? { maximumAcPowerW } : {}),
    ...(startPowerW !== undefined ? { startPowerW } : {}),
    ...(mpptWindowMode ? { mpptWindowMode } : {}),
    ...(overloadMode ? { overloadMode } : {}),
    ...(fixedOperatingVoltageV !== undefined ? { fixedOperatingVoltageV } : {}),
    ...(minimumVoltageForNominalPowerV !== undefined
      ? { minimumVoltageForNominalPowerV }
      : {}),
    ...(maximumDcInputCurrentA !== undefined && maximumDcInputCurrentA > 0
      ? { maximumDcInputCurrentA }
      : {}),
    ...(finiteNumber(effectiveMaxInputCurrentPerMpptA)
      ? { effectiveMaxInputCurrentPerMpptA }
      : {}),
    ...(powerToW(standbyPowerRaw, powerUnit) !== undefined
      ? { standbyPowerW: powerToW(standbyPowerRaw, powerUnit) }
      : {}),
    ...(powerToW(nightPowerRaw, powerUnit) !== undefined
      ? { nightPowerW: powerToW(nightPowerRaw, powerUnit) }
      : {}),
    ...(efficiencyCurve ? { efficiencyCurve } : {}),
    ...(voltageEfficiencyCurves
      ? { voltageEfficiencyCurves }
      : {}),
  };

  if (startPowerW !== undefined) normalized.thresholdPowerKw = startPowerW / 1000;
  if (efficiencyCurve && nominalDcPowerW !== undefined) {
    normalized.efficiencyCurve = efficiencyCurve.points.map((point) => ({
      inputPowerFraction: point.inputPowerW / nominalDcPowerW,
      efficiencyPercent: point.efficiency * 100,
    }));
    if (finiteNumber(efficiencyCurve.inputVoltageV)) {
      normalized.nominalDcVoltageV = efficiencyCurve.inputVoltageV;
    }
  }
  if (voltageEfficiencyCurves && nominalDcPowerW !== undefined) {
    normalized.efficiencyCurves = voltageEfficiencyCurves.map((curve) => ({
      inputVoltageV: curve.inputVoltageV!,
      points: curve.points.map((point) => ({
        inputPowerFraction: point.inputPowerW / nominalDcPowerW,
        efficiencyPercent: point.efficiency * 100,
      })),
    }));
  }
  const thermalTemperatures = [
    rawNumberValue(raw, ["TPMax"], issues, "thermalDerating.TPMax"),
    rawNumberValue(raw, ["TPNom"], issues, "thermalDerating.TPNom"),
    rawNumberValue(raw, ["TPLim1"], issues, "thermalDerating.TPLim1"),
    rawNumberValue(raw, ["TPLimAbs"], issues, "thermalDerating.TPLimAbs"),
  ];
  const thermalPowersKw = [
    powerToKw(maximumAcRaw ?? nominalAcRaw, powerUnit),
    powerToKw(nominalAcRaw, powerUnit),
    powerToKw(
      rawNumberValue(raw, ["PLim1"], issues, "thermalDerating.PLim1"),
      powerUnit,
    ),
    powerToKw(
      rawNumberValue(raw, ["PLimAbs"], issues, "thermalDerating.PLimAbs"),
      powerUnit,
    ),
  ];
  const maximumAcPowerKw = powerToKw(maximumAcRaw ?? nominalAcRaw, powerUnit);
  const thermalDeratingCurve = thermalTemperatures
    .map((ambientTemperatureC, index) => ({
      ambientTemperatureC,
      maximumAcPowerFraction:
        thermalPowersKw[index] !== undefined && maximumAcPowerKw
          ? thermalPowersKw[index]! / maximumAcPowerKw
          : undefined,
    }))
    .filter(
      (point): point is { ambientTemperatureC: number; maximumAcPowerFraction: number } =>
        point.ambientTemperatureC !== undefined &&
        point.maximumAcPowerFraction !== undefined,
    )
    .sort((left, right) => left.ambientTemperatureC - right.ambientTemperatureC)
    .filter(
      (point, index, points) =>
        index === 0 || point.ambientTemperatureC !== points[index - 1].ambientTemperatureC,
    );
  if (thermalDeratingCurve.length >= 2) {
    normalized.thermalDeratingCurve = thermalDeratingCurve;
  }

  validateInverter(normalized, operatingModel, issues);
  const status: CatalogStatus = baseIssues.some(
    (issue) => issue.code === "unsupported-pvsyst-version",
  )
    ? "unsupported"
    : hasAllFields(normalized, INVERTER_REQUIRED_FIELDS) &&
        finiteNumber(operatingModel.startPowerW) &&
        (operatingModel.efficiencyCurve !== undefined ||
          operatingModel.voltageEfficiencyCurves !== undefined) &&
        inverterPowerModel(normalized) !== "nominal-polynomial" &&
        !issues.some(
          (issue) => issue.code === "preserved-unmodeled-physical-field",
        ) &&
        !issues.some((issue) => issue.severity === "error")
      ? "ready"
      : "review";
  const fingerprint = hashText(
    stableStringify({
      kind: "inverter",
      rawFingerprint: provenance.rawFingerprint,
      normalized: { ...normalized, source: undefined },
      operatingModel,
    }),
  );
  return {
    id,
    kind: "inverter",
    revision: 1,
    fingerprint,
    status,
    issues,
    provenance,
    raw,
    normalized,
    operatingModel,
  };
}

type ParsedPvsystVersion = {
  major: number;
  minor: number;
  patch: number | null;
};

function parsePvsystVersion(version: string | undefined): ParsedPvsystVersion | null {
  if (!version) return null;
  const match = version.trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+][0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] === undefined ? null : Number(match[3]);
  return Number.isSafeInteger(major) &&
    Number.isSafeInteger(minor) &&
    (patch === null || Number.isSafeInteger(patch))
    ? { major, minor, patch }
    : null;
}

function pvsystVersionAtLeast(
  version: ParsedPvsystVersion,
  major: number,
  minor: number,
) {
  return version.major > major || (version.major === major && version.minor >= minor);
}

function pvsystVersionIssues(version: string | undefined): CatalogIssue[] {
  if (!version) {
    return [
      {
        code: "missing-pvsyst-version",
        severity: "error",
        field: "Version",
        message: "Version não foi encontrada; o perfil de compatibilidade precisa de revisão.",
      },
    ];
  }
  const parsedVersion = parsePvsystVersion(version);
  if (!parsedVersion) {
    return [
      {
        code: "invalid-pvsyst-version",
        severity: "error",
        field: "Version",
        message: "Version não contém um número reconhecível.",
      },
    ];
  }
  if (!pvsystVersionAtLeast(parsedVersion, 6, 40)) {
    return [
      {
        code: "unsupported-pvsyst-version",
        severity: "error",
        field: "Version",
        message: "Versões anteriores à 6.40 usavam formato binário e não são suportadas.",
      },
    ];
  }
  return [];
}

export function parsePvsystComponentText(
  text: string,
  options: ParsePvsystComponentOptions,
): CatalogEquipmentRecord {
  if (!nonEmptyString(options.fileName)) {
    throw new PvsystParseError(
      "missing-file-name",
      "Informe o nome original do arquivo PAN/OND.",
    );
  }
  const raw = parseRawDocument(text);
  const preliminaryIssues: CatalogIssue[] = [];
  const version = rawTextValue(raw, ["Version"], preliminaryIssues, "Version");
  preliminaryIssues.push(...pvsystVersionIssues(version));
  const parsedVersion = parsePvsystVersion(version);
  const usesUtf8 = parsedVersion ? pvsystVersionAtLeast(parsedVersion, 6, 80) : false;
  const encoding =
    options.encoding ??
    (usesUtf8
      ? "utf-8"
      : parsedVersion
        ? "legacy-unknown"
        : "unknown");
  if (
    usesUtf8 &&
    encoding.toLowerCase() !== "utf-8" &&
    encoding.toLowerCase() !== "utf8"
  ) {
    preliminaryIssues.push({
      code: "unexpected-encoding",
      severity: "warning",
      field: "encoding",
      message: "PVsyst 6.80 ou posterior normalmente usa UTF-8; confirme o encoding informado.",
    });
  }

  const extension = options.fileName.split(".").at(-1)?.toLowerCase();
  const expectedExtension = raw.rootObject === "pvModule" ? "pan" : "ond";
  if (extension !== expectedExtension) {
    preliminaryIssues.push({
      code: "file-extension-mismatch",
      severity: "warning",
      field: "fileName",
      message: `O conteúdo é ${expectedExtension.toUpperCase()}, mas a extensão do arquivo não corresponde.`,
    });
  }

  const rawFingerprint = hashText(text);
  const powerUnit = options.ondPowerUnit ?? "kw";
  if (raw.rootObject === "pvInverter" && options.ondPowerUnit === undefined) {
    preliminaryIssues.push({
      code: "ond-power-unit-confirmation",
      severity: "warning",
      field: "ondPowerUnit",
      message:
        "As potências OND foram interpretadas em kW por padrão. Confirme explicitamente kW ou W antes do uso.",
    });
  }
  const provenance: CatalogProvenance = {
    sourceFormat: raw.rootObject === "pvModule" ? "pvsyst-pan" : "pvsyst-ond",
    fileName: options.fileName,
    pvsystVersion: version ?? null,
    encoding,
    importedAt: options.importedAt ?? new Date().toISOString(),
    parserVersion: EQUIPMENT_PARSER_VERSION,
    rawFingerprint,
    ...(raw.rootObject === "pvInverter" ? { ondPowerUnit: powerUnit } : {}),
    sourceMetadata: {
      fileName: options.fileName,
      pvsystVersion: version ?? null,
      encoding,
      rawFingerprint,
      rootObject: raw.declaredRootObject,
      ...(raw.rootObject === "pvInverter" ? { ondPowerUnit: powerUnit } : {}),
    },
  };
  return raw.rootObject === "pvModule"
    ? parseModule(raw, provenance, preliminaryIssues)
    : parseInverter(raw, provenance, preliminaryIssues, powerUnit);
}

function isCompletePvModule(value: Partial<PvModule>): value is PvModule {
  return hasAllFields(value, MODULE_REQUIRED_FIELDS) && nonEmptyString(value.id);
}

function isCompleteInverter(value: Partial<Inverter>): value is Inverter {
  return hasAllFields(value, INVERTER_REQUIRED_FIELDS) && nonEmptyString(value.id);
}

export function isUsableModuleRecord(
  record: CatalogEquipmentRecord,
): record is UsableModuleRecord {
  return (
    record.kind === "module" &&
    record.status === "ready" &&
    isCompletePvModule(record.normalized) &&
    (record.provenance.sourceFormat === "builtin" ||
      moduleUsesOneDiode(record.normalized))
  );
}

export function isUsableInverterRecord(
  record: CatalogEquipmentRecord,
): record is UsableInverterRecord {
  return (
    record.kind === "inverter" &&
    record.status === "ready" &&
    isCompleteInverter(record.normalized) &&
    (record.provenance.sourceFormat === "builtin" ||
      inverterPowerModel(record.normalized) !== "nominal-polynomial")
  );
}

function builtinProvenance(kind: "module" | "inverter", id: string) {
  const rawFingerprint = hashText(`builtin:${kind}:${id}`);
  return {
    sourceFormat: "builtin" as const,
    fileName: `electrical.ts#${id}`,
    pvsystVersion: null,
    encoding: "typescript",
    importedAt: "bundled",
    parserVersion: EQUIPMENT_PARSER_VERSION,
    rawFingerprint,
    sourceMetadata: {
      source: "app/electrical.ts",
      kind,
      id,
      rawFingerprint,
    },
  };
}

const BUILTIN_MODULE_RECORDS: UsableModuleRecord[] = MODULE_CATALOG.map(
  (normalized) => ({
    id: normalized.id,
    kind: "module",
    revision: 1,
    fingerprint: hashText(stableStringify({ kind: "module", normalized })),
    status: "ready",
    issues: [],
    provenance: builtinProvenance("module", normalized.id),
    raw: null,
    normalized,
  }),
);

const BUILTIN_INVERTER_RECORDS: UsableInverterRecord[] = INVERTER_CATALOG.map(
  (normalized) => ({
    id: normalized.id,
    kind: "inverter",
    revision: 1,
    fingerprint: hashText(stableStringify({ kind: "inverter", normalized })),
    status: "ready",
    issues: [],
    provenance: builtinProvenance("inverter", normalized.id),
    raw: null,
    normalized,
    operatingModel: { powerUnit: "kw" },
  }),
);

function isCatalogIssue(value: unknown): value is CatalogIssue {
  const source = recordValue(value);
  return (
    source !== null &&
    nonEmptyString(source.code) &&
    (source.severity === "warning" || source.severity === "error") &&
    nonEmptyString(source.message)
  );
}

function normalizeStoredRecord(value: unknown): CatalogEquipmentRecord | null {
  const source = recordValue(value);
  if (!source) return null;
  if (source.kind !== "module" && source.kind !== "inverter") return null;
  if (!nonEmptyString(source.id) || !nonEmptyString(source.fingerprint)) return null;
  if (
    source.status !== "ready" &&
    source.status !== "review" &&
    source.status !== "unsupported"
  ) {
    return null;
  }
  const provenance = recordValue(source.provenance);
  const normalized = recordValue(source.normalized);
  if (!provenance || !normalized || !nonEmptyString(provenance.sourceFormat)) {
    return null;
  }
  const revision = positiveInteger(source.revision) ? source.revision : 1;
  const issues = Array.isArray(source.issues)
    ? source.issues.filter(isCatalogIssue)
    : [];
  const inmetroVerifications = Array.isArray(source.inmetroVerifications)
    ? source.inmetroVerifications.filter(isInmetroEquipmentEvidence).slice(-20)
    : [];
  return {
    ...(source as unknown as CatalogEquipmentRecord),
    revision,
    issues,
    inmetroVerifications,
  };
}

export function latestInmetroEquipmentEvidence(
  record: Pick<CatalogEquipmentRecord, "inmetroVerifications">,
) {
  return [...(record.inmetroVerifications ?? [])]
    .filter(isInmetroEquipmentEvidence)
    .sort((left, right) => Date.parse(right.recordedAt) - Date.parse(left.recordedAt))[0] ?? null;
}

export function appendInmetroVerificationToRecord(
  record: CatalogEquipmentRecord,
  verification: InmetroLookupResult,
): CatalogEquipmentRecord {
  // O programa do Inmetro consultado por esta versao cobre os equipamentos
  // fotovoltaicos PAN/OND. Bateria e transformador nao devem receber uma
  // evidencia com o tipo incorreto apenas por compartilharem o catalogo.
  if (record.kind !== "module" && record.kind !== "inverter") return record;
  const manufacturer = typeof record.normalized.manufacturer === "string"
    ? record.normalized.manufacturer
    : "";
  const model = typeof record.normalized.model === "string"
    ? record.normalized.model
    : "";
  const evidence = createInmetroEquipmentEvidence({
    equipmentKind: record.kind,
    equipmentId: record.id,
    equipmentRevisionKey: equipmentRecordRevisionKey(record),
    equipmentFingerprint: record.fingerprint,
    manufacturer,
    model,
    verification,
  });
  const history = [...(record.inmetroVerifications ?? []), evidence];
  const unique = new Map<string, InmetroEquipmentEvidence>();
  for (const item of history.filter(isInmetroEquipmentEvidence)) {
    unique.set(`${item.verification.registrationNumber}:${item.recordedAt}`, item);
  }
  return {
    ...record,
    inmetroVerifications: [...unique.values()]
      .sort((left, right) => Date.parse(left.recordedAt) - Date.parse(right.recordedAt))
      .slice(-20),
  };
}

export function equipmentRecordMatchesElectricalConfiguration(
  record: CatalogEquipmentRecord,
  configuration: ElectricalConfiguration,
) {
  const selectedId = record.kind === "module"
    ? configuration.moduleId
    : configuration.inverterId;
  if (selectedId !== record.id && selectedId !== record.normalized.id) return false;
  if (record.provenance.sourceFormat === "builtin") return true;
  const snapshot = record.kind === "module"
    ? configuration.moduleSnapshot
    : configuration.inverterSnapshot;
  const revisionId = record.kind === "module"
    ? configuration.moduleRevisionId
    : configuration.inverterRevisionId;
  return (
    snapshot?.source?.checksum === record.provenance.rawFingerprint ||
    snapshot?.source?.revisionId === equipmentRecordRevisionKey(record) ||
    revisionId === equipmentRecordRevisionKey(record) ||
    revisionId === record.provenance.rawFingerprint
  );
}

export function normalizeEquipmentLibrary(value: unknown): EquipmentLibrary {
  const source = recordValue(value);
  if (!source || source.schemaVersion !== EQUIPMENT_LIBRARY_SCHEMA_VERSION) {
    return {
      schemaVersion: EQUIPMENT_LIBRARY_SCHEMA_VERSION,
      records: [],
      updatedAt: null,
    };
  }
  const candidates = Array.isArray(source.records) ? source.records : [];
  const byRevisionKey = new Map<string, CatalogEquipmentRecord>();
  for (const candidate of candidates) {
    const record = normalizeStoredRecord(candidate);
    if (!record) continue;
    const revisionKey = equipmentRecordRevisionKey(record);
    const current = byRevisionKey.get(revisionKey);
    if (!current || record.revision > current.revision) {
      byRevisionKey.set(revisionKey, record);
    }
  }
  return {
    schemaVersion: EQUIPMENT_LIBRARY_SCHEMA_VERSION,
    records: [...byRevisionKey.values()],
    updatedAt: nonEmptyString(source.updatedAt) ? source.updatedAt : null,
  };
}

function nextUpdatedAt(records: CatalogEquipmentRecord[]) {
  const importedTimes = records
    .map((record) => record.provenance.importedAt)
    .filter(nonEmptyString)
    .sort();
  return importedTimes.at(-1) ?? new Date().toISOString();
}

export function mergeEquipmentLibrary(
  library: unknown,
  records: CatalogEquipmentRecord | CatalogEquipmentRecord[],
): EquipmentLibrary {
  const normalizedLibrary = normalizeEquipmentLibrary(library);
  const merged = new Map(
    normalizedLibrary.records.map(
      (record) => [equipmentRecordRevisionKey(record), record] as const,
    ),
  );
  for (const candidate of Array.isArray(records) ? records : [records]) {
    const record = normalizeStoredRecord(candidate);
    if (!record) continue;
    const revisionKey = equipmentRecordRevisionKey(record);
    if (merged.has(revisionKey)) continue;
    const highestRevision = [...merged.values()]
      .filter((existing) => existing.id === record.id)
      .reduce((highest, existing) => Math.max(highest, existing.revision), 0);
    merged.set(revisionKey, {
      ...record,
      revision:
        highestRevision > 0
          ? Math.max(record.revision, highestRevision + 1)
          : Math.max(1, record.revision),
    });
  }
  const mergedRecords = [...merged.values()];
  return {
    schemaVersion: EQUIPMENT_LIBRARY_SCHEMA_VERSION,
    records: mergedRecords,
    updatedAt: nextUpdatedAt(mergedRecords),
  };
}

export function replaceEquipmentLibraryRecord(
  library: unknown,
  candidate: CatalogEquipmentRecord,
): EquipmentLibrary {
  const normalizedLibrary = normalizeEquipmentLibrary(library);
  const record = normalizeStoredRecord(candidate);
  if (!record) return normalizedLibrary;
  const revisionKey = equipmentRecordRevisionKey(record);
  const records = normalizedLibrary.records.filter(
    (item) => equipmentRecordRevisionKey(item) !== revisionKey,
  );
  records.push(record);
  return {
    schemaVersion: EQUIPMENT_LIBRARY_SCHEMA_VERSION,
    records,
    updatedAt: new Date().toISOString(),
  };
}

function compareRevisionNewestFirst(
  left: CatalogEquipmentRecord,
  right: CatalogEquipmentRecord,
) {
  return (
    right.revision - left.revision ||
    right.provenance.importedAt.localeCompare(left.provenance.importedAt) ||
    right.fingerprint.localeCompare(left.fingerprint)
  );
}

/** Histórico completo de um equipamento, da revisão mais nova para a mais antiga. */
export function getEquipmentRevisionRecords(
  library: EquipmentLibrary,
  equipmentId: string,
): CatalogEquipmentRecord[] {
  return normalizeEquipmentLibrary(library).records
    .filter((record) => record.id === equipmentId)
    .sort(compareRevisionNewestFirst);
}

/** Uma revisão mais recente por identidade; o histórico permanece em library.records. */
export function getLatestEquipmentRecords(
  library: EquipmentLibrary,
): CatalogEquipmentRecord[] {
  const latest = new Map<string, CatalogEquipmentRecord>();
  for (const record of normalizeEquipmentLibrary(library).records) {
    const current = latest.get(record.id);
    if (!current || compareRevisionNewestFirst(record, current) < 0) {
      latest.set(record.id, record);
    }
  }
  return [...latest.values()];
}

function sortRecords<T extends UsableModuleRecord | UsableInverterRecord>(
  records: T[],
) {
  return records.sort(
    (left, right) =>
      left.normalized.manufacturer.localeCompare(right.normalized.manufacturer) ||
      left.normalized.model.localeCompare(right.normalized.model),
  );
}

export function getModuleCatalogRecords(
  library: EquipmentLibrary,
): UsableModuleRecord[] {
  const records = new Map<string, UsableModuleRecord>(
    BUILTIN_MODULE_RECORDS.map((record) => [record.normalized.id, record]),
  );
  const latestUsable = new Map<string, UsableModuleRecord>();
  const revisions = [...normalizeEquipmentLibrary(library).records].sort(
    compareRevisionNewestFirst,
  );
  for (const record of revisions) {
    if (isUsableModuleRecord(record) && !latestUsable.has(record.id)) {
      latestUsable.set(record.id, record);
    }
  }
  for (const record of latestUsable.values()) {
    records.set(record.normalized.id, record);
  }
  return sortRecords([...records.values()]);
}

export function getInverterCatalogRecords(
  library: EquipmentLibrary,
): UsableInverterRecord[] {
  const records = new Map<string, UsableInverterRecord>(
    BUILTIN_INVERTER_RECORDS.map((record) => [record.normalized.id, record]),
  );
  const latestUsable = new Map<string, UsableInverterRecord>();
  const revisions = [...normalizeEquipmentLibrary(library).records].sort(
    compareRevisionNewestFirst,
  );
  for (const record of revisions) {
    if (isUsableInverterRecord(record) && !latestUsable.has(record.id)) {
      latestUsable.set(record.id, record);
    }
  }
  for (const record of latestUsable.values()) {
    records.set(record.normalized.id, record);
  }
  return sortRecords([...records.values()]);
}


export function getBatteryCatalogRecords(
  library: EquipmentLibrary,
  status?: CatalogStatus,
): UsableBatteryRecord[] {
  const custom = library.records.filter(
    (record): record is CatalogBatteryRecord => record.kind === "battery",
  );
  const result = [...custom];
  const builtInIds = new Set(result.map((r) => r.id));

  for (const b of BATTERY_CATALOG) {
    if (!builtInIds.has(b.id)) {
      result.push({
        id: b.id,
        revision: 1,
        kind: "battery",
        fingerprint: "builtin-1",
        status: "ready",
        manufacturer: b.manufacturer,
        model: b.model,
        technology: b.technology,
        nominalVoltageV: b.nominalVoltageV,
        capacityAh: b.capacityAh,
        maxChargeCurrentA: b.maxChargeCurrentA,
        maxDischargeCurrentA: b.maxDischargeCurrentA,
        roundTripEfficiencyPercent: b.roundTripEfficiencyPercent,
        dodMaxPercent: b.dodMaxPercent,
        normalized: { ...b },
        provenance: {
          sourceFormat: "builtin",
          fileName: "N/A",
          pvsystVersion: null,
          encoding: "utf-8",
          importedAt: "2026-08-01T00:00:00.000Z",
          parserVersion: EQUIPMENT_PARSER_VERSION,
          rawFingerprint: "builtin-1",
          sourceMetadata: {},
        },
        issues: [],
        raw: null,
      });
    }
  }

  return result
    .filter((record) => (status ? record.status === status : true))
    .map((record) => {
      const normalized: Battery = {
        id: record.id,
        manufacturer: record.manufacturer,
        model: record.model,
        technology: record.technology,
        nominalVoltageV: record.nominalVoltageV,
        capacityAh: record.capacityAh,
        maxChargeCurrentA: record.maxChargeCurrentA,
        maxDischargeCurrentA: record.maxDischargeCurrentA,
        roundTripEfficiencyPercent: record.roundTripEfficiencyPercent,
        dodMaxPercent: record.dodMaxPercent,
      };
      return { ...record, status: "ready", normalized } as UsableBatteryRecord;
    });
}

export function getTransformerCatalogRecords(
  library: EquipmentLibrary,
  status?: CatalogStatus,
): UsableTransformerRecord[] {
  const custom = library.records.filter(
    (record): record is CatalogTransformerRecord => record.kind === "transformer",
  );
  const result = [...custom];
  const builtInIds = new Set(result.map((r) => r.id));

  for (const t of TRANSFORMER_CATALOG) {
    if (!builtInIds.has(t.id)) {
      result.push({
        id: t.id,
        revision: 1,
        kind: "transformer",
        fingerprint: "builtin-1",
        status: "ready",
        manufacturer: t.manufacturer,
        model: t.model,
        nominalPowerKva: t.nominalPowerKva,
        primaryVoltageV: t.primaryVoltageV,
        secondaryVoltageV: t.secondaryVoltageV,
        noLoadLossKw: t.noLoadLossKw,
        fullLoadLossKw: t.fullLoadLossKw,
        shortCircuitVoltagePercent: t.shortCircuitVoltagePercent,
        normalized: { ...t },
        provenance: {
          sourceFormat: "builtin",
          fileName: "N/A",
          pvsystVersion: null,
          encoding: "utf-8",
          importedAt: "2026-08-01T00:00:00.000Z",
          parserVersion: EQUIPMENT_PARSER_VERSION,
          rawFingerprint: "builtin-1",
          sourceMetadata: {},
        },
        issues: [],
        raw: null,
      });
    }
  }

  return result
    .filter((record) => (status ? record.status === status : true))
    .map((record) => {
      const normalized: Transformer = {
        id: record.id,
        manufacturer: record.manufacturer,
        model: record.model,
        nominalPowerKva: record.nominalPowerKva,
        primaryVoltageV: record.primaryVoltageV,
        secondaryVoltageV: record.secondaryVoltageV,
        noLoadLossKw: record.noLoadLossKw,
        fullLoadLossKw: record.fullLoadLossKw,
        shortCircuitVoltagePercent: record.shortCircuitVoltagePercent,
      };
      return { ...record, status: "ready", normalized } as UsableTransformerRecord;
    });
}
