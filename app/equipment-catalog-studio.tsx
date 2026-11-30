"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import {
  equipmentRecordRevisionKey,
  getInverterCatalogRecords,
  getModuleCatalogRecords,
  latestInmetroEquipmentEvidence,
  parsePvsystComponentText,
  type CatalogEquipmentRecord,
  type CatalogInverterRecord,
  type CatalogModuleRecord,
  type EquipmentLibrary,
} from "./equipment-catalog";
import {
  cecModuleRecord,
  loadCecCatalog,
  searchCecCatalog,
  type CecCatalogMetadata,
  type CecSearchResult,
} from "./catalog/cec-catalog";
import {
  cecInverterRecord,
  loadCecInverterCatalog,
  searchCecInverterCatalog,
  type CecInverter,
  type CecInverterCatalogMetadata,
  type CecInverterSearchResult,
} from "./catalog/cec-inverters";
import {
  inverterEffectiveMaxInputCurrentPerMpptA,
  moduleQualityLossRecommendationPercent,
  type Inverter,
  type PvModule,
} from "./electrical";
import {
  governanceAction,
  loadGovernanceOverview,
  type GovernanceOverview,
} from "./governance";
import type { InmetroLookupResult } from "./inmetro-registry";

type CatalogTab = "module" | "inverter";
type CatalogRecord = CatalogModuleRecord | CatalogInverterRecord;
type SourceFilter = "all" | "reference" | "imported";
type StatusFilter = "all" | "ready" | "review" | "unsupported";
type OndPowerUnit = "kw" | "w";
type LooseRecord = Record<string, unknown>;

type ImportCandidate = {
  id: string;
  file: File;
  fileName: string;
  encoding?: string;
  record?: CatalogRecord;
  error?: string;
};

type ImportResult = {
  imported: number;
  failed: number;
};

export type EquipmentCatalogStudioProps = {
  library: EquipmentLibrary;
  storageState: "loading" | "ready" | "error";
  onBack: () => void;
  onImport: (records: CatalogEquipmentRecord[]) => void | Promise<void>;
  onDelete: (revisionId: string) => void | Promise<void>;
  onInmetroVerification: (
    record: CatalogEquipmentRecord,
    result: InmetroLookupResult,
  ) => void | Promise<void>;
};

function asObject(value: unknown): LooseRecord | null {
  return value !== null && typeof value === "object"
    ? (value as LooseRecord)
    : null;
}

function valueAt(value: unknown, path: string[]): unknown {
  let current = value;
  for (const key of path) {
    const object = asObject(current);
    if (!object || !(key in object)) return undefined;
    current = object[key];
  }
  return current;
}

function firstValue(value: unknown, paths: string[][]): unknown {
  for (const path of paths) {
    const candidate = valueAt(value, path);
    if (candidate !== undefined && candidate !== null && candidate !== "") {
      return candidate;
    }
  }
  return undefined;
}

function textValue(value: unknown, fallback = "—") {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

function numberValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", "."));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatNumber(value: number | null, digits = 1) {
  if (value === null) return "—";
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function normalizeSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

function recordSpec(record: CatalogRecord) {
  return asObject(firstValue(record, [["normalized"], ["spec"]])) ??
    asObject(record) ??
    {};
}

function recordId(record: CatalogRecord) {
  return equipmentRecordRevisionKey(record);
}

function recordRevision(record: CatalogRecord) {
  return textValue(
    firstValue(record, [["revision"], ["provenance", "revision"]]),
    "1",
  );
}

function recordFingerprint(record: CatalogRecord) {
  return textValue(
    firstValue(record, [
      ["fingerprint"],
      ["provenance", "rawFingerprint"],
      ["provenance", "checksum"],
    ]),
    "",
  );
}

function recordManufacturer(record: CatalogRecord) {
  return textValue(
    firstValue(record, [
      ["normalized", "manufacturer"],
      ["spec", "manufacturer"],
      ["manufacturer"],
    ]),
    "Fabricante não informado",
  );
}

function recordModel(record: CatalogRecord) {
  return textValue(
    firstValue(record, [
      ["normalized", "model"],
      ["spec", "model"],
      ["model"],
    ]),
    "Modelo não informado",
  );
}

function recordStatus(record: CatalogRecord): Exclude<StatusFilter, "all"> {
  const status = textValue(firstValue(record, [["status"]]), "review").toLowerCase();
  if (status === "ready") return "ready";
  if (status === "unsupported") return "unsupported";
  return "review";
}

function recordProvenance(record: CatalogRecord) {
  return asObject(firstValue(record, [["provenance"], ["source"]])) ?? {};
}

function recordSourceToken(record: CatalogRecord) {
  const provenance = recordProvenance(record);
  return textValue(
    firstValue(provenance, [
      ["kind"],
      ["source"],
      ["format"],
      ["sourceFormat"],
    ]),
    textValue(firstValue(record, [["source"]]), "reference"),
  ).toLowerCase();
}

function isImported(record: CatalogRecord) {
  const source = recordSourceToken(record);
  const fileName = firstValue(recordProvenance(record), [["fileName"]]);
  return (
    source.includes("pan") ||
    source.includes("ond") ||
    source.includes("import") ||
    Boolean(fileName)
  );
}

function sourceLabel(record: CatalogRecord) {
  if (!isImported(record)) return "Referência PVBR";
  const source = recordSourceToken(record);
  const revision = `rev. ${recordRevision(record)}`;
  if (source.includes("pan")) return `Importado .PAN · ${revision}`;
  if (source.includes("ond")) return `Importado .OND · ${revision}`;
  return `Importado · ${revision}`;
}

function statusLabel(status: Exclude<StatusFilter, "all">) {
  if (status === "ready") return "Apto";
  if (status === "unsupported") return "Bloqueado";
  return "Revisar";
}

function motorLabel(record: CatalogRecord) {
  const status = recordStatus(record);
  if (status === "ready") return "Apto ao motor básico";
  if (status === "review") return "Parcial — exige revisão";
  return "Somente armazenado";
}

function regulatoryLabel(record: CatalogRecord) {
  const latest = latestInmetroEquipmentEvidence(record);
  if (latest?.verification.assessment === "verified") {
    return `Inmetro ${latest.verification.registrationNumber}`;
  }
  if (latest) return "Inmetro requer revisão";
  const token = textValue(
    firstValue(record, [
      ["regulatoryStatus"],
      ["regulatory", "status"],
      ["compliance", "status"],
    ]),
    "not-verified",
  ).toLowerCase();
  if (token === "verified") return "Inmetro verificado";
  if (token === "declared") return "Informado pelo usuário";
  if (token === "not-applicable" || token === "not_applicable") {
    return "Não aplicável";
  }
  return "Inmetro não verificado";
}

function recordIssues(record: CatalogRecord) {
  const value = firstValue(record, [["issues"], ["validation", "issues"]]);
  if (!Array.isArray(value)) return [];
  return value.map((issue, index) => {
    if (typeof issue === "string") {
      return { id: String(index), severity: "warning", message: issue };
    }
    const object = asObject(issue) ?? {};
    return {
      id: textValue(object.code, String(index)),
      severity: textValue(object.severity, "warning").toLowerCase(),
      message: textValue(
        firstValue(object, [["message"], ["detail"], ["title"]]),
        "Inconsistência sem descrição.",
      ),
    };
  });
}

function rawText(record: CatalogRecord) {
  const value = firstValue(record, [
    ["raw", "text"],
    ["raw", "sourceText"],
    ["sourceText"],
  ]);
  return typeof value === "string" && value.length ? value : null;
}

function provenanceValue(record: CatalogRecord, paths: string[][]) {
  return textValue(firstValue(recordProvenance(record), paths));
}

function moduleMetrics(record: CatalogRecord) {
  const spec = recordSpec(record);
  const pmax = numberValue(firstValue(spec, [["pmaxW"], ["nominalPowerW"]]));
  const voc = numberValue(firstValue(spec, [["vocV"]]));
  const vmp = numberValue(firstValue(spec, [["vmpV"]]));
  const isc = numberValue(firstValue(spec, [["iscA"]]));
  const imp = numberValue(firstValue(spec, [["impA"]]));
  const toleranceLow = numberValue(
    firstValue(spec, [["nominalPowerToleranceLowPercent"]]),
  );
  const toleranceHigh = numberValue(
    firstValue(spec, [["nominalPowerToleranceHighPercent"]]),
  );
  const qualityRecommendation = moduleQualityLossRecommendationPercent(
    spec as unknown as PvModule,
  );
  const airMassReference = numberValue(
    firstValue(spec, [["airMassReference"]]),
  );
  const sandiaAirMassCorrectionParameter = numberValue(
    firstValue(spec, [["sandiaAirMassCorrectionParameter"]]),
  );
  const toleranceLabel =
    toleranceLow === null || toleranceHigh === null
      ? "Não declarada"
      : `${toleranceLow >= 0 ? "+" : ""}${formatNumber(toleranceLow, 2)}% … ${toleranceHigh >= 0 ? "+" : ""}${formatNumber(toleranceHigh, 2)}%`;
  return {
    primary: `${formatNumber(pmax, 0)} W`,
    secondary: `${formatNumber(voc, 1)} / ${formatNumber(vmp, 1)} V`,
    tertiary: `${formatNumber(isc, 2)} / ${formatNumber(imp, 2)} A`,
    detail: [
      ["Potência nominal", `${formatNumber(pmax, 0)} W`],
      ["Voc / Vmp", `${formatNumber(voc, 2)} / ${formatNumber(vmp, 2)} V`],
      ["Isc / Imp", `${formatNumber(isc, 2)} / ${formatNumber(imp, 2)} A`],
      ["Tolerância de PNom", toleranceLabel],
      [
        "Referência Sandia AM",
        airMassReference === null && sandiaAirMassCorrectionParameter === null
          ? "Não declarada"
          : `AirMassRef ${formatNumber(airMassReference, 3)} · SandiaAMCorr ${formatNumber(sandiaAirMassCorrectionParameter, 3)} (sem curva A0…A4)`,
      ],
      [
        "Qualidade sugerida",
        qualityRecommendation === undefined
          ? "Não calculada"
          : `${qualityRecommendation < 0 ? "Ganho" : "Perda"} de ${formatNumber(Math.abs(qualityRecommendation), 2)}%`,
      ],
      [
        "Tecnologia",
        textValue(firstValue(spec, [["technology"]]), "Não informada"),
      ],
      [
        "Tensão máxima",
        `${formatNumber(numberValue(firstValue(spec, [["maxSystemVoltageV"]])), 0)} V`,
      ],
      [
        "Dimensões",
        `${formatNumber(numberValue(firstValue(spec, [["widthM"]])), 3)} × ${formatNumber(numberValue(firstValue(spec, [["heightM"]])), 3)} m`,
      ],
    ],
  };
}

function inverterMetrics(record: CatalogRecord) {
  const spec = recordSpec(record);
  const nominalAc = numberValue(
    firstValue(spec, [["nominalAcKw"], ["nominalPowerKw"]]),
  );
  const mpptCount = numberValue(firstValue(spec, [["mpptCount"]]));
  const maxVoltage = numberValue(firstValue(spec, [["maxDcVoltageV"]]));
  const declaredCurrent = numberValue(
    firstValue(spec, [["maxInputCurrentPerMpptA"], ["maxInputCurrentA"]]),
  );
  const calculatedCurrent = inverterEffectiveMaxInputCurrentPerMpptA(
    spec as unknown as Inverter,
  );
  const current = Number.isFinite(calculatedCurrent)
    ? calculatedCurrent
    : declaredCurrent;
  const minimumVoltageForNominalPower = numberValue(
    firstValue(spec, [["minimumVoltageForNominalPowerV"]]),
  );
  const maximumDcInputCurrent = numberValue(
    firstValue(spec, [["maximumDcInputCurrentA"]]),
  );
  return {
    primary: `${formatNumber(nominalAc, 1)} kW`,
    secondary: mpptCount === null ? "—" : `${formatNumber(mpptCount, 0)} MPPT`,
    tertiary: `${formatNumber(maxVoltage, 0)} V`,
    detail: [
      ["Potência nominal AC", `${formatNumber(nominalAc, 1)} kW`],
      ["Tensão CC máxima", `${formatNumber(maxVoltage, 0)} V`],
      [
        "Faixa MPPT",
        `${formatNumber(numberValue(firstValue(spec, [["mpptMinVoltageV"]])), 0)}–${formatNumber(numberValue(firstValue(spec, [["mpptMaxVoltageV"]])), 0)} V`,
      ],
      ["Quantidade de MPPTs", formatNumber(mpptCount, 0)],
      ["Corrente efetiva por MPPT", `${formatNumber(current, 1)} A`],
      [
        "Tensão mínima para PNom",
        minimumVoltageForNominalPower === null
          ? "Não declarada"
          : `${formatNumber(minimumVoltageForNominalPower, 0)} V`,
      ],
      [
        "Corrente CC global",
        maximumDcInputCurrent === null
          ? "Não declarada"
          : `${formatNumber(maximumDcInputCurrent, 1)} A`,
      ],
      [
        "Eficiência nominal",
        `${formatNumber(numberValue(firstValue(spec, [["nominalEfficiencyPercent"]])), 2)}%`,
      ],
    ],
  };
}

function recordMetrics(record: CatalogRecord, tab: CatalogTab) {
  if (tab === "module") return moduleMetrics(record as CatalogModuleRecord);
  return inverterMetrics(record as CatalogInverterRecord);
}

function presentAdvancedFields(record: CatalogRecord) {
  const value = firstValue(record, [["issues"], ["validation", "issues"]]);
  if (!Array.isArray(value)) return [];
  return value.flatMap((issue) => {
    const object = asObject(issue);
    if (
      !object ||
      textValue(object.code, "") !== "preserved-unmodeled-physical-field"
    ) {
      return [];
    }
    return [textValue(object.field, "Parâmetro físico não identificado")];
  });
}

function usedFields(tab: CatalogTab) {
  return tab === "module"
      ? [
          "Curva I–V de um diodo: Rs, Rsh(G), Gamma e Egap",
          "Região reversa ARev/BRev e clamp VRevDiode + I·RDiode",
          "Recombinação d²/(μτ) de filme fino, quando declarada",
          "Coeficientes térmicos e fator de absorção",
          "PNomTolLow/PNomTolUp como recomendação de qualidade",
          "AirMassRef/SandiaAMCorr preservados sem inferir coeficientes A0…A4",
          "Células em série e diodos de bypass",
          "Tensão máxima do sistema",
          "Largura e altura do módulo",
        ]
      : [
          "Pout=f(Pin) em uma curva ou até três tensões CC",
          "Interpolação parabólica entre três curvas OND",
          "Limiar de partida, potência máxima e derating térmico",
          "Janela, quantidade, portas e corrente dos MPPTs",
          "VMpp_PMax e IdcMax reconciliados com o limite por MPPT",
          "Modos de limitação/corte e tensão fixa",
          "Consumos operacional e noturno declarados",
        ];
}

function libraryRecords(library: EquipmentLibrary, tab: CatalogTab) {
  const base = tab === "module"
    ? (getModuleCatalogRecords(library) as CatalogRecord[])
    : (getInverterCatalogRecords(library) as CatalogRecord[]);
  const records = new Map(
    base.map((record) => [recordId(record), record] as const),
  );
  for (const record of library.records) {
    if (record.kind === tab) records.set(recordId(record), record);
  }
  return [...records.values()];
}

function decodeText(bytes: Uint8Array) {
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      encoding: "utf-8",
    };
  } catch {
    return {
      text: new TextDecoder("windows-1252").decode(bytes),
      encoding: "windows-1252",
    };
  }
}

function looksBinary(bytes: Uint8Array) {
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
  if (!sample.length) return false;
  let nullBytes = 0;
  for (const byte of sample) {
    if (byte === 0) nullBytes += 1;
  }
  return nullBytes / sample.length > 0.01;
}

async function parseImportFile(file: File, ondPowerUnit: OndPowerUnit) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension !== "pan" && extension !== "ond") {
    throw new Error("Use um arquivo com extensão .PAN ou .OND.");
  }
  if (file.size > 5_000_000) {
    throw new Error(
      "O arquivo excede o limite de 5 MB para componentes PAN/OND.",
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (looksBinary(bytes)) {
    throw new Error(
      "Arquivo binário não suportado. Exporte o componente em formato textual do PVsyst 6.40 ou posterior.",
    );
  }
  const decoded = decodeText(bytes);
  const record = parsePvsystComponentText(decoded.text, {
    fileName: file.name,
    encoding: decoded.encoding,
    ondPowerUnit,
  });
  if (record.kind !== "module" && record.kind !== "inverter") {
    throw new Error("O arquivo não contém um módulo PAN ou inversor OND.");
  }
  return { record, encoding: decoded.encoding };
}

function candidateStatus(candidate: ImportCandidate) {
  if (candidate.error) return { token: "error", label: "Erro" };
  if (!candidate.record) return { token: "review", label: "Aguardando" };
  const status = recordStatus(candidate.record);
  return { token: status, label: statusLabel(status) };
}

function candidateKindLabel(candidate: ImportCandidate) {
  if (candidate.record?.kind === "module") return "Módulo";
  if (candidate.record?.kind === "inverter") return "Inversor";
  const extension = candidate.fileName.split(".").pop()?.toLowerCase();
  return extension === "pan" ? "Módulo" : extension === "ond" ? "Inversor" : "Arquivo";
}

export default function EquipmentCatalogStudio({
  library,
  storageState,
  onBack,
  onImport,
  onDelete,
  onInmetroVerification,
}: EquipmentCatalogStudioProps) {
  const [tab, setTab] = useState<CatalogTab>("module");
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  const [ondPowerUnit, setOndPowerUnit] = useState<OndPowerUnit>("kw");
  const [ondUnitConfirmed, setOndUnitConfirmed] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [liveMessage, setLiveMessage] = useState("");
  const [governance, setGovernance] = useState<GovernanceOverview | null>(null);
  const tabsId = useId();
  const dialogTitleId = useId();
  const dialogDescriptionId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const moduleTabRef = useRef<HTMLButtonElement>(null);
  const inverterTabRef = useRef<HTMLButtonElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  const modules = useMemo(() => libraryRecords(library, "module"), [library]);
  const inverters = useMemo(
    () => libraryRecords(library, "inverter"),
    [library],
  );
  const savedModuleIds = useMemo(
    () => new Set(modules.map((record) => recordId(record))),
    [modules],
  );
  const savedInverterIds = useMemo(
    () => new Set(inverters.map((record) => recordId(record))),
    [inverters],
  );
  const records = tab === "module" ? modules : inverters;

  const filteredRecords = useMemo(() => {
    const normalizedQuery = normalizeSearch(query.trim());
    return records
      .filter((record) => {
        if (sourceFilter === "reference" && isImported(record)) return false;
        if (sourceFilter === "imported" && !isImported(record)) return false;
        if (statusFilter !== "all" && recordStatus(record) !== statusFilter) {
          return false;
        }
        if (!normalizedQuery) return true;
        const haystack = normalizeSearch(
          [
            recordManufacturer(record),
            recordModel(record),
            sourceLabel(record),
            statusLabel(recordStatus(record)),
            textValue(firstValue(recordSpec(record), [["technology"], ["topology"]]), ""),
          ].join(" "),
        );
        return haystack.includes(normalizedQuery);
      })
      .sort(
        (left, right) =>
          recordManufacturer(left).localeCompare(recordManufacturer(right), "pt-BR") ||
          recordModel(left).localeCompare(recordModel(right), "pt-BR") ||
          Number(recordRevision(right)) - Number(recordRevision(left)),
      );
  }, [query, records, sourceFilter, statusFilter]);

  const selectedRecord = records.find((record) => recordId(record) === selectedId) ?? null;

  const refreshGovernance = async () => {
    setGovernance(await loadGovernanceOverview());
  };
  const importedCount = [...modules, ...inverters].filter(isImported).length;
  const readyCount = [...modules, ...inverters].filter(
    (record) => recordStatus(record) === "ready",
  ).length;
  const reviewCount = [...modules, ...inverters].filter(
    (record) => recordStatus(record) !== "ready",
  ).length;
  const containsInverterImport = candidates.some(
    (candidate) => candidate.record?.kind === "inverter",
  );

  useEffect(() => {
    let cancelled = false;
    void loadGovernanceOverview()
      .then((payload) => { if (!cancelled) setGovernance(payload); })
      .catch(() => { if (!cancelled) setGovernance(null); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!importOpen) return;
    const dialog = dialogRef.current;
    const previousFocus = returnFocusRef.current;
    const focusableSelector =
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
    const focusInitial = window.requestAnimationFrame(() => {
      const target = dialog?.querySelector<HTMLElement>("[data-import-autofocus]");
      target?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setImportOpen(false);
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter((element) => !element.hidden);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusInitial);
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, [importOpen]);

  const resetImport = () => {
    setImportFiles([]);
    setCandidates([]);
    setOndPowerUnit("kw");
    setOndUnitConfirmed(false);
    setParsing(false);
    setImporting(false);
    setImportError(null);
    setImportResult(null);
    setLiveMessage("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const openImport = (trigger: HTMLElement) => {
    returnFocusRef.current = trigger;
    resetImport();
    setImportOpen(true);
  };

  // A base CEC continua fora do IndexedDB ate o projetista escolher um item,
  // mas a mesma consulta da barra principal pesquisa tanto os salvos quanto
  // os milhares de registros publicos disponiveis.
  const [cecResults, setCecResults] = useState<CecSearchResult[]>([]);
  const [cecState, setCecState] = useState<"idle" | "loading" | "done">("idle");
  const [cecMetadata, setCecMetadata] = useState<CecCatalogMetadata | null>(null);

  // Uma falha ao carregar a base precisa APARECER. Sem o catch, a promessa
  // rejeitada deixava o botao em "Carregando base..." para sempre, sem
  // mensagem nenhuma -- foi assim que o defeito de importacao do JSON passou
  // despercebido, porque a tela nao tinha como contar o que aconteceu.
  const [cecError, setCecError] = useState<string | null>(null);

  const runCecSearch = async () => {
    if (!query.trim()) return;
    setCecState("loading");
    setCecError(null);
    try {
      // A primeira busca baixa o arquivo; as seguintes usam o mesmo em memoria.
      const [results, loaded] = await Promise.all([
        searchCecCatalog(query),
        loadCecCatalog(),
      ]);
      setCecResults(results);
      setCecMetadata(loaded.metadata);
      setCecState("done");
      setLiveMessage(`${results.length} resultado(s) na base do CEC.`);
    } catch (error) {
      setCecState("idle");
      setCecError(
        `Não foi possível carregar a base do CEC: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      setLiveMessage("Falha ao carregar a base do CEC.");
    }
  };

  const importFromCec = async (module: PvModule) => {
    await onImport([cecModuleRecord(module)]);
    setLiveMessage(`${module.manufacturer} ${module.model} importado do CEC.`);
  };

  // Busca de inversores na mesma base. O fluxo diverge do de modulos num ponto
  // que nao da para contornar: o CEC publica o ensaio eletrico, nao a folha de
  // dados, e cinco campos que este catalogo exige nao existem la. Importar
  // direto criaria um registro em revisao que a tela nao sabe completar --
  // entao o formulario aparece ANTES da importacao, e pede os cinco.
  const [cecInverterResults, setCecInverterResults] = useState<
    CecInverterSearchResult[]
  >([]);
  const [cecInverterMetadata, setCecInverterMetadata] =
    useState<CecInverterCatalogMetadata | null>(null);
  const [pendingCecInverter, setPendingCecInverter] =
    useState<CecInverter | null>(null);
  const [cecCompletion, setCecCompletion] = useState({
    topology: "String · trifásico",
    maxDcPowerKw: "",
    mpptCount: "",
    inputPortsPerMppt: "",
    maxShortCircuitCurrentPerMpptA: "",
  });

  const runCecInverterSearch = async () => {
    if (!query.trim()) return;
    setCecState("loading");
    setCecError(null);
    try {
      const [results, loaded] = await Promise.all([
        searchCecInverterCatalog(query),
        loadCecInverterCatalog(),
      ]);
      setCecInverterResults(results);
      setCecInverterMetadata(loaded.metadata);
      setCecState("done");
      setLiveMessage(`${results.length} resultado(s) na base do CEC.`);
    } catch (error) {
      setCecState("idle");
      setCecError(
        `Não foi possível carregar a base do CEC: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      setLiveMessage("Falha ao carregar a base do CEC.");
    }
  };

  // Ao abrir Equipamentos, carrega somente os chunks de dados do catalogo,
  // fora do pacote inicial do dashboard. Assim os totais reais aparecem antes
  // da primeira busca e deixam claro que a tabela inferior contem apenas os
  // itens ja salvos no navegador.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadCecCatalog(), loadCecInverterCatalog()])
      .then(([moduleCatalog, inverterCatalog]) => {
        if (cancelled) return;
        setCecMetadata(moduleCatalog.metadata);
        setCecInverterMetadata(inverterCatalog.metadata);
      })
      .catch((error) => {
        if (cancelled) return;
        setCecError(
          "Não foi possível carregar os totais da base do CEC: " +
            (error instanceof Error ? error.message : String(error)),
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const beginCecInverterImport = (inverter: CecInverter) => {
    setPendingCecInverter(inverter);
    // A potencia CC nao vem preenchida de proposito. `Pdco` existe na base, mas
    // e a potencia CC que produz a nominal CA -- cerca de 1,03 vezes -- e nao o
    // teto de sobredimensionamento que este campo guarda. Oferece-lo como
    // sugestao faria todo projeto brasileiro avisar falsamente.
    setCecCompletion({
      topology: "String · trifásico",
      maxDcPowerKw: "",
      mpptCount: "",
      inputPortsPerMppt: "",
      maxShortCircuitCurrentPerMpptA: "",
    });
  };

  const cecCompletionComplete =
    cecCompletion.topology.trim() !== "" &&
    [
      cecCompletion.maxDcPowerKw,
      cecCompletion.mpptCount,
      cecCompletion.inputPortsPerMppt,
      cecCompletion.maxShortCircuitCurrentPerMpptA,
    ].every((value) => Number(value) > 0);

  const confirmCecInverterImport = async () => {
    if (!pendingCecInverter) return;
    await onImport([
      cecInverterRecord(pendingCecInverter, {
        topology: cecCompletion.topology.trim(),
        maxDcPowerKw: Number(cecCompletion.maxDcPowerKw),
        mpptCount: Number(cecCompletion.mpptCount),
        inputPortsPerMppt: Number(cecCompletion.inputPortsPerMppt),
        maxShortCircuitCurrentPerMpptA: Number(
          cecCompletion.maxShortCircuitCurrentPerMpptA,
        ),
      }),
    ]);
    setLiveMessage(
      `${pendingCecInverter.manufacturer} ${pendingCecInverter.model} importado do CEC.`,
    );
    setPendingCecInverter(null);
  };

  const closeImport = () => {
    setImportOpen(false);
  };

  const parseFiles = async (files: File[], unit: OndPowerUnit) => {
    setParsing(true);
    setImportError(null);
    setImportResult(null);
    setLiveMessage(`Analisando ${files.length} arquivo(s) localmente.`);
    const parsed = await Promise.all(
      files.map(async (file): Promise<ImportCandidate> => {
        try {
          const result = await parseImportFile(file, unit);
          return {
            id: `${file.name}-${file.size}-${file.lastModified}`,
            file,
            fileName: file.name,
            encoding: result.encoding,
            record: result.record,
          };
        } catch (error) {
          return {
            id: `${file.name}-${file.size}-${file.lastModified}`,
            file,
            fileName: file.name,
            error:
              error instanceof Error
                ? error.message
                : "Não foi possível interpretar o arquivo.",
          };
        }
      }),
    );
    setCandidates(parsed);
    setParsing(false);
    const successful = parsed.filter((candidate) => candidate.record).length;
    setLiveMessage(
      `Análise concluída: ${successful} interpretado(s) e ${parsed.length - successful} com erro.`,
    );
  };

  const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    setOndUnitConfirmed(false);
    setImportFiles(files);
    await parseFiles(files, ondPowerUnit);
  };

  const reparseFiles = async () => {
    if (!importFiles.length) {
      setImportError("Selecione ao menos um arquivo antes de reanalisar.");
      alertRef.current?.focus();
      return;
    }
    setOndUnitConfirmed(true);
    await parseFiles(importFiles, ondPowerUnit);
  };

  const commitImport = async () => {
    if (
      containsInverterImport &&
      !ondUnitConfirmed
    ) {
      setImportError(
        "Confirme se as potências OND estão em kW ou W e reanalise o lote antes de salvar.",
      );
      window.requestAnimationFrame(() => alertRef.current?.focus());
      return;
    }
    const recordsToImport = candidates.flatMap((candidate) =>
      candidate.record ? [candidate.record] : [],
    );
    if (!recordsToImport.length) {
      setImportError(
        "Nenhum registro pôde ser interpretado. Revise os erros ou escolha outros arquivos.",
      );
      window.requestAnimationFrame(() => alertRef.current?.focus());
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      await onImport(recordsToImport);
      const failed = candidates.length - recordsToImport.length;
      setImportResult({ imported: recordsToImport.length, failed });
      setLiveMessage(
        `${recordsToImport.length} registro(s) salvo(s) no catálogo; ${failed} arquivo(s) não importado(s).`,
      );
    } catch (error) {
      setImportError(
        error instanceof Error
          ? error.message
          : "O navegador não conseguiu salvar os registros importados.",
      );
      window.requestAnimationFrame(() => alertRef.current?.focus());
    } finally {
      setImporting(false);
    }
  };

  const showDetail = (record: CatalogRecord) => {
    setSelectedId(recordId(record));
    window.requestAnimationFrame(() => {
      detailRef.current?.scrollIntoView({ block: "nearest" });
      detailRef.current?.focus();
    });
  };

  const downloadOriginal = (record: CatalogRecord) => {
    const text = rawText(record);
    if (!text) return;
    const provenance = recordProvenance(record);
    const fallbackExtension = record.kind === "module" ? "PAN" : "OND";
    const fileName = textValue(
      firstValue(provenance, [["fileName"]]),
      `${recordManufacturer(record)}_${recordModel(record)}.${fallbackExtension}`.replace(
        /\s+/g,
        "_",
      ),
    );
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const selectCatalogTab = (nextTab: CatalogTab, focus = false) => {
    setTab(nextTab);
    setSelectedId(null);
    setPendingCecInverter(null);
    setCecResults([]);
    setCecInverterResults([]);
    setCecState("idle");
    setCecError(null);
    if (focus) {
      window.requestAnimationFrame(() =>
        (nextTab === "module" ? moduleTabRef : inverterTabRef).current?.focus(),
      );
    }
  };

  const handleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentTab: CatalogTab,
  ) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    selectCatalogTab(currentTab === "module" ? "inverter" : "module", true);
  };

  const deleteRecord = async (record: CatalogRecord) => {
    if (!isImported(record)) return;
    const confirmed = window.confirm(
      `Excluir a revisão ${recordRevision(record)} de ${recordManufacturer(record)} ${recordModel(record)}? Esta ação não pode ser desfeita.`,
    );
    if (!confirmed) return;
    await onDelete(recordId(record));
    setSelectedId(null);
    setLiveMessage("Revisão importada excluída do catálogo.");
  };

  return (
    <>
      <header className="topbar equipment-catalog-topbar">
        <div className="breadcrumb">
          <button type="button" onClick={onBack}>
            Projetos
          </button>
          <span>/</span>
          <strong>Equipamentos</strong>
        </div>
        <div className="topbar-actions equipment-catalog-topbar-actions">
          <span
            className={
              storageState === "error"
                ? "equipment-storage-state equipment-storage-error"
                : "equipment-storage-state"
            }
            aria-live="polite"
          >
            {storageState === "loading"
              ? "Carregando catálogo"
              : storageState === "error"
                ? "Catálogo não persistido"
                : "Salvo neste navegador"}
          </span>
          <button
            className="button button-primary"
            type="button"
            onClick={(event) => openImport(event.currentTarget)}
          >
            Importar PAN/OND
          </button>
        </div>
      </header>

      <div className="equipment-catalog-page">
        <section className="equipment-catalog-heading">
          <div>
            <span className="eyebrow">FASE 8 · CATÁLOGO TÉCNICO</span>
            <h1>Equipamentos fotovoltaicos</h1>
            <p>
              Organize referências e arquivos importados com rastreabilidade do
              que o motor usa hoje.
            </p>
          </div>
          <div className="equipment-catalog-trust-note">
            <strong>Leitura técnica, não certificação</strong>
            <span>
              Importar um arquivo não valida registro Inmetro nem garante
              equivalência integral com o PVsyst.
            </span>
          </div>
        </section>

        {storageState === "error" && (
          <div className="equipment-catalog-banner" role="alert">
            <strong>O catálogo não pôde ser salvo.</strong>
            <span>
              Os dados continuam visíveis nesta sessão. Verifique o espaço do
              navegador antes de importar mais arquivos.
            </span>
          </div>
        )}

        <section className="equipment-catalog-metrics" aria-label="Resumo do catálogo">
          <article>
            <span>Módulos disponíveis</span>
            <strong>
              {cecMetadata
                ? cecMetadata.moduleCount.toLocaleString("pt-BR")
                : "…"}
            </strong>
            <small>Base CEC · {modules.length.toLocaleString("pt-BR")} salvos</small>
          </article>
          <article>
            <span>Inversores disponíveis</span>
            <strong>
              {cecInverterMetadata
                ? cecInverterMetadata.inverterCount.toLocaleString("pt-BR")
                : "…"}
            </strong>
            <small>
              Base CEC · {inverters.length.toLocaleString("pt-BR")} salvos
            </small>
          </article>
          <article>
            <span>Revisões importadas</span>
            <strong>{importedCount.toLocaleString("pt-BR")}</strong>
            <small>Processados localmente</small>
          </article>
          <article className={reviewCount ? "equipment-metric-review" : "equipment-metric-ready"}>
            <span>Aptos / revisar</span>
            <strong>
              {readyCount.toLocaleString("pt-BR")} / {reviewCount.toLocaleString("pt-BR")}
            </strong>
            <small>Apenas aptos entram no projeto</small>
          </article>
        </section>

        <section className="panel equipment-catalog-shell">
          <div
            className="equipment-catalog-tabs"
            role="tablist"
            aria-label="Tipo de equipamento"
          >
            <button
              ref={moduleTabRef}
              id={`${tabsId}-modules-tab`}
              type="button"
              role="tab"
              aria-selected={tab === "module"}
              aria-controls={`${tabsId}-catalog-panel`}
              tabIndex={tab === "module" ? 0 : -1}
              className={tab === "module" ? "equipment-tab-active" : undefined}
              onClick={() => selectCatalogTab("module")}
              onKeyDown={(event) => handleTabKeyDown(event, "module")}
            >
              Módulos{" "}
              <span>
                {cecMetadata
                  ? cecMetadata.moduleCount.toLocaleString("pt-BR")
                  : "…"}
              </span>
            </button>
            <button
              ref={inverterTabRef}
              id={`${tabsId}-inverters-tab`}
              type="button"
              role="tab"
              aria-selected={tab === "inverter"}
              aria-controls={`${tabsId}-catalog-panel`}
              tabIndex={tab === "inverter" ? 0 : -1}
              className={tab === "inverter" ? "equipment-tab-active" : undefined}
              onClick={() => selectCatalogTab("inverter")}
              onKeyDown={(event) => handleTabKeyDown(event, "inverter")}
            >
              Inversores{" "}
              <span>
                {cecInverterMetadata
                  ? cecInverterMetadata.inverterCount.toLocaleString("pt-BR")
                  : "…"}
              </span>
            </button>
          </div>

          <div className="equipment-catalog-toolbar">
            <label className="equipment-catalog-search">
              <span>Buscar nos equipamentos</span>
              <input
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setCecResults([]);
                  setCecInverterResults([]);
                  setCecState("idle");
                  setCecError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && query.trim()) {
                    event.preventDefault();
                    void (tab === "inverter"
                      ? runCecInverterSearch()
                      : runCecSearch());
                  }
                }}
                placeholder="Fabricante ou modelo — busca local e CEC"
              />
            </label>
            <label className="equipment-catalog-filter">
              <span>Fonte dos salvos</span>
              <select
                value={sourceFilter}
                onChange={(event) => setSourceFilter(event.target.value as SourceFilter)}
              >
                <option value="all">Todas</option>
                <option value="reference">Referência PVBR</option>
                <option value="imported">Importados</option>
              </select>
            </label>
            <label className="equipment-catalog-filter">
              <span>Status técnico</span>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
              >
                <option value="all">Todos</option>
                <option value="ready">Apto</option>
                <option value="review">Revisar</option>
                <option value="unsupported">Bloqueado</option>
              </select>
            </label>
            {(query || sourceFilter !== "all" || statusFilter !== "all") && (
              <button
                className="button button-quiet equipment-clear-filters"
                type="button"
                onClick={() => {
                  setQuery("");
                  setSourceFilter("all");
                  setStatusFilter("all");
                }}
              >
                Limpar filtros
              </button>
            )}
          </div>

          <section className="cec-search">
            <header>
              <div>
                <strong>Resultados na base pública do CEC</strong>
                <small>
                  {tab === "inverter"
                    ? "A busca acima também consulta mais de três mil inversores com coeficientes Sandia. Importe somente o modelo que será especificado."
                    : "A busca acima também consulta mais de vinte mil módulos com parâmetros de um diodo. Importe somente o modelo que será especificado."}
                </small>
              </div>
            </header>
            <div className="cec-search-controls">
              <div className="cec-unified-query" role="status">
                {query.trim()
                  ? <>Consulta atual: <strong>{query.trim()}</strong></>
                  : "Digite um fabricante ou modelo na busca única acima."}
              </div>
              <button
                className="button button-secondary"
                type="button"
                disabled={cecState === "loading" || !query.trim()}
                onClick={() =>
                  void (tab === "inverter"
                    ? runCecInverterSearch()
                    : runCecSearch())
                }
              >
                {cecState === "loading"
                  ? "Pesquisando…"
                  : cecState === "done"
                    ? "Atualizar resultados"
                    : "Buscar na base completa"}
              </button>
            </div>

            {cecError && (
              <p className="cec-search-error" role="alert">
                {cecError}
              </p>
            )}

            {cecState === "done" &&
              (tab === "inverter" ? cecInverterResults : cecResults).length ===
                0 && (
                <p className="cec-search-empty">
                  Nada encontrado. Todos os termos precisam aparecer no
                  fabricante
                  {tab === "inverter" ? " ou modelo." : ", modelo ou tecnologia."}
                </p>
              )}

            {tab !== "inverter" && cecResults.length > 0 && (
              <ul className="cec-search-results">
                {cecResults.map((result) => (
                  <li key={result.index}>
                    <div>
                      <strong>{result.module.manufacturer}</strong>{" "}
                      {result.module.model}
                      <small>
                        {result.module.pmaxW} W · {result.module.technology} ·{" "}
                        {result.module.cellsInSeries} células
                      </small>
                    </div>
                    <button
                      className="button button-quiet"
                      type="button"
                      disabled={savedModuleIds.has(result.module.id)}
                      onClick={() => void importFromCec(result.module)}
                    >
                      {savedModuleIds.has(result.module.id)
                        ? "Já importado"
                        : "Importar"}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {tab === "inverter" && cecInverterResults.length > 0 && (
              <ul className="cec-search-results">
                {cecInverterResults.map((result) => (
                  <li key={result.inverter.id}>
                    <div>
                      <strong>{result.inverter.manufacturer}</strong>{" "}
                      {result.inverter.model}
                      <small>
                        {result.inverter.known.nominalAcKw.toFixed(2)} kW CA ·{" "}
                        {result.inverter.known.maxEfficiencyPercent.toFixed(1)} %
                        máx · janela MPPT{" "}
                        {result.inverter.known.mpptMinVoltageV.toFixed(0)}–
                        {result.inverter.known.mpptMaxVoltageV.toFixed(0)} V
                        {/* 288 registros do CEC não declaram a tensão CA e
                            gravam zero. Escrever "homologado em 0 V" parece
                            defeito e afirma algo que a base não diz. */}
                        {result.inverter.acVoltageV > 0
                          ? ` · homologado em ${result.inverter.acVoltageV.toFixed(0)} V CA`
                          : " · tensão CA não declarada no CEC"}
                      </small>
                    </div>
                    <button
                      className="button button-quiet"
                      type="button"
                      disabled={savedInverterIds.has(result.inverter.id)}
                      onClick={() => beginCecInverterImport(result.inverter)}
                    >
                      {savedInverterIds.has(result.inverter.id)
                        ? "Já importado"
                        : "Importar"}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {pendingCecInverter && (
              <div className="cec-completion">
                <strong>
                  {pendingCecInverter.manufacturer} {pendingCecInverter.model}
                </strong>
                <p>
                  O CEC publica o ensaio elétrico, não a folha de dados. A curva
                  de conversão vem completa; estes cinco campos não existem
                  nessa base e precisam vir do catálogo do fabricante. Sem eles
                  o registro fica em revisão, porque dimensionar strings contra
                  um número de MPPT inventado é erro silencioso, não aviso.
                </p>
                <div className="cec-completion-fields">
                  <label>
                    <span>Topologia</span>
                    <input
                      type="text"
                      value={cecCompletion.topology}
                      onChange={(event) =>
                        setCecCompletion((current) => ({
                          ...current,
                          topology: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    <span>Potência CC máxima (kW)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={cecCompletion.maxDcPowerKw}
                      onChange={(event) =>
                        setCecCompletion((current) => ({
                          ...current,
                          maxDcPowerKw: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    <span>Número de MPPTs</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={cecCompletion.mpptCount}
                      onChange={(event) =>
                        setCecCompletion((current) => ({
                          ...current,
                          mpptCount: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    <span>Entradas por MPPT</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={cecCompletion.inputPortsPerMppt}
                      onChange={(event) =>
                        setCecCompletion((current) => ({
                          ...current,
                          inputPortsPerMppt: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                    <span>Corrente de curto por MPPT (A)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={cecCompletion.maxShortCircuitCurrentPerMpptA}
                      onChange={(event) =>
                        setCecCompletion((current) => ({
                          ...current,
                          maxShortCircuitCurrentPerMpptA: event.target.value,
                        }))
                      }
                    />
                  </label>
                </div>
                <div className="cec-completion-actions">
                  <button
                    className="button button-secondary"
                    type="button"
                    onClick={() => void confirmCecInverterImport()}
                  >
                    {cecCompletionComplete
                      ? "Importar completo"
                      : "Importar em revisão"}
                  </button>
                  <button
                    className="button button-quiet"
                    type="button"
                    onClick={() => setPendingCecInverter(null)}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            {tab !== "inverter" && cecMetadata && (
              <p className="cec-search-note">
                {cecMetadata.moduleCount.toLocaleString("pt-BR")} módulos de{" "}
                {cecMetadata.manufacturerCount.toLocaleString("pt-BR")}{" "}
                fabricantes. Estes registros <strong>não são PAN</strong>:
                vêm da parametrização De Soto do CEC, traduzida com aproximações
                declaradas. {cecMetadata.translationError}
              </p>
            )}

            {tab === "inverter" && cecInverterMetadata && (
              <p className="cec-search-note">
                {cecInverterMetadata.inverterCount.toLocaleString("pt-BR")}{" "}
                inversores de{" "}
                {cecInverterMetadata.manufacturerCount.toLocaleString("pt-BR")}{" "}
                fabricantes. Estes registros <strong>não são OND</strong>, mas a
                conversão não é aproximada: {cecInverterMetadata.agreement} A
                tensão listada é a da homologação americana e não determina em
                que tensão o fabricante vende o mesmo equipamento aqui.
              </p>
            )}
          </section>

          <div
            id={`${tabsId}-catalog-panel`}
            role="tabpanel"
            aria-labelledby={
              tab === "module"
                ? `${tabsId}-modules-tab`
                : `${tabsId}-inverters-tab`
            }
            className="equipment-catalog-layout"
            tabIndex={0}
          >
            <div className="equipment-catalog-list">
              <div className="equipment-catalog-results" aria-live="polite">
                <strong>{filteredRecords.length.toLocaleString("pt-BR")}</strong>{" "}
                {filteredRecords.length === 1
                  ? "equipamento salvo"
                  : "equipamentos salvos"}
              </div>

              {filteredRecords.length ? (
                <>
                  <div className="equipment-table-wrap">
                    <table className="equipment-table">
                      <caption className="sr-only">
                        {tab === "module"
                          ? "Catálogo de módulos fotovoltaicos"
                          : "Catálogo de inversores"}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Equipamento</th>
                          <th scope="col">
                            {tab === "module" ? "Potência" : "Potência AC"}
                          </th>
                          <th scope="col">
                            {tab === "module" ? "Voc / Vmp" : "MPPTs"}
                          </th>
                          <th scope="col">
                            {tab === "module" ? "Isc / Imp" : "Tensão CC"}
                          </th>
                          <th scope="col">Fonte</th>
                          <th scope="col">Status</th>
                          <th scope="col"><span className="sr-only">Ações</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRecords.map((record) => {
                          const id = recordId(record);
                          const metrics = recordMetrics(record, tab);
                          const status = recordStatus(record);
                          return (
                            <tr
                              key={id}
                              className={selectedId === id ? "equipment-row-selected" : undefined}
                            >
                              <th scope="row">
                                <button
                                  className="equipment-name-button"
                                  type="button"
                                  aria-pressed={selectedId === id}
                                  onClick={() => showDetail(record)}
                                >
                                  <strong>{recordModel(record)}</strong>
                                  <span>{recordManufacturer(record)}</span>
                                </button>
                              </th>
                              <td>{metrics.primary}</td>
                              <td>{metrics.secondary}</td>
                              <td>{metrics.tertiary}</td>
                              <td><span className="equipment-source-badge">{sourceLabel(record)}</span></td>
                              <td>
                                <span className={`equipment-status equipment-status-${status}`}>
                                  {statusLabel(status)}
                                </span>
                              </td>
                              <td>
                                <button
                                  className="button button-quiet equipment-view-button"
                                  type="button"
                                  onClick={() => showDetail(record)}
                                >
                                  Ver ficha
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="equipment-mobile-list">
                    {filteredRecords.map((record) => {
                      const id = recordId(record);
                      const metrics = recordMetrics(record, tab);
                      const status = recordStatus(record);
                      return (
                        <article
                          className={
                            selectedId === id
                              ? "equipment-mobile-card equipment-mobile-card-selected"
                              : "equipment-mobile-card"
                          }
                          key={id}
                        >
                          <header>
                            <div>
                              <strong>{recordModel(record)}</strong>
                              <span>{recordManufacturer(record)}</span>
                            </div>
                            <span className={`equipment-status equipment-status-${status}`}>
                              {statusLabel(status)}
                            </span>
                          </header>
                          <dl>
                            <div><dt>Potência</dt><dd>{metrics.primary}</dd></div>
                            <div><dt>{tab === "module" ? "Voc / Vmp" : "MPPTs"}</dt><dd>{metrics.secondary}</dd></div>
                            <div><dt>{tab === "module" ? "Isc / Imp" : "Tensão CC"}</dt><dd>{metrics.tertiary}</dd></div>
                          </dl>
                          <footer>
                            <span className="equipment-source-badge">{sourceLabel(record)}</span>
                            <button
                              className="button button-secondary"
                              type="button"
                              onClick={() => showDetail(record)}
                            >
                              Ver ficha
                            </button>
                          </footer>
                        </article>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="equipment-catalog-empty">
                  <strong>Nenhum equipamento encontrado</strong>
                  <p>Ajuste os filtros ou importe um arquivo técnico.</p>
                  <div>
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => {
                        setQuery("");
                        setSourceFilter("all");
                        setStatusFilter("all");
                      }}
                    >
                      Limpar filtros
                    </button>
                    <button
                      className="button button-primary"
                      type="button"
                      onClick={(event) => openImport(event.currentTarget)}
                    >
                      Importar PAN/OND
                    </button>
                  </div>
                </div>
              )}
            </div>

            {selectedRecord ? (
              <EquipmentDetail
                key={recordId(selectedRecord)}
                containerRef={detailRef}
                record={selectedRecord}
                tab={tab}
                onClose={() => setSelectedId(null)}
                onDownload={() => downloadOriginal(selectedRecord)}
                onDelete={() => void deleteRecord(selectedRecord)}
                governance={governance}
                onGovernanceChanged={refreshGovernance}
                onInmetroVerification={(result) =>
                  onInmetroVerification(selectedRecord, result)
                }
              />
            ) : (
              <aside className="equipment-detail equipment-detail-empty">
                <span className="eyebrow">FICHA TÉCNICA</span>
                <strong>Selecione um equipamento</strong>
                <p>
                  Veja parâmetros normalizados, origem, limitações do motor e
                  pendências antes de usar um cadastro no projeto.
                </p>
              </aside>
            )}
          </div>
        </section>
      </div>

      <p className="sr-only" aria-live="polite">{liveMessage}</p>

      {importOpen && (
        <div
          className="equipment-dialog-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeImport();
          }}
        >
          <section
            className="equipment-import-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            aria-describedby={dialogDescriptionId}
            ref={dialogRef}
          >
            <header className="equipment-dialog-header">
              <div>
                <span className="eyebrow">IMPORTAÇÃO LOCAL</span>
                <h2 id={dialogTitleId}>Importar arquivos PAN/OND</h2>
              </div>
              <button
                className="modal-close"
                type="button"
                aria-label="Fechar importação"
                data-import-autofocus
                onClick={closeImport}
              >
                ×
              </button>
            </header>

            <div className="equipment-dialog-body">
              <div className="equipment-import-notice" id={dialogDescriptionId}>
                <strong>Processado somente neste navegador</strong>
                <p>
                  Suporte inicial para arquivos textuais da família 6.40 ou
                  posterior. Binários são rejeitados. Como o formato é interno,
                  a leitura é best-effort e campos não usados permanecem
                  identificados para revisão.
                </p>
              </div>

              {importError && (
                <div
                  className="equipment-import-alert"
                  role="alert"
                  tabIndex={-1}
                  ref={alertRef}
                >
                  <strong>Não foi possível concluir</strong>
                  <span>{importError}</span>
                </div>
              )}

              {importResult ? (
                <div className="equipment-import-result" role="status">
                  <span>{importResult.imported}</span>
                  <div>
                    <strong>Importação concluída</strong>
                    <p>
                      {importResult.imported} registro(s) salvo(s).{importResult.failed
                        ? ` ${importResult.failed} arquivo(s) permaneceu(ram) com erro.`
                        : " Todos os arquivos foram interpretados."}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <label className="equipment-dropzone">
                    <input
                      ref={fileInputRef}
                      className="sr-only"
                      type="file"
                      accept=".pan,.ond,text/plain"
                      multiple
                      onChange={(event) => void handleFiles(event)}
                    />
                    <strong>Selecione arquivos .PAN ou .OND</strong>
                    <span>
                      Escolha um ou vários arquivos. Nenhum conteúdo é enviado
                      para um servidor.
                    </span>
                    <b>Escolher arquivos</b>
                  </label>

                  <fieldset className="equipment-ond-unit">
                    <legend>Potência nominal em arquivos OND</legend>
                    <label>
                      <input
                        type="radio"
                        name="ond-power-unit"
                        value="kw"
                        checked={ondPowerUnit === "kw"}
                        onChange={() => {
                          setOndPowerUnit("kw");
                          setOndUnitConfirmed(false);
                        }}
                      />
                      Interpretar como kW
                    </label>
                    <label>
                      <input
                        type="radio"
                        name="ond-power-unit"
                        value="w"
                        checked={ondPowerUnit === "w"}
                        onChange={() => {
                          setOndPowerUnit("w");
                          setOndUnitConfirmed(false);
                        }}
                      />
                      Interpretar como W
                    </label>
                    <p>
                      Confirme a unidade pelo datasheet. Alterar a opção não
                      modifica o lote até você reanalisar.
                    </p>
                    {(containsInverterImport ||
                      (parsing &&
                        importFiles.some((file) =>
                          file.name.toLowerCase().endsWith(".ond"),
                        ))) && (
                      <button
                        className="button button-secondary"
                        type="button"
                        onClick={() => void reparseFiles()}
                      >
                        Confirmar e reanalisar em {ondPowerUnit === "kw" ? "kW" : "W"}
                      </button>
                    )}
                  </fieldset>

                  <div className="equipment-import-live" aria-live="polite" aria-atomic="true">
                    {parsing ? "Analisando os arquivos…" : liveMessage}
                  </div>

                  {candidates.length > 0 && (
                    <div className="equipment-import-file-list" aria-label="Resultado por arquivo">
                      {candidates.map((candidate) => {
                        const status = candidateStatus(candidate);
                        const issues = candidate.record
                          ? recordIssues(candidate.record)
                          : [];
                        return (
                          <article className="equipment-import-file" key={candidate.id}>
                            <header>
                              <div>
                                <strong>{candidate.fileName}</strong>
                                <span>
                                  {candidateKindLabel(candidate)}
                                  {candidate.encoding ? ` · ${candidate.encoding}` : ""}
                                </span>
                              </div>
                              <span className={`equipment-status equipment-status-${status.token}`}>
                                {status.label}
                              </span>
                            </header>
                            {candidate.error ? (
                              <p className="equipment-file-error">{candidate.error}</p>
                            ) : candidate.record ? (
                              <>
                                <p>
                                  {recordManufacturer(candidate.record)} · {recordModel(candidate.record)}
                                </p>
                                {issues.length > 0 && (
                                  <ul>
                                    {issues.slice(0, 3).map((issue) => (
                                      <li key={issue.id}>{issue.message}</li>
                                    ))}
                                  </ul>
                                )}
                              </>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            <footer className="equipment-dialog-footer">
              <button className="button button-secondary" type="button" onClick={closeImport}>
                {importResult ? "Fechar" : "Cancelar"}
              </button>
              {!importResult && (
                <button
                  className="button button-primary"
                  type="button"
                  disabled={parsing || importing}
                  onClick={() => void commitImport()}
                >
                  {importing
                    ? "Salvando…"
                    : `Salvar ${candidates.filter((candidate) => candidate.record).length} registro(s)`}
                </button>
              )}
            </footer>
          </section>
        </div>
      )}
    </>
  );
}

type EquipmentDetailProps = {
  record: CatalogRecord;
  tab: CatalogTab;
  containerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onDownload: () => void;
  onDelete: () => void;
  governance: GovernanceOverview | null;
  onGovernanceChanged: () => Promise<void>;
  onInmetroVerification: (result: InmetroLookupResult) => void | Promise<void>;
};

const EquipmentDetail = function EquipmentDetail({
  record,
  tab,
  containerRef,
  onClose,
  onDownload,
  onDelete,
  governance,
  onGovernanceChanged,
  onInmetroVerification,
}: EquipmentDetailProps) {
  const metrics = recordMetrics(record, tab);
  const status = recordStatus(record);
  const issues = recordIssues(record);
  const advanced = presentAdvancedFields(record);
  const imported = isImported(record);
  const originalAvailable = Boolean(rawText(record));
  const detailTitleId = `equipment-detail-${recordId(record).replace(/[^a-zA-Z0-9_-]/g, "-")}`;

  return (
    <aside
      className="equipment-detail"
      aria-labelledby={detailTitleId}
      ref={containerRef}
      tabIndex={-1}
    >
      <header className="equipment-detail-header">
        <div>
          <span className="eyebrow">FICHA TÉCNICA</span>
          <h2 id={detailTitleId}>{recordModel(record)}</h2>
          <p>{recordManufacturer(record)}</p>
        </div>
        <button className="modal-close" type="button" aria-label="Fechar ficha" onClick={onClose}>
          ×
        </button>
      </header>

      <div className="equipment-detail-badges">
        <span className={`equipment-status equipment-status-${status}`}>
          Técnico: {statusLabel(status)}
        </span>
        <span className="equipment-motor-badge">Motor: {motorLabel(record)}</span>
        <span className="equipment-regulatory-badge">{regulatoryLabel(record)}</span>
      </div>

      <dl className="equipment-detail-metrics">
        {metrics.detail.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <section className="equipment-detail-section">
        <h3>Origem e revisão</h3>
        <dl className="equipment-provenance">
          <div><dt>Fonte</dt><dd>{sourceLabel(record)}</dd></div>
          <div><dt>Arquivo</dt><dd>{provenanceValue(record, [["fileName"]])}</dd></div>
          <div><dt>Formato</dt><dd>{provenanceValue(record, [["pvsystVersion"], ["formatVersion"], ["version"]])}</dd></div>
          <div><dt>Revisão</dt><dd>{recordRevision(record)}</dd></div>
          <div><dt>Checksum</dt><dd>{provenanceValue(record, [["rawFingerprint"], ["checksum"], ["fingerprint"]])}</dd></div>
          <div><dt>Importado em</dt><dd>{provenanceValue(record, [["importedAt"]])}</dd></div>
        </dl>
      </section>

      <section className="equipment-detail-section">
        <h3>Uso pelo PVBR</h3>
        <div className="equipment-support-grid">
          <div>
            <strong>Usado agora</strong>
            <ul>
              {usedFields(tab).map((field) => <li key={field}>{field}</li>)}
            </ul>
          </div>
          <div>
            <strong>Preservado, não calculado</strong>
            {advanced.length ? (
              <ul>{advanced.map((field) => <li key={field}>{field}</li>)}</ul>
            ) : (
              <p>Nenhum parâmetro físico reconhecido ficou fora do cálculo.</p>
            )}
          </div>
        </div>
        <p className="equipment-engine-note">
          {advanced.length
            ? "Esta revisão permanece bloqueada para simulação até que os parâmetros preservados acima participem do motor."
            : tab === "module"
              ? "Os parâmetros PAN reconhecidos desta revisão alimentam diretamente a curva I–V e o dimensionamento elétrico."
              : "As curvas e os limites OND reconhecidos desta revisão alimentam diretamente a conversão e o ponto de operação."}
        </p>
      </section>

      <section className="equipment-detail-section">
        <h3>Validações</h3>
        {issues.length ? (
          <ul className="equipment-detail-issues">
            {issues.map((issue) => (
              <li className={`equipment-issue-${issue.severity}`} key={issue.id}>
                {issue.message}
              </li>
            ))}
          </ul>
        ) : (
          <p className="equipment-no-issues">
            Nenhuma inconsistência estrutural foi encontrada. Isso não equivale
            a certificação ou validação de fabricante.
          </p>
        )}
      </section>

      <InmetroRegistryPanel
        record={record}
        manufacturer={recordManufacturer(record)}
        model={recordModel(record)}
        onVerification={onInmetroVerification}
      />

      <EquipmentQualificationPanel
        fingerprint={recordFingerprint(record)}
        governance={governance}
        onChanged={onGovernanceChanged}
      />

      {imported && (
        <footer className="equipment-detail-actions">
          {originalAvailable ? (
            <button className="button button-secondary" type="button" onClick={onDownload}>
              Baixar texto importado
            </button>
          ) : (
            <span>O texto importado não foi preservado nesta revisão.</span>
          )}
          <button className="button equipment-delete-button" type="button" onClick={onDelete}>
            Excluir revisão
          </button>
        </footer>
      )}
    </aside>
  );
};

function InmetroRegistryPanel({
  record,
  manufacturer,
  model,
  onVerification,
}: {
  record: CatalogRecord;
  manufacturer: string;
  model: string;
  onVerification: (result: InmetroLookupResult) => void | Promise<void>;
}) {
  const inputId = useId();
  const savedEvidence = latestInmetroEquipmentEvidence(record);
  const [registrationNumber, setRegistrationNumber] = useState(
    savedEvidence?.verification.registrationNumber ?? "",
  );
  const [state, setState] = useState<"idle" | "loading" | "error" | "ready">(
    savedEvidence ? "ready" : "idle",
  );
  const [persistenceState, setPersistenceState] = useState<
    "idle" | "saving" | "saved" | "error"
  >(savedEvidence ? "saved" : "idle");
  const [error, setError] = useState("");
  const [result, setResult] = useState<InmetroLookupResult | null>(
    savedEvidence?.verification ?? null,
  );
  const normalizedRegistration = registrationNumber.trim().replace(/\s+/g, "");
  const registrationIsValid = /^\d{6}\/\d{4}$/.test(normalizedRegistration);

  const verify = async () => {
    if (!registrationIsValid || state === "loading") return;
    setState("loading");
    setPersistenceState("idle");
    setError("");
    setResult(null);
    const parameters = new URLSearchParams({
      registration: normalizedRegistration,
      brand: manufacturer,
      model,
    });
    try {
      const response = await fetch(`/api/inmetro?${parameters.toString()}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as InmetroLookupResult & {
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "Consulta não concluída.");
      setResult(payload);
      setState("ready");
      setPersistenceState("saving");
      try {
        await onVerification(payload);
        setPersistenceState("saved");
      } catch {
        setPersistenceState("error");
      }
    } catch (lookupError) {
      setError(
        lookupError instanceof Error
          ? lookupError.message
          : "Não foi possível consultar o Inmetro agora.",
      );
      setState("error");
    }
  };

  const resultClass = result?.assessment === "verified"
    ? "equipment-inmetro-result-verified"
    : result?.assessment === "active-restriction"
      ? "equipment-inmetro-result-warning"
      : "equipment-inmetro-result-error";

  return (
    <section className="equipment-detail-section equipment-inmetro-section">
      <h3>Registro de Objeto — Inmetro</h3>
      <p>
        Consulte o número oficial e reconcilie o modelo <strong>{model}</strong>
        {manufacturer ? ` de ${manufacturer}` : ""} com o histórico público.
      </p>
      <div className="equipment-inmetro-form">
        <label htmlFor={inputId}>
          <span>Número do registro</span>
          <input
            id={inputId}
            inputMode="numeric"
            value={registrationNumber}
            onChange={(event) => setRegistrationNumber(event.target.value.slice(0, 11))}
            placeholder="000000/0000"
            aria-describedby={`${inputId}-help`}
          />
        </label>
        <button
          className="button button-secondary"
          type="button"
          disabled={!registrationIsValid || state === "loading"}
          onClick={() => void verify()}
        >
          {state === "loading" ? "Consultando…" : "Consultar base oficial"}
        </button>
      </div>
      <small id={`${inputId}-help`}>
        A consulta é pontual e usa registro.inmetro.gov.br. Nenhum resultado é inferido por fabricante.
      </small>
      {state === "error" ? <p className="equipment-inmetro-error" role="alert">{error}</p> : null}
      {persistenceState === "saving" ? <p className="equipment-inmetro-persistence" role="status">Vinculando a consulta à revisão do equipamento…</p> : null}
      {persistenceState === "saved" && result ? <p className="equipment-inmetro-persistence equipment-inmetro-persistence-saved" role="status">Consulta vinculada ao catálogo e aos projetos que usam esta revisão.</p> : null}
      {persistenceState === "error" ? <p className="equipment-inmetro-error" role="alert">A consulta foi concluída, mas não pôde ser persistida neste navegador.</p> : null}
      {result ? (
        <article className={`equipment-inmetro-result ${resultClass}`} aria-live="polite">
          <header>
            <div>
              <span>{result.isRegisteredForUse ? "MODELO LOCALIZADO" : "REVISÃO NECESSÁRIA"}</span>
              <strong>{result.assessmentMessage}</strong>
            </div>
            <a href={result.sourceUrl} target="_blank" rel="noreferrer">Abrir no Inmetro ↗</a>
          </header>
          <dl>
            <div><dt>Registro</dt><dd>{result.registrationNumber}</dd></div>
            <div><dt>Status</dt><dd>{result.statusLabel}</dd></div>
            <div><dt>Concessão</dt><dd>{result.grantedAt ?? "Não informada"}</dd></div>
            <div><dt>Validade</dt><dd>{result.validUntil ?? "Não informada"}</dd></div>
            <div><dt>Portaria</dt><dd>{result.ordinance}</dd></div>
            <div><dt>Detentor</dt><dd>{result.holder}</dd></div>
            <div><dt>Fabricante oficial</dt><dd>{result.manufacturer}</dd></div>
            <div><dt>Modelo no registro</dt><dd>{result.matchedProduct?.model ?? "Não localizado"}</dd></div>
          </dl>
          {result.brandMatches === false ? (
            <p>
              A marca do item encontrado difere do nome de fabricante no catálogo. Confira a cadeia fabricante–marca no documento oficial.
            </p>
          ) : null}
          <small>
            Consultado em {new Date(result.checkedAt).toLocaleString("pt-BR")}. Registro ativo não valida os parâmetros PAN/OND nem substitui o datasheet.
          </small>
          {(record.inmetroVerifications?.length ?? 0) > 1 ? (
            <small>{record.inmetroVerifications?.length} consultas preservadas no histórico desta revisão.</small>
          ) : null}
        </article>
      ) : null}
    </section>
  );
}

function EquipmentQualificationPanel({
  fingerprint,
  governance,
  onChanged,
}: {
  fingerprint: string;
  governance: GovernanceOverview | null;
  onChanged: () => Promise<void>;
}) {
  const eligibleOrganizations = governance?.organizations.filter((organization) =>
    organization.status === "active" && ["owner", "admin", "reviewer"].includes(organization.role),
  ) ?? [];
  const [organizationId, setOrganizationId] = useState(eligibleOrganizations[0]?.id ?? "");
  const [status, setStatus] = useState<"technically-reviewed" | "third-party-certified">("technically-reviewed");
  const [standard, setStandard] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "error" | "saved">("idle");
  const qualifications = governance?.qualifications.filter((item) => item.equipmentFingerprint === fingerprint) ?? [];
  const selectedOrganizationId = organizationId || eligibleOrganizations[0]?.id || "";

  const qualify = async () => {
    if (!fingerprint || !selectedOrganizationId || !standard.trim() || !evidenceUrl.trim()) return;
    setState("saving");
    try {
      await governanceAction({
        action: "qualify-equipment",
        organizationId: selectedOrganizationId,
        fingerprint,
        status,
        standard,
        evidenceUrl,
        validUntil: status === "third-party-certified" && validUntil
          ? new Date(`${validUntil}T23:59:59Z`).getTime()
          : null,
      });
      await onChanged();
      setState("saved");
    } catch {
      setState("error");
    }
  };

  return <section className="equipment-detail-section equipment-qualification-section">
    <h3>Qualificação e evidência externa</h3>
    {qualifications.length ? <div className="equipment-qualification-list">{qualifications.map((qualification) => <a key={`${qualification.organizationId}-${qualification.reviewedAt}`} href={qualification.evidenceUrl} target="_blank" rel="noreferrer"><strong>{qualification.status === "third-party-certified" ? "Certificado por terceira parte" : "Revisado tecnicamente"}</strong><span>{qualification.standard} · {new Date(qualification.reviewedAt).toLocaleDateString("pt-BR")}{qualification.validUntil ? ` · válido até ${new Date(qualification.validUntil).toLocaleDateString("pt-BR")}` : ""}</span></a>)}</div> : <p>Nenhuma evidência de qualificação foi registrada por suas organizações.</p>}
    {eligibleOrganizations.length ? <div className="equipment-qualification-form">
      <label><span>Organização</span><select value={selectedOrganizationId} onChange={(event) => setOrganizationId(event.target.value)}>{eligibleOrganizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name} · {organization.role}</option>)}</select></label>
      <label><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="technically-reviewed">Revisado tecnicamente</option><option value="third-party-certified">Certificado por terceira parte</option></select></label>
      <label><span>Norma/procedimento</span><input value={standard} onChange={(event) => setStandard(event.target.value)} placeholder="IEC, Inmetro ou procedimento interno" /></label>
      <label><span>URL HTTPS da evidência</span><input type="url" value={evidenceUrl} onChange={(event) => setEvidenceUrl(event.target.value)} placeholder="https://.../laudo.pdf" /></label>
      {status === "third-party-certified" && <label><span>Validade</span><input type="date" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} /></label>}
      <button className="button button-secondary" type="button" disabled={state === "saving" || !fingerprint || !standard.trim() || !evidenceUrl.trim()} onClick={() => void qualify()}>{state === "saving" ? "Registrando…" : "Registrar evidência"}</button>
      {state === "error" && <p role="alert">A evidência não foi aceita. Confira URL, papel e validade.</p>}
      {state === "saved" && <p role="status">Qualificação registrada no D1.</p>}
    </div> : <p>Entre com uma conta que tenha papel owner, admin ou reviewer em uma organização para qualificar este equipamento.</p>}
    <small>Importação, revisão interna e certificação externa são estados separados. O PVBR não consulta nem atesta automaticamente Inmetro, IEC ou fabricante.</small>
  </section>;
}
