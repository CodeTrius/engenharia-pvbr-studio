import type {
  HourlySimulationTraceRecord,
  SimulationResult,
} from "./simulation.ts";

/**
 * Persistência da trilha horária, e comparação de variantes sem recalcular.
 *
 * A trilha era descartada antes de gravar — `withoutHourlyTrace` existe por
 * isso — porque um ano dela passa de 4 MB em JSON e a cota do `localStorage`
 * fica em torno de 5 MB. A conclusão certa daquele número não era "não dá para
 * guardar", e sim "JSON no `localStorage` é o lugar errado".
 *
 * DUAS DECISÕES SUSTENTAM ESTE ARQUIVO.
 *
 * 1. FLOAT64, E NÃO FLOAT32. Float32 cortaria 1,2 MB e pareceria esperto, mas
 *    daria ~7 dígitos significativos. Esta base fecha a cascata de perdas com
 *    desvio ZERO contra a energia anual; reler uma trilha truncada e somá-la
 *    deixaria de reproduzir o número impresso no relatório, e um relatório que
 *    não fecha consigo mesmo vale menos que 1,2 MB.
 *
 * 2. A ORDEM DOS CAMPOS É O ESQUEMA. Num formato colunar, inserir um campo no
 *    meio desloca todas as colunas seguintes: o `afterLidKwh` de um blob antigo
 *    viraria `afterLetidKwh` sem nada estourar. Por isso a lista de campos tem
 *    impressão digital gravada junto, e a decodificação RECUSA quando ela não
 *    confere — em vez de devolver números plausíveis e errados.
 *
 * Resultado: 2,48 MB por variante-ano, contra mais de 4 MB em JSON, sem perda
 * de precisão, no IndexedDB — que não tem a cota de 5 MB do `localStorage` e
 * já é usado por `equipment-storage`.
 */

export const HOURLY_TRACE_CODEC_VERSION = "PVBR Hourly Trace Codec 1.0";

export const HOURLY_TRACE_LIMITATIONS = [
  "O formato é colunar e posicional: a ordem dos campos faz parte do esquema. Inserir, remover ou reordenar um campo invalida os blobs gravados, e a decodificação recusa em vez de deslocar colunas.",
  "A trilha gravada é a do motor que a produziu. Trocar de versão do motor muda o significado dos números sem mudar o formato, então a comparação entre variantes exige que as duas tenham o mesmo `modelVersion`.",
  "Não há compactação. Um ano ocupa 2,48 MB; dez variantes ocupam cerca de 25 MB. O IndexedDB comporta isso com folga, mas o navegador pode despejar o banco sob pressão de disco, e a trilha é recalculável por definição.",
  "A comparação é hora a hora sobre o MESMO calendário. Variantes com número de registros diferente são recusadas: parear por índice séries de tamanhos distintos alinharia janeiro de uma com fevereiro da outra.",
  "Booleanos são gravados como bits de uma máscara por hora. Acrescentar um quinto sinalizador exige subir a versão do codec.",
] as const;

/**
 * A ordem abaixo É o layout do arquivo. Qualquer mudança aqui tem de vir
 * acompanhada de uma subida em `HOURLY_TRACE_CODEC_VERSION`.
 */
export const HOURLY_TRACE_NUMERIC_FIELDS = [
  "hourIndex",
  "month",
  "day",
  "dayOfYear",
  "hourCenter",
  "ghiKwhM2",
  "poaKwhM2",
  "poaAfterHorizonKwhM2",
  "poaAfterNearShadingKwhM2",
  "effectivePoaKwhM2",
  "idealDcKwh",
  "afterHorizonKwh",
  "afterNearShadingKwh",
  "afterIamKwh",
  "afterBifacialKwh",
  "afterSoilingKwh",
  "temperatureAdjustedDcKwh",
  "afterNearShadingElectricalKwh",
  "afterModuleQualityKwh",
  "afterLidKwh",
  "afterLetidKwh",
  "afterMismatchKwh",
  "afterDcWiringKwh",
  "afterOperatingPointKwh",
  "inverterUnclippedKwh",
  "inverterClippedKwh",
  "afterAvailabilityKwh",
  "afterReactivePowerKwh",
  "afterAcWiringKwh",
  "afterTransformerKwh",
  "afterAuxiliaryKwh",
  "afterGridLimitKwh",
  "pvGenerationKwh",
  "exportKwh",
  "gridImportKwh",
  "netGridEnergyKwh",
  "consumptionKwh",
] as const satisfies readonly (keyof HourlySimulationTraceRecord)[];

export const HOURLY_TRACE_BOOLEAN_FIELDS = [
  "unavailable",
  "mpptVoltageClamped",
  "mpptCurrentClamped",
  "mpptOvervoltageBlocked",
] as const satisfies readonly (keyof HourlySimulationTraceRecord)[];

/**
 * Impressão digital determinística da lista de campos. Não precisa ser
 * criptográfica: o trabalho dela é apontar divergência de esquema, e não
 * resistir a adversário.
 */
export function hourlyTraceFieldsFingerprint(): string {
  const joined = [
    HOURLY_TRACE_CODEC_VERSION,
    ...HOURLY_TRACE_NUMERIC_FIELDS,
    "|",
    ...HOURLY_TRACE_BOOLEAN_FIELDS,
  ].join(",");
  let hash = 2166136261;
  for (let index = 0; index < joined.length; index += 1) {
    hash ^= joined.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `trace-${hash.toString(16).padStart(8, "0")}-${
    HOURLY_TRACE_NUMERIC_FIELDS.length
  }n${HOURLY_TRACE_BOOLEAN_FIELDS.length}b`;
}

export type EncodedHourlyTrace = {
  codecVersion: string;
  fieldsFingerprint: string;
  recordCount: number;
  /** Float64 colunar: campo 0 inteiro, depois campo 1, e assim por diante. */
  numeric: ArrayBuffer;
  /** Um byte por hora; cada booleano ocupa um bit, na ordem declarada. */
  flags: ArrayBuffer;
};

export function encodeHourlyTrace(
  trace: readonly HourlySimulationTraceRecord[],
): EncodedHourlyTrace {
  const count = trace.length;
  const numeric = new Float64Array(HOURLY_TRACE_NUMERIC_FIELDS.length * count);
  const flags = new Uint8Array(count);

  for (let field = 0; field < HOURLY_TRACE_NUMERIC_FIELDS.length; field += 1) {
    const name = HOURLY_TRACE_NUMERIC_FIELDS[field];
    const offset = field * count;
    for (let hour = 0; hour < count; hour += 1) {
      numeric[offset + hour] = trace[hour][name] as number;
    }
  }

  for (let hour = 0; hour < count; hour += 1) {
    let mask = 0;
    for (let bit = 0; bit < HOURLY_TRACE_BOOLEAN_FIELDS.length; bit += 1) {
      if (trace[hour][HOURLY_TRACE_BOOLEAN_FIELDS[bit]]) mask |= 1 << bit;
    }
    flags[hour] = mask;
  }

  return {
    codecVersion: HOURLY_TRACE_CODEC_VERSION,
    fieldsFingerprint: hourlyTraceFieldsFingerprint(),
    recordCount: count,
    numeric: numeric.buffer,
    flags: flags.buffer,
  };
}

export type HourlyTraceDecodeResult = {
  records: HourlySimulationTraceRecord[] | null;
  errors: string[];
};

/**
 * Decodifica, ou RECUSA.
 *
 * Nenhum destes casos devolve registros parciais: um blob de esquema diferente
 * decodificado "do jeito que der" produz números com nome errado, que é pior
 * que nenhum número — e indistinguível de dado bom a olho nu.
 */
export function decodeHourlyTrace(
  encoded: EncodedHourlyTrace,
): HourlyTraceDecodeResult {
  const errors: string[] = [];
  const expectedFingerprint = hourlyTraceFieldsFingerprint();

  if (encoded.codecVersion !== HOURLY_TRACE_CODEC_VERSION) {
    errors.push(
      `Trilha gravada pelo codec ${encoded.codecVersion}; este programa lê ${HOURLY_TRACE_CODEC_VERSION}.`,
    );
  }
  if (encoded.fieldsFingerprint !== expectedFingerprint) {
    errors.push(
      `A lista de campos mudou desde a gravação (${encoded.fieldsFingerprint} ≠ ${expectedFingerprint}). Em formato colunar isso desloca colunas, então a trilha é recusada em vez de lida torta.`,
    );
  }
  if (!Number.isInteger(encoded.recordCount) || encoded.recordCount < 0) {
    errors.push("Contagem de registros inválida na trilha gravada.");
  }
  if (errors.length) return { records: null, errors };

  const count = encoded.recordCount;
  const expectedNumeric = HOURLY_TRACE_NUMERIC_FIELDS.length * count * 8;
  if (encoded.numeric.byteLength !== expectedNumeric) {
    errors.push(
      `O bloco numérico tem ${encoded.numeric.byteLength} bytes; ${expectedNumeric} eram esperados para ${count} horas.`,
    );
  }
  if (encoded.flags.byteLength !== count) {
    errors.push(
      `A máscara de sinalizadores tem ${encoded.flags.byteLength} bytes; ${count} eram esperados.`,
    );
  }
  if (errors.length) return { records: null, errors };

  const numeric = new Float64Array(encoded.numeric);
  const flags = new Uint8Array(encoded.flags);
  const records: HourlySimulationTraceRecord[] = new Array(count);

  for (let hour = 0; hour < count; hour += 1) {
    const record = {} as Record<string, number | boolean>;
    for (let field = 0; field < HOURLY_TRACE_NUMERIC_FIELDS.length; field += 1) {
      record[HOURLY_TRACE_NUMERIC_FIELDS[field]] = numeric[field * count + hour];
    }
    const mask = flags[hour];
    for (let bit = 0; bit < HOURLY_TRACE_BOOLEAN_FIELDS.length; bit += 1) {
      record[HOURLY_TRACE_BOOLEAN_FIELDS[bit]] = (mask & (1 << bit)) !== 0;
    }
    records[hour] = record as unknown as HourlySimulationTraceRecord;
  }

  return { records, errors: [] };
}

export function encodedHourlyTraceByteLength(encoded: EncodedHourlyTrace): number {
  return encoded.numeric.byteLength + encoded.flags.byteLength;
}

/* -------------------------------------------------------------------------- */
/*  Comparação entre variantes, sem recalcular                                 */
/* -------------------------------------------------------------------------- */

export type StoredTraceIdentity = {
  projectId: string;
  variantKey: string;
  label: string;
  modelVersion: string;
  savedAt: string;
  annualEnergyKwh: number;
};

export type HourlyTraceFieldDelta = {
  field: (typeof HOURLY_TRACE_NUMERIC_FIELDS)[number];
  leftTotal: number;
  rightTotal: number;
  deltaTotal: number;
  deltaPercent: number;
  /** Hora de maior diferença absoluta, para abrir o caso concreto. */
  worstHourIndex: number;
  worstHourDelta: number;
};

export type HourlyTraceComparison = {
  codecVersion: string;
  recordCount: number;
  fields: HourlyTraceFieldDelta[];
  /** Horas em que algum sinalizador difere entre as duas variantes. */
  flagDivergenceHours: number[];
};

export type HourlyTraceComparisonResult = {
  comparison: HourlyTraceComparison | null;
  errors: string[];
};

/**
 * Compara duas trilhas já gravadas.
 *
 * É o ponto do arquivo: responder "o que mudou entre as variantes?" lendo o que
 * foi guardado, em vez de rodar 8.760 horas duas vezes a cada pergunta.
 */
export function compareHourlyTraces(
  left: { identity: StoredTraceIdentity; records: readonly HourlySimulationTraceRecord[] },
  right: { identity: StoredTraceIdentity; records: readonly HourlySimulationTraceRecord[] },
): HourlyTraceComparisonResult {
  const errors: string[] = [];

  if (left.records.length !== right.records.length) {
    errors.push(
      `As trilhas têm ${left.records.length} e ${right.records.length} horas. Parear por índice séries de tamanhos diferentes alinharia meses distintos, então a comparação é recusada.`,
    );
  }
  if (left.identity.modelVersion !== right.identity.modelVersion) {
    errors.push(
      `Motores diferentes (${left.identity.modelVersion} × ${right.identity.modelVersion}): o formato é o mesmo, mas o significado dos números pode não ser.`,
    );
  }
  if (errors.length) return { comparison: null, errors };

  const count = left.records.length;
  const fields: HourlyTraceFieldDelta[] = [];

  for (const field of HOURLY_TRACE_NUMERIC_FIELDS) {
    // Índice, mês e dia descrevem o calendário, e não resultado: compará-los
    // produziria linhas de delta zero que só empurram o que importa para baixo.
    if (
      field === "hourIndex" ||
      field === "month" ||
      field === "day" ||
      field === "dayOfYear" ||
      field === "hourCenter"
    ) {
      continue;
    }
    let leftTotal = 0;
    let rightTotal = 0;
    let worstHourIndex = -1;
    let worstHourDelta = 0;
    for (let hour = 0; hour < count; hour += 1) {
      const a = left.records[hour][field] as number;
      const b = right.records[hour][field] as number;
      leftTotal += a;
      rightTotal += b;
      const delta = b - a;
      if (Math.abs(delta) > Math.abs(worstHourDelta)) {
        worstHourDelta = delta;
        worstHourIndex = hour;
      }
    }
    const deltaTotal = rightTotal - leftTotal;
    fields.push({
      field,
      leftTotal,
      rightTotal,
      deltaTotal,
      deltaPercent: leftTotal !== 0 ? (deltaTotal / Math.abs(leftTotal)) * 100 : 0,
      worstHourIndex,
      worstHourDelta,
    });
  }

  const flagDivergenceHours: number[] = [];
  for (let hour = 0; hour < count; hour += 1) {
    for (const flag of HOURLY_TRACE_BOOLEAN_FIELDS) {
      if (left.records[hour][flag] !== right.records[hour][flag]) {
        flagDivergenceHours.push(hour);
        break;
      }
    }
  }

  return {
    comparison: {
      codecVersion: HOURLY_TRACE_CODEC_VERSION,
      recordCount: count,
      fields,
      flagDivergenceHours,
    },
    errors: [],
  };
}

/**
 * Chave estável da variante dentro de um projeto. Deriva da identidade da
 * execução, e não de um contador, para que regravar a MESMA variante substitua
 * a trilha em vez de acumular cópias.
 */
export function hourlyTraceVariantKey(result: SimulationResult): string {
  // O `inputFingerprint` é a serialização INTEIRA das entradas — quase 6 kB de
  // JSON. Usá-lo cru como chave incharia o índice do IndexedDB e apareceria
  // cru na tela. Aqui ele é condensado, com duas sementes diferentes para que
  // 64 bits de dispersão cubram as poucas variantes de um projeto com folga.
  const fingerprint = result.inputFingerprint ?? "sem-fingerprint";
  const digest = `${fnv1a(fingerprint, 2166136261)}${fnv1a(fingerprint, 2246822519)}`;
  return `${result.modelVersion ?? "sem-versao"}@${digest}`;
}

function fnv1a(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/* -------------------------------------------------------------------------- */
/*  Persistência em IndexedDB                                                  */
/* -------------------------------------------------------------------------- */

/*
 * IndexedDB, e não `localStorage`. A cota de ~5 MB do `localStorage` é o que
 * levou a trilha a ser descartada; o IndexedDB guarda ArrayBuffer nativamente e
 * trabalha na ordem de centenas de MB. O padrão aqui segue `equipment-storage`,
 * que já usa o mesmo mecanismo nesta base.
 */

const TRACE_DATABASE_NAME = "pvbr-simulation-traces";
const TRACE_DATABASE_VERSION = 1;
const TRACE_STORE = "hourly-traces";
const TRACE_PROJECT_INDEX = "project-id";

/**
 * Teto de trilhas por projeto. A 2,5 MB cada, dez variantes ocupam ~25 MB —
 * suficiente para comparar as alternativas de um estudo, e longe de qualquer
 * cota razoável. Passando disso, a MAIS ANTIGA sai: guardar tudo para sempre
 * trocaria um problema de cota por outro, só que mais tarde.
 */
export const HOURLY_TRACE_RETENTION_PER_PROJECT = 10;

export class HourlyTraceStorageError extends Error {
  readonly code:
    | "storage-unavailable"
    | "database-open-failed"
    | "load-failed"
    | "save-failed"
    | "delete-failed"
    | "decode-refused";
  readonly cause?: unknown;

  constructor(
    code: HourlyTraceStorageError["code"],
    message: string,
    cause?: unknown,
  ) {
    super(message);
    this.name = "HourlyTraceStorageError";
    this.code = code;
    this.cause = cause;
  }
}

export type StoredHourlyTrace = StoredTraceIdentity & {
  storageKey: string;
  byteLength: number;
  encoded: EncodedHourlyTrace;
};

function traceStorageFactory(): IDBFactory {
  if (typeof window === "undefined" || !window.indexedDB) {
    throw new HourlyTraceStorageError(
      "storage-unavailable",
      "Guardar a trilha horária requer IndexedDB em um navegador compatível.",
    );
  }
  return window.indexedDB;
}

function openTraceDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = traceStorageFactory().open(
        TRACE_DATABASE_NAME,
        TRACE_DATABASE_VERSION,
      );
    } catch (error) {
      reject(
        error instanceof HourlyTraceStorageError
          ? error
          : new HourlyTraceStorageError(
              "database-open-failed",
              "Não foi possível abrir o arquivo local de trilhas horárias.",
              error,
            ),
      );
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (database.objectStoreNames.contains(TRACE_STORE)) {
        database.deleteObjectStore(TRACE_STORE);
      }
      const store = database.createObjectStore(TRACE_STORE, {
        keyPath: "storageKey",
      });
      store.createIndex(TRACE_PROJECT_INDEX, "projectId", { unique: false });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        new HourlyTraceStorageError(
          "database-open-failed",
          "Não foi possível abrir o arquivo local de trilhas horárias.",
          request.error,
        ),
      );
  });
}

export function hourlyTraceStorageKey(projectId: string, variantKey: string) {
  return `${projectId}::${variantKey}`;
}

/**
 * Guarda a trilha de uma execução.
 *
 * Regravar a MESMA variante substitui o registro, porque a chave deriva da
 * identidade da execução: acumular cópias idênticas gastaria 2,5 MB por clique
 * sem dizer nada novo.
 */
export async function saveHourlyTrace(
  projectId: string,
  label: string,
  result: SimulationResult,
): Promise<StoredHourlyTrace> {
  if (!result.hourlyTrace?.length) {
    throw new HourlyTraceStorageError(
      "save-failed",
      "Esta execução não trouxe trilha horária. Rode a simulação com a coleta ligada antes de guardar.",
    );
  }
  const variantKey = hourlyTraceVariantKey(result);
  const encoded = encodeHourlyTrace(result.hourlyTrace);
  const record: StoredHourlyTrace = {
    storageKey: hourlyTraceStorageKey(projectId, variantKey),
    projectId,
    variantKey,
    label,
    modelVersion: result.modelVersion ?? "sem-versao",
    savedAt: new Date().toISOString(),
    annualEnergyKwh: result.annualEnergyKwh,
    byteLength: encodedHourlyTraceByteLength(encoded),
    encoded,
  };

  const database = await openTraceDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(TRACE_STORE, "readwrite");
      transaction.objectStore(TRACE_STORE).put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(
          new HourlyTraceStorageError(
            "save-failed",
            "Não foi possível guardar a trilha horária.",
            transaction.error,
          ),
        );
    });
  } finally {
    database.close();
  }
  await pruneHourlyTraces(projectId);
  return record;
}

/** Mantém apenas as trilhas mais recentes do projeto, pelo teto declarado. */
export async function pruneHourlyTraces(projectId: string): Promise<string[]> {
  const stored = await listStoredHourlyTraces(projectId);
  const excess = stored.slice(HOURLY_TRACE_RETENTION_PER_PROJECT);
  for (const entry of excess) {
    await deleteHourlyTrace(projectId, entry.variantKey);
  }
  return excess.map((entry) => entry.variantKey);
}

export async function listStoredHourlyTraces(
  projectId: string,
): Promise<StoredTraceIdentity[]> {
  const database = await openTraceDatabase();
  try {
    return await new Promise<StoredTraceIdentity[]>((resolve, reject) => {
      const transaction = database.transaction(TRACE_STORE, "readonly");
      const index = transaction.objectStore(TRACE_STORE).index(TRACE_PROJECT_INDEX);
      const request = index.getAll(projectId);
      request.onsuccess = () => {
        const rows = (request.result ?? []) as StoredHourlyTrace[];
        resolve(
          rows
            .map((row) => ({
              projectId: row.projectId,
              variantKey: row.variantKey,
              label: row.label,
              modelVersion: row.modelVersion,
              savedAt: row.savedAt,
              annualEnergyKwh: row.annualEnergyKwh,
            }))
            .sort((left, right) => right.savedAt.localeCompare(left.savedAt)),
        );
      };
      request.onerror = () =>
        reject(
          new HourlyTraceStorageError(
            "load-failed",
            "Não foi possível listar as trilhas guardadas.",
            request.error,
          ),
        );
    });
  } finally {
    database.close();
  }
}

/**
 * Lê uma trilha guardada.
 *
 * A decodificação pode RECUSAR — blob de outro esquema, por exemplo — e aqui
 * isso vira erro, e não registros parciais. Uma trilha lida torta seria
 * indistinguível de dado bom na tela.
 */
export async function loadHourlyTrace(
  projectId: string,
  variantKey: string,
): Promise<{
  identity: StoredTraceIdentity;
  records: HourlySimulationTraceRecord[];
} | null> {
  const database = await openTraceDatabase();
  let row: StoredHourlyTrace | undefined;
  try {
    row = await new Promise<StoredHourlyTrace | undefined>((resolve, reject) => {
      const transaction = database.transaction(TRACE_STORE, "readonly");
      const request = transaction
        .objectStore(TRACE_STORE)
        .get(hourlyTraceStorageKey(projectId, variantKey));
      request.onsuccess = () => resolve(request.result as StoredHourlyTrace | undefined);
      request.onerror = () =>
        reject(
          new HourlyTraceStorageError(
            "load-failed",
            "Não foi possível ler a trilha guardada.",
            request.error,
          ),
        );
    });
  } finally {
    database.close();
  }
  if (!row) return null;

  const decoded = decodeHourlyTrace(row.encoded);
  if (!decoded.records) {
    throw new HourlyTraceStorageError(
      "decode-refused",
      decoded.errors.join(" "),
    );
  }
  return {
    identity: {
      projectId: row.projectId,
      variantKey: row.variantKey,
      label: row.label,
      modelVersion: row.modelVersion,
      savedAt: row.savedAt,
      annualEnergyKwh: row.annualEnergyKwh,
    },
    records: decoded.records,
  };
}

export async function deleteHourlyTrace(
  projectId: string,
  variantKey: string,
): Promise<void> {
  const database = await openTraceDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(TRACE_STORE, "readwrite");
      transaction
        .objectStore(TRACE_STORE)
        .delete(hourlyTraceStorageKey(projectId, variantKey));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(
          new HourlyTraceStorageError(
            "delete-failed",
            "Não foi possível apagar a trilha guardada.",
            transaction.error,
          ),
        );
    });
  } finally {
    database.close();
  }
}

/**
 * Compara duas variantes JÁ GUARDADAS, sem rodar o motor.
 *
 * É o que o `docs/GAPS.md` pedia: comparar variantes sem recalcular. Duas
 * leituras de IndexedDB no lugar de 2 × 8.760 horas de simulação.
 */
export async function compareStoredHourlyTraces(
  projectId: string,
  leftVariantKey: string,
  rightVariantKey: string,
): Promise<HourlyTraceComparisonResult> {
  const [left, right] = await Promise.all([
    loadHourlyTrace(projectId, leftVariantKey),
    loadHourlyTrace(projectId, rightVariantKey),
  ]);
  const missing: string[] = [];
  if (!left) missing.push(`Trilha não encontrada: ${leftVariantKey}.`);
  if (!right) missing.push(`Trilha não encontrada: ${rightVariantKey}.`);
  if (!left || !right) return { comparison: null, errors: missing };
  return compareHourlyTraces(left, right);
}
