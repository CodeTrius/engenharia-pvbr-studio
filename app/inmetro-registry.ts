export const INMETRO_REGISTRY_MODEL_VERSION = "PVBR Inmetro Registry 0.1";
export const INMETRO_REGISTRY_BASE_URL =
  "https://registro.inmetro.gov.br/consulta/detalhe.aspx";
export const INMETRO_PHOTOVOLTAIC_PROGRAM_FRAGMENT =
  "sistemas e equipamentos para energia fotovoltaica";
export const INMETRO_EQUIPMENT_EVIDENCE_SCHEMA_VERSION = 1 as const;

export type InmetroRegistryStatus =
  | "active"
  | "active-restriction"
  | "suspended"
  | "cancelled"
  | "inactive"
  | "unknown";

export type InmetroProductEvent = {
  changedAt: string;
  changeType: "included" | "excluded" | "unknown";
  brand: string;
  model: string;
  description: string;
  currentlyIncluded: boolean;
};

export type InmetroLookupAssessment =
  | "verified"
  | "active-restriction"
  | "inactive"
  | "model-not-listed"
  | "outside-photovoltaic-program";

export type InmetroLookupResult = {
  modelVersion: typeof INMETRO_REGISTRY_MODEL_VERSION;
  registrationNumber: string;
  status: InmetroRegistryStatus;
  statusLabel: string;
  grantedAt: string | null;
  validUntil: string | null;
  holder: string;
  holderCnpj: string | null;
  program: string;
  ordinance: string;
  family: string;
  certificate: string | null;
  conformityModel: string | null;
  manufacturer: string;
  products: InmetroProductEvent[];
  matchedProduct: InmetroProductEvent | null;
  modelMatchQuality: "exact" | "normalized" | "none";
  brandMatches: boolean | null;
  assessment: InmetroLookupAssessment;
  isRegisteredForUse: boolean;
  assessmentMessage: string;
  sourceUrl: string;
  checkedAt: string;
};

export type InmetroEquipmentEvidence = {
  schemaVersion: typeof INMETRO_EQUIPMENT_EVIDENCE_SCHEMA_VERSION;
  equipmentKind: "module" | "inverter";
  equipmentId: string;
  equipmentRevisionKey: string;
  equipmentFingerprint: string;
  manufacturer: string;
  model: string;
  verification: InmetroLookupResult;
  recordedAt: string;
};

export type ProjectEquipmentRegulatoryEvidence = {
  schemaVersion: 1;
  records: InmetroEquipmentEvidence[];
};

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isProductEvent(value: unknown): value is InmetroProductEvent {
  const source = recordValue(value);
  return Boolean(
    source &&
      typeof source.changedAt === "string" &&
      ["included", "excluded", "unknown"].includes(String(source.changeType)) &&
      typeof source.brand === "string" &&
      typeof source.model === "string" &&
      typeof source.description === "string" &&
      typeof source.currentlyIncluded === "boolean",
  );
}

export function isInmetroLookupResult(value: unknown): value is InmetroLookupResult {
  const source = recordValue(value);
  if (!source || source.modelVersion !== INMETRO_REGISTRY_MODEL_VERSION) return false;
  if (typeof source.registrationNumber !== "string" || !normalizeInmetroRegistrationNumber(source.registrationNumber)) {
    return false;
  }
  if (
    !["active", "active-restriction", "suspended", "cancelled", "inactive", "unknown"].includes(String(source.status)) ||
    !["verified", "active-restriction", "inactive", "model-not-listed", "outside-photovoltaic-program"].includes(String(source.assessment)) ||
    !["exact", "normalized", "none"].includes(String(source.modelMatchQuality))
  ) {
    return false;
  }
  if (
    typeof source.statusLabel !== "string" ||
    typeof source.holder !== "string" ||
    typeof source.program !== "string" ||
    typeof source.ordinance !== "string" ||
    typeof source.family !== "string" ||
    typeof source.manufacturer !== "string" ||
    typeof source.isRegisteredForUse !== "boolean" ||
    typeof source.assessmentMessage !== "string" ||
    typeof source.sourceUrl !== "string" ||
    !source.sourceUrl.startsWith(INMETRO_REGISTRY_BASE_URL) ||
    typeof source.checkedAt !== "string" ||
    !Number.isFinite(Date.parse(source.checkedAt)) ||
    !Array.isArray(source.products) ||
    !source.products.every(isProductEvent)
  ) {
    return false;
  }
  return source.matchedProduct === null || isProductEvent(source.matchedProduct);
}

export function isInmetroEquipmentEvidence(value: unknown): value is InmetroEquipmentEvidence {
  const source = recordValue(value);
  return Boolean(
    source &&
      source.schemaVersion === INMETRO_EQUIPMENT_EVIDENCE_SCHEMA_VERSION &&
      (source.equipmentKind === "module" || source.equipmentKind === "inverter") &&
      typeof source.equipmentId === "string" && source.equipmentId.length > 0 &&
      typeof source.equipmentRevisionKey === "string" && source.equipmentRevisionKey.length > 0 &&
      typeof source.equipmentFingerprint === "string" && source.equipmentFingerprint.length > 0 &&
      typeof source.manufacturer === "string" &&
      typeof source.model === "string" &&
      isInmetroLookupResult(source.verification) &&
      typeof source.recordedAt === "string" && Number.isFinite(Date.parse(source.recordedAt)),
  );
}

export function createInmetroEquipmentEvidence(input: {
  equipmentKind: InmetroEquipmentEvidence["equipmentKind"];
  equipmentId: string;
  equipmentRevisionKey: string;
  equipmentFingerprint: string;
  manufacturer: string;
  model: string;
  verification: InmetroLookupResult;
}): InmetroEquipmentEvidence {
  if (!isInmetroLookupResult(input.verification)) {
    throw new Error("O resultado Inmetro não possui estrutura ou procedência válida.");
  }
  const evidence: InmetroEquipmentEvidence = {
    schemaVersion: INMETRO_EQUIPMENT_EVIDENCE_SCHEMA_VERSION,
    equipmentKind: input.equipmentKind,
    equipmentId: input.equipmentId.trim(),
    equipmentRevisionKey: input.equipmentRevisionKey.trim(),
    equipmentFingerprint: input.equipmentFingerprint.trim(),
    manufacturer: input.manufacturer.trim(),
    model: input.model.trim(),
    verification: structuredClone(input.verification),
    recordedAt: input.verification.checkedAt,
  };
  if (!isInmetroEquipmentEvidence(evidence)) {
    throw new Error("A evidência Inmetro não pôde ser vinculada ao equipamento.");
  }
  return evidence;
}

export function normalizeProjectEquipmentRegulatoryEvidence(
  value: unknown,
): ProjectEquipmentRegulatoryEvidence {
  const source = recordValue(value);
  const candidates = source?.schemaVersion === 1 && Array.isArray(source.records)
    ? source.records
    : [];
  const unique = new Map<string, InmetroEquipmentEvidence>();
  for (const candidate of candidates) {
    if (!isInmetroEquipmentEvidence(candidate)) continue;
    const key = `${candidate.equipmentRevisionKey}:${candidate.verification.registrationNumber}:${candidate.recordedAt}`;
    unique.set(key, structuredClone(candidate));
  }
  return {
    schemaVersion: 1,
    records: [...unique.values()]
      .sort((left, right) => Date.parse(left.recordedAt) - Date.parse(right.recordedAt))
      .slice(-100),
  };
}

export function appendProjectEquipmentRegulatoryEvidence(
  current: unknown,
  evidence: InmetroEquipmentEvidence,
): ProjectEquipmentRegulatoryEvidence {
  const normalized = normalizeProjectEquipmentRegulatoryEvidence(current);
  return normalizeProjectEquipmentRegulatoryEvidence({
    schemaVersion: 1,
    records: [...normalized.records, evidence],
  });
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

function decodeHtmlEntities(value: string) {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (entity, token: string) => {
      if (token.startsWith("#x") || token.startsWith("#X")) {
        const codePoint = Number.parseInt(token.slice(2), 16);
        return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity;
      }
      if (token.startsWith("#")) {
        const codePoint = Number.parseInt(token.slice(1), 10);
        return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : entity;
      }
      return NAMED_ENTITIES[token.toLowerCase()] ?? entity;
    },
  );
}

function htmlText(value: string) {
  return decodeHtmlEntities(
    value
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function definitionValue(html: string, label: string) {
  const pattern = new RegExp(
    `<dt[^>]*>\\s*${escapeRegExp(label)}:?\\s*<\\/dt>\\s*<dd[^>]*>([\\s\\S]*?)<\\/dd>`,
    "i",
  );
  const match = html.match(pattern);
  const value = match ? htmlText(match[1]) : "";
  return value && value !== "—" ? value : null;
}

function normalizeComparable(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeStatus(value: string): InmetroRegistryStatus {
  const token = normalizeComparable(value);
  if (token === "ativo") return "active";
  if (token === "ativocomrestricao") return "active-restriction";
  if (token === "suspenso") return "suspended";
  if (token === "cancelado") return "cancelled";
  if (token === "inativo") return "inactive";
  return "unknown";
}

function normalizeChangeType(value: string): InmetroProductEvent["changeType"] {
  const token = normalizeComparable(value);
  if (token.startsWith("inclu")) return "included";
  if (token.startsWith("exclu")) return "excluded";
  return "unknown";
}

function dateTimestamp(value: string) {
  const match = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return 0;
  return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
}

function parseProductEvents(html: string) {
  const parsed: Array<Omit<InmetroProductEvent, "currentlyIncluded">> = [];
  for (const rowMatch of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...rowMatch[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (match) => htmlText(match[1]),
    );
    if (cells.length < 5 || !/^\d{2}\/\d{2}\/\d{4}$/.test(cells[0])) continue;
    const changeType = normalizeChangeType(cells[1]);
    if (changeType === "unknown" || !cells[2] || !cells[3]) continue;
    parsed.push({
      changedAt: cells[0],
      changeType,
      brand: cells[2],
      model: cells[3],
      description: cells[4],
    });
  }

  parsed.sort((left, right) => dateTimestamp(right.changedAt) - dateTimestamp(left.changedAt));
  const latest = new Map<string, InmetroProductEvent>();
  for (const event of parsed) {
    const key = `${normalizeComparable(event.brand)}:${normalizeComparable(event.model)}`;
    if (latest.has(key)) continue;
    latest.set(key, {
      ...event,
      currentlyIncluded: event.changeType === "included",
    });
  }
  return [...latest.values()];
}

export function normalizeInmetroRegistrationNumber(value: string) {
  const normalized = value.trim().replace(/\s+/g, "");
  return /^\d{6}\/\d{4}$/.test(normalized) ? normalized : null;
}

export function buildInmetroRegistryUrl(registrationNumber: string) {
  const normalized = normalizeInmetroRegistrationNumber(registrationNumber);
  if (!normalized) throw new Error("Número de registro Inmetro inválido.");
  const url = new URL(INMETRO_REGISTRY_BASE_URL);
  url.searchParams.set("NumeroRegistro", normalized);
  url.searchParams.set("pag", "1");
  return url.toString();
}

function assessmentFor(
  status: InmetroRegistryStatus,
  program: string,
  matchedProduct: InmetroProductEvent | null,
): Pick<
  InmetroLookupResult,
  "assessment" | "isRegisteredForUse" | "assessmentMessage"
> {
  if (!normalizeComparable(program).includes(normalizeComparable(INMETRO_PHOTOVOLTAIC_PROGRAM_FRAGMENT))) {
    return {
      assessment: "outside-photovoltaic-program",
      isRegisteredForUse: false,
      assessmentMessage:
        "O número existe, mas não pertence ao programa de equipamentos fotovoltaicos do Inmetro.",
    };
  }
  if (!["active", "active-restriction"].includes(status)) {
    return {
      assessment: "inactive",
      isRegisteredForUse: false,
      assessmentMessage:
        "O registro não está ativo. Não trate o equipamento como regular para uso no projeto.",
    };
  }
  if (!matchedProduct?.currentlyIncluded) {
    return {
      assessment: "model-not-listed",
      isRegisteredForUse: false,
      assessmentMessage:
        "O registro está vigente, mas o modelo selecionado não consta como incluído no histórico atual.",
    };
  }
  if (status === "active-restriction") {
    return {
      assessment: "active-restriction",
      isRegisteredForUse: false,
      assessmentMessage:
        "O modelo consta no registro, porém o status oficial é ativo com restrição. Revise a condição no Inmetro.",
    };
  }
  return {
    assessment: "verified",
    isRegisteredForUse: true,
    assessmentMessage:
      "Registro ativo e modelo incluído na consulta oficial. Os parâmetros elétricos ainda devem ser conferidos no datasheet.",
  };
}

export function parseInmetroRegistryHtml(
  html: string,
  options: {
    registrationNumber: string;
    expectedBrand?: string;
    expectedModel: string;
    checkedAt?: string;
  },
): InmetroLookupResult {
  const registrationNumber = normalizeInmetroRegistrationNumber(
    options.registrationNumber,
  );
  if (!registrationNumber) throw new Error("Número de registro Inmetro inválido.");
  if (/limite (?:máximo )?de acessos|limite de acessos excedido/i.test(htmlText(html))) {
    throw new Error("A consulta oficial do Inmetro atingiu o limite temporário de acessos.");
  }
  const titleRegistration = htmlText(html).match(/Registro\s+(\d{6}\/\d{4})/i)?.[1];
  if (titleRegistration !== registrationNumber) {
    throw new Error("A página oficial não corresponde ao número de registro solicitado.");
  }

  const statusLabel = definitionValue(html, "Status") ?? "Não informado";
  const status = normalizeStatus(statusLabel);
  const program = definitionValue(html, "Programa de Avaliação da Conformidade") ?? "";
  const products = parseProductEvents(html);
  const expectedModel = options.expectedModel.trim();
  const exactProduct = products.find(
    (product) => product.model.trim().toLocaleLowerCase("pt-BR") === expectedModel.toLocaleLowerCase("pt-BR"),
  );
  const normalizedProduct = exactProduct ?? products.find(
    (product) => normalizeComparable(product.model) === normalizeComparable(expectedModel),
  );
  const matchedProduct = normalizedProduct ?? null;
  const expectedBrand = options.expectedBrand?.trim() ?? "";
  const normalizedExpectedBrand = normalizeComparable(expectedBrand);
  const normalizedProductBrand = normalizeComparable(matchedProduct?.brand ?? "");
  const brandMatches = !expectedBrand || !matchedProduct
    ? null
    : normalizedExpectedBrand.includes(normalizedProductBrand) ||
      normalizedProductBrand.includes(normalizedExpectedBrand);
  const assessment = assessmentFor(status, program, matchedProduct);
  const holderMatch = html.match(/<address[^>]*>[\s\S]*?<strong[^>]*>([\s\S]*?)<\/strong>/i);
  const cnpjMatch = html.match(/id=["']ctl00_MainContent_lbCNPJ["'][^>]*>([\s\S]*?)<\/span>/i);
  const manufacturerMatch = html.match(/<dt[^>]*>\s*Fabricante:\s*<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/i);

  return {
    modelVersion: INMETRO_REGISTRY_MODEL_VERSION,
    registrationNumber,
    status,
    statusLabel,
    grantedAt: definitionValue(html, "Concessão"),
    validUntil: definitionValue(html, "Validade"),
    holder: holderMatch ? htmlText(holderMatch[1]) : "Não informado",
    holderCnpj: cnpjMatch ? htmlText(cnpjMatch[1]) : null,
    program,
    ordinance: definitionValue(html, "Portaria Inmetro") ?? "Não informada",
    family: definitionValue(html, "Nome de Família") ?? "Não informada",
    certificate: definitionValue(html, "Certificado"),
    conformityModel: definitionValue(html, "Modelo da Avaliação da Conformidade"),
    manufacturer: manufacturerMatch ? htmlText(manufacturerMatch[1]) : "Não informado",
    products,
    matchedProduct,
    modelMatchQuality: exactProduct ? "exact" : normalizedProduct ? "normalized" : "none",
    brandMatches,
    ...assessment,
    sourceUrl: buildInmetroRegistryUrl(registrationNumber),
    checkedAt: options.checkedAt ?? new Date().toISOString(),
  };
}
