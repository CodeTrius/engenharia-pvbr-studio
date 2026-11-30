import {
  appendInmetroVerificationToRecord,
  EQUIPMENT_LIBRARY_SCHEMA_VERSION,
  equipmentRecordRevisionKey,
  normalizeEquipmentLibrary,
  type CatalogEquipmentRecord,
  type EquipmentLibrary,
  type PvsystRawDocument,
} from "./equipment-catalog.ts";
import type { InmetroLookupResult } from "./inmetro-registry.ts";

const DATABASE_NAME = "pvbr-equipment-library";
const DATABASE_VERSION = 2;
const RECORD_STORE = "equipment-records";
const RAW_STORE = "equipment-raw";
const EQUIPMENT_ID_INDEX = "equipment-id";

type StoredEquipmentRecord = CatalogEquipmentRecord & {
  revisionKey: string;
};

type StoredRawDocument = {
  revisionKey: string;
  recordId: string;
  fingerprint: string;
  document: PvsystRawDocument;
};

type LegacyRawDocument = {
  recordId: string;
  document: PvsystRawDocument;
};

export class EquipmentStorageError extends Error {
  readonly code:
    | "storage-unavailable"
    | "database-open-failed"
    | "load-failed"
    | "save-failed"
    | "delete-failed"
    | "invalid-record";
  readonly cause?: unknown;

  constructor(
    code: EquipmentStorageError["code"],
    message: string,
    cause?: unknown,
  ) {
    super(message);
    this.name = "EquipmentStorageError";
    this.code = code;
    this.cause = cause;
  }
}

function storageFactory(): IDBFactory {
  if (typeof window === "undefined" || !window.indexedDB) {
    throw new EquipmentStorageError(
      "storage-unavailable",
      "O catálogo local requer IndexedDB em um navegador compatível.",
    );
  }
  return window.indexedDB;
}

function createRevisionStores(database: IDBDatabase) {
  const records = database.createObjectStore(RECORD_STORE, {
    keyPath: "revisionKey",
  });
  records.createIndex(EQUIPMENT_ID_INDEX, "id", { unique: false });
  database.createObjectStore(RAW_STORE, { keyPath: "revisionKey" });
}

function migrateVersionOneDatabase(
  database: IDBDatabase,
  transaction: IDBTransaction,
) {
  const legacyRecordsRequest = transaction.objectStore(RECORD_STORE).getAll();
  const legacyRawRequest = transaction.objectStore(RAW_STORE).getAll();
  let legacyRecords: unknown[] | undefined;
  let legacyRawDocuments: unknown[] | undefined;
  const abortMigration = () => transaction.abort();
  const finishMigration = () => {
    if (!legacyRecords || !legacyRawDocuments) return;
    const rawById = new Map<string, PvsystRawDocument>();
    for (const value of legacyRawDocuments) {
      const candidate = value as Partial<LegacyRawDocument>;
      if (typeof candidate.recordId === "string" && candidate.document) {
        rawById.set(candidate.recordId, candidate.document);
      }
    }
    database.deleteObjectStore(RECORD_STORE);
    database.deleteObjectStore(RAW_STORE);
    createRevisionStores(database);
    const records = transaction.objectStore(RECORD_STORE);
    const rawDocuments = transaction.objectStore(RAW_STORE);
    for (const value of legacyRecords) {
      const candidate = value as CatalogEquipmentRecord;
      if (
        typeof candidate?.id !== "string" ||
        typeof candidate?.fingerprint !== "string"
      ) {
        continue;
      }
      const revisionKey = equipmentRecordRevisionKey(candidate);
      records.add({
        ...candidate,
        raw: null,
        revisionKey,
      } satisfies StoredEquipmentRecord);
      const document = candidate.raw ?? rawById.get(candidate.id);
      if (document) {
        rawDocuments.add({
          revisionKey,
          recordId: candidate.id,
          fingerprint: candidate.fingerprint,
          document,
        } satisfies StoredRawDocument);
      }
    }
  };
  legacyRecordsRequest.onsuccess = () => {
    legacyRecords = legacyRecordsRequest.result;
    finishMigration();
  };
  legacyRecordsRequest.onerror = abortMigration;
  legacyRawRequest.onsuccess = () => {
    legacyRawDocuments = legacyRawRequest.result;
    finishMigration();
  };
  legacyRawRequest.onerror = abortMigration;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = storageFactory().open(DATABASE_NAME, DATABASE_VERSION);
    } catch (error) {
      reject(
        error instanceof EquipmentStorageError
          ? error
          : new EquipmentStorageError(
              "database-open-failed",
              "Não foi possível iniciar o catálogo local do navegador.",
              error,
            ),
      );
      return;
    }
    request.onupgradeneeded = (event) => {
      const database = request.result;
      const oldVersion = (event as IDBVersionChangeEvent).oldVersion;
      if (
        oldVersion === 1 &&
        database.objectStoreNames.contains(RECORD_STORE) &&
        database.objectStoreNames.contains(RAW_STORE) &&
        request.transaction
      ) {
        migrateVersionOneDatabase(database, request.transaction);
      } else {
        if (database.objectStoreNames.contains(RECORD_STORE)) {
          database.deleteObjectStore(RECORD_STORE);
        }
        if (database.objectStoreNames.contains(RAW_STORE)) {
          database.deleteObjectStore(RAW_STORE);
        }
        createRevisionStores(database);
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () =>
      reject(
        new EquipmentStorageError(
          "database-open-failed",
          "O navegador recusou a abertura do catálogo local. Verifique o modo privado e as permissões de armazenamento.",
          request.error,
        ),
      );
    request.onblocked = () =>
      reject(
        new EquipmentStorageError(
          "database-open-failed",
          "Outra aba está bloqueando a atualização do catálogo. Feche as outras abas do PVBR e tente novamente.",
        ),
      );
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionFinished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

function storedEquipmentRecord(
  record: CatalogEquipmentRecord,
): StoredEquipmentRecord {
  return {
    ...record,
    raw: null,
    revisionKey: equipmentRecordRevisionKey(record),
  };
}

function catalogEquipmentRecord(
  stored: StoredEquipmentRecord,
  raw: PvsystRawDocument | null,
): CatalogEquipmentRecord {
  const candidate = { ...stored } as Partial<StoredEquipmentRecord>;
  delete candidate.revisionKey;
  return { ...(candidate as CatalogEquipmentRecord), raw };
}

function validRecord(record: CatalogEquipmentRecord): CatalogEquipmentRecord {
  const normalized = normalizeEquipmentLibrary({
    schemaVersion: EQUIPMENT_LIBRARY_SCHEMA_VERSION,
    records: [record],
    updatedAt: record.provenance.importedAt,
  });
  const candidate = normalized.records[0];
  if (!candidate) {
    throw new EquipmentStorageError(
      "invalid-record",
      "O componente não contém identidade, fingerprint ou proveniência válidos e não pode ser salvo.",
    );
  }
  return candidate;
}

function libraryTimestamp(records: CatalogEquipmentRecord[]) {
  const timestamps = records
    .map((record) => record.provenance.importedAt)
    .filter((value) => typeof value === "string" && value.length > 0)
    .sort();
  return timestamps.at(-1) ?? null;
}

function wrappedError(
  operation: "load" | "save" | "delete",
  error: unknown,
): EquipmentStorageError {
  if (error instanceof EquipmentStorageError) return error;
  const messages = {
    load: "Não foi possível ler o catálogo local. Recarregue a página ou verifique o espaço disponível no navegador.",
    save:
      "Não foi possível salvar o componente. Verifique o espaço e as permissões de armazenamento do navegador.",
    delete:
      "Não foi possível excluir o componente. Recarregue a página e tente novamente.",
  } as const;
  return new EquipmentStorageError(`${operation}-failed`, messages[operation], error);
}

/**
 * SSR retorna uma biblioteca vazia; no navegador, falhas reais de IndexedDB são
 * explícitas para que a interface não confunda indisponibilidade com catálogo vazio.
 */
export async function loadEquipmentLibrary(): Promise<EquipmentLibrary> {
  if (typeof window === "undefined") {
    return normalizeEquipmentLibrary({
      schemaVersion: EQUIPMENT_LIBRARY_SCHEMA_VERSION,
      records: [],
      updatedAt: null,
    });
  }
  let database: IDBDatabase | undefined;
  try {
    database = await openDatabase();
    const transaction = database.transaction([RECORD_STORE, RAW_STORE], "readonly");
    const finished = transactionFinished(transaction);
    const [storedRecords, storedRawDocuments] = await Promise.all([
      requestResult(transaction.objectStore(RECORD_STORE).getAll()),
      requestResult(transaction.objectStore(RAW_STORE).getAll()),
    ]);
    await finished;
    const rawByRevisionKey = new Map<string, PvsystRawDocument>();
    for (const value of storedRawDocuments) {
      const candidate = value as Partial<StoredRawDocument>;
      if (typeof candidate.revisionKey === "string" && candidate.document) {
        rawByRevisionKey.set(candidate.revisionKey, candidate.document);
      }
    }
    const records = (storedRecords as StoredEquipmentRecord[]).map((record) =>
      catalogEquipmentRecord(
        record,
        rawByRevisionKey.get(record.revisionKey) ?? null,
      ),
    );
    return normalizeEquipmentLibrary({
      schemaVersion: EQUIPMENT_LIBRARY_SCHEMA_VERSION,
      records,
      updatedAt: libraryTimestamp(records),
    });
  } catch (error) {
    throw wrappedError("load", error);
  } finally {
    database?.close();
  }
}

export async function saveEquipmentRecord(
  record: CatalogEquipmentRecord,
): Promise<CatalogEquipmentRecord> {
  let database: IDBDatabase | undefined;
  try {
    const candidate = validRecord(record);
    database = await openDatabase();
    const transaction = database.transaction([RECORD_STORE, RAW_STORE], "readwrite");
    const finished = transactionFinished(transaction);
    const recordStore = transaction.objectStore(RECORD_STORE);
    const rawStore = transaction.objectStore(RAW_STORE);
    const revisionKey = equipmentRecordRevisionKey(candidate);
    const existingRequest = recordStore.get(revisionKey);
    const siblingRequest = recordStore.index(EQUIPMENT_ID_INDEX).getAll(candidate.id);
    const existingRawRequest = rawStore.get(revisionKey);
    const [existingStored, storedSiblings, existingRaw] = await Promise.all([
      requestResult(existingRequest),
      requestResult(siblingRequest),
      requestResult(existingRawRequest),
    ]);
    if (existingStored) {
      const existing = catalogEquipmentRecord(
        existingStored as StoredEquipmentRecord,
        (existingRaw as StoredRawDocument | undefined)?.document ?? null,
      );
      await finished;
      return existing;
    }
    const highestRevision = (storedSiblings as StoredEquipmentRecord[]).reduce(
      (highest, sibling) => Math.max(highest, sibling.revision),
      0,
    );
    const saved: CatalogEquipmentRecord = {
      ...candidate,
      revision:
        highestRevision > 0
          ? highestRevision + 1
          : Math.max(1, candidate.revision),
    };
    recordStore.add(storedEquipmentRecord(saved));
    if (saved.raw) {
      rawStore.add({
        revisionKey,
        recordId: saved.id,
        fingerprint: saved.fingerprint,
        document: saved.raw,
      } satisfies StoredRawDocument);
    }
    await finished;
    return saved;
  } catch (error) {
    throw wrappedError("save", error);
  } finally {
    database?.close();
  }
}

export async function saveEquipmentInmetroVerification(
  record: CatalogEquipmentRecord,
  verification: InmetroLookupResult,
): Promise<CatalogEquipmentRecord> {
  let database: IDBDatabase | undefined;
  try {
    const candidate = validRecord(record);
    database = await openDatabase();
    const transaction = database.transaction([RECORD_STORE, RAW_STORE], "readwrite");
    const finished = transactionFinished(transaction);
    const recordStore = transaction.objectStore(RECORD_STORE);
    const rawStore = transaction.objectStore(RAW_STORE);
    const revisionKey = equipmentRecordRevisionKey(candidate);
    const existingRequest = recordStore.get(revisionKey);
    const existingRawRequest = rawStore.get(revisionKey);
    const [existingStored, existingRaw] = await Promise.all([
      requestResult(existingRequest),
      requestResult(existingRawRequest),
    ]);
    const base = existingStored
      ? catalogEquipmentRecord(
          existingStored as StoredEquipmentRecord,
          (existingRaw as StoredRawDocument | undefined)?.document ?? candidate.raw,
        )
      : candidate;
    const updated = validRecord(
      appendInmetroVerificationToRecord(base, verification),
    );
    recordStore.put(storedEquipmentRecord(updated));
    if (!existingRaw && updated.raw) {
      rawStore.put({
        revisionKey,
        recordId: updated.id,
        fingerprint: updated.fingerprint,
        document: updated.raw,
      } satisfies StoredRawDocument);
    }
    await finished;
    return updated;
  } catch (error) {
    throw wrappedError("save", error);
  } finally {
    database?.close();
  }
}

/**
 * Com `revisionKey` (retornado por equipmentRecordRevisionKey) exclui uma revisão.
 * Com apenas o id legado, exclui todas as revisões desse equipamento.
 */
export async function deleteEquipmentRecord(
  recordIdOrRevisionKey: string,
  fingerprint?: string,
): Promise<void> {
  if (
    typeof recordIdOrRevisionKey !== "string" ||
    recordIdOrRevisionKey.trim().length === 0
  ) {
    throw new EquipmentStorageError(
      "invalid-record",
      "Informe o identificador exato do componente que deve ser excluído.",
    );
  }
  let database: IDBDatabase | undefined;
  try {
    database = await openDatabase();
    const transaction = database.transaction([RECORD_STORE, RAW_STORE], "readwrite");
    const finished = transactionFinished(transaction);
    const recordStore = transaction.objectStore(RECORD_STORE);
    const rawStore = transaction.objectStore(RAW_STORE);
    const explicitRevisionKey = fingerprint
      ? `${recordIdOrRevisionKey}@${fingerprint}`
      : recordIdOrRevisionKey.includes("@")
        ? recordIdOrRevisionKey
        : null;
    if (explicitRevisionKey) {
      recordStore.delete(explicitRevisionKey);
      rawStore.delete(explicitRevisionKey);
    } else {
      const revisionKeys = await requestResult(
        recordStore.index(EQUIPMENT_ID_INDEX).getAllKeys(recordIdOrRevisionKey),
      );
      for (const revisionKey of revisionKeys) {
        recordStore.delete(revisionKey);
        rawStore.delete(revisionKey);
      }
    }
    await finished;
  } catch (error) {
    throw wrappedError("delete", error);
  } finally {
    database?.close();
  }
}
