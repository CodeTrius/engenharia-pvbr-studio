import { SIMULATION_MODEL_VERSION } from "./simulation.ts";
import { TRANSPOSITION_MODEL_VERSION } from "./transposition.ts";

/**
 * Formato de intercâmbio de projetos: um arquivo autocontido para backup,
 * transferência entre instalações e envio a terceiros.
 *
 * Duas decisões definem este formato.
 *
 * O payload é OPACO. O envelope não reinterpreta o documento do projeto: ele
 * transporta exatamente o que o armazenamento guarda, com a versão de schema
 * declarada. Quem migra é o mesmo código que já migra o armazenamento local,
 * de modo que não existe um segundo caminho de migração para divergir.
 *
 * O arquivo carrega CHECKSUM e as VERSÕES DE MODELO vigentes na exportação.
 * O checksum detecta corrupção e edição manual. As versões permitem dizer, na
 * importação, que os resultados vieram de outro motor e portanto são
 * históricos — a regra do projeto é que resultado antigo não se mistura com
 * modelo novo em silêncio.
 *
 * Este NÃO é o formato .PRJ do PVsyst. O importador textual e defensivo de
 * .PRJ/.VCi fica em pvsyst-import.ts; este módulo continua sendo apenas o
 * envelope nativo e autocontido do PVBR Studio.
 */
export const PROJECT_EXCHANGE_VERSION = "PVBR Project Exchange 1";
export const PROJECT_EXCHANGE_FORMAT = 1 as const;

export type ProjectExchangeModelVersions = {
  simulation: string;
  transposition: string;
};

export type ProjectExchangeBundle = {
  format: typeof PROJECT_EXCHANGE_FORMAT;
  generator: typeof PROJECT_EXCHANGE_VERSION;
  exportedAt: string;
  /** Versões de modelo vigentes quando o arquivo foi gerado. */
  modelVersions: ProjectExchangeModelVersions;
  /** Versão do schema do documento transportado, migrada pelo app. */
  payloadSchemaVersion: number;
  projectCount: number;
  checksum: string;
  /** Documento do armazenamento, transportado sem reinterpretação. */
  payload: unknown;
};

export type ProjectExchangeImport = {
  bundle: ProjectExchangeBundle;
  payload: unknown;
  /** Verdadeiro quando o arquivo foi gerado por outra versão de motor. */
  modelDrift: boolean;
  warnings: string[];
};

export type ProjectExchangeError = {
  code:
    | "invalid-json"
    | "not-a-bundle"
    | "unsupported-format"
    | "checksum-mismatch"
    | "empty-payload";
  message: string;
};

/** Serialização estável: a ordem das chaves não pode mudar o checksum. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(",")}}`;
}

function checksumOf(text: string) {
  // FNV-1a de 64 bits em duas metades: determinístico e sem dependência.
  let high = 0x811c9dc5;
  let low = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    high ^= code;
    high = Math.imul(high, 0x01000193) >>> 0;
    low ^= (code + index) & 0xffff;
    low = Math.imul(low, 0x01000193) >>> 0;
  }
  return `pvbr-${high.toString(16).padStart(8, "0")}${low
    .toString(16)
    .padStart(8, "0")}`;
}

function readPayloadShape(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return { schemaVersion: 0, projectCount: 0 };
  }
  const record = payload as { schemaVersion?: unknown; projects?: unknown };
  return {
    schemaVersion:
      typeof record.schemaVersion === "number" ? record.schemaVersion : 0,
    projectCount: Array.isArray(record.projects) ? record.projects.length : 0,
  };
}

export function exportProjectBundle(
  payload: unknown,
  options: { exportedAt?: string } = {},
): { bundle: ProjectExchangeBundle | null; errors: ProjectExchangeError[] } {
  const shape = readPayloadShape(payload);
  if (shape.projectCount === 0) {
    return {
      bundle: null,
      errors: [
        {
          code: "empty-payload",
          message:
            "Não há projetos para exportar. Um arquivo vazio não serve de backup.",
        },
      ],
    };
  }
  return {
    bundle: {
      format: PROJECT_EXCHANGE_FORMAT,
      generator: PROJECT_EXCHANGE_VERSION,
      exportedAt: options.exportedAt ?? new Date().toISOString(),
      modelVersions: {
        simulation: SIMULATION_MODEL_VERSION,
        transposition: TRANSPOSITION_MODEL_VERSION,
      },
      payloadSchemaVersion: shape.schemaVersion,
      projectCount: shape.projectCount,
      checksum: checksumOf(stableStringify(payload)),
      payload,
    },
    errors: [],
  };
}

export function serializeProjectBundle(bundle: ProjectExchangeBundle) {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

export type MergeOutcome<T> = {
  merged: T[];
  /** Quantos entraram como cópia por identificador já existente. */
  copies: number;
};

/**
 * Junta o que veio do pacote ao que já existe, SEM sobrescrever nada.
 *
 * Um pacote costuma voltar para a mesma máquina de onde saiu, e ali os
 * identificadores colidem por construção. Substituir apagaria, de forma
 * irreversível, tudo o que foi feito desde o backup — e o usuário só
 * descobriria depois. Então a colisão vira cópia com identificador novo, e o
 * original permanece intocado para ser comparado e descartado à mão.
 *
 * É genérica de propósito: o envelope não conhece a forma do projeto, e não é
 * aqui que essa fronteira deve ser quebrada.
 */
export function mergeWithoutOverwriting<T extends { id: string; name: string }>(
  existing: readonly T[],
  incoming: readonly T[],
  options: { suffix?: string; copyLabel?: string } = {},
): MergeOutcome<T> {
  const suffix = options.suffix ?? "importado";
  const copyLabel = options.copyLabel ?? "(importado)";
  // Os identificadores já atribuídos crescem durante a junção: dois projetos
  // do mesmo pacote podem colidir com o mesmo original.
  const taken = new Set(existing.map((entry) => entry.id));
  let copies = 0;
  const added: T[] = [];

  for (const entry of incoming) {
    if (!taken.has(entry.id)) {
      taken.add(entry.id);
      added.push(entry);
      continue;
    }
    copies += 1;
    let candidateId = `${entry.id}-${suffix}`;
    let attempt = 2;
    while (taken.has(candidateId)) {
      candidateId = `${entry.id}-${suffix}-${attempt}`;
      attempt += 1;
    }
    taken.add(candidateId);
    added.push({ ...entry, id: candidateId, name: `${entry.name} ${copyLabel}` });
  }

  return { merged: [...existing, ...added], copies };
}

export function importProjectBundle(
  contents: string,
): { result: ProjectExchangeImport | null; errors: ProjectExchangeError[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return {
      result: null,
      errors: [
        {
          code: "invalid-json",
          message: "O arquivo não é um JSON válido.",
        },
      ],
    };
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("format" in parsed) ||
    !("payload" in parsed) ||
    !("checksum" in parsed)
  ) {
    return {
      result: null,
      errors: [
        {
          code: "not-a-bundle",
          message:
            "O arquivo não tem a estrutura de um pacote de projetos do PVBR.",
        },
      ],
    };
  }

  const bundle = parsed as ProjectExchangeBundle;
  if (
    typeof bundle.format !== "number" ||
    bundle.format > PROJECT_EXCHANGE_FORMAT
  ) {
    return {
      result: null,
      errors: [
        {
          code: "unsupported-format",
          message: `O arquivo usa o formato ${bundle.format}, mais novo que o suportado (${PROJECT_EXCHANGE_FORMAT}). Atualize o programa em vez de abrir parcialmente.`,
        },
      ],
    };
  }

  const recomputed = checksumOf(stableStringify(bundle.payload));
  if (recomputed !== bundle.checksum) {
    return {
      result: null,
      errors: [
        {
          code: "checksum-mismatch",
          message: `O conteúdo não corresponde ao checksum declarado (${bundle.checksum} contra ${recomputed}). O arquivo foi corrompido ou editado manualmente.`,
        },
      ],
    };
  }

  const shape = readPayloadShape(bundle.payload);
  if (shape.projectCount === 0) {
    return {
      result: null,
      errors: [
        { code: "empty-payload", message: "O pacote não contém projetos." },
      ],
    };
  }

  const modelDrift =
    bundle.modelVersions?.simulation !== SIMULATION_MODEL_VERSION ||
    bundle.modelVersions?.transposition !== TRANSPOSITION_MODEL_VERSION;

  return {
    result: {
      bundle,
      payload: bundle.payload,
      modelDrift,
      warnings: [
        `${PROJECT_EXCHANGE_VERSION}: ${shape.projectCount} projeto(s), schema ${shape.schemaVersion}, exportado em ${bundle.exportedAt}.`,
        ...(modelDrift
          ? [
              `Os resultados vieram de ${bundle.modelVersions?.simulation ?? "motor desconhecido"} e ${bundle.modelVersions?.transposition ?? "transposição desconhecida"}; o motor atual é ${SIMULATION_MODEL_VERSION}. Trate-os como históricos e recalcule antes de usar.`,
            ]
          : []),
        ...(shape.schemaVersion === 0
          ? [
              "O pacote não declara versão de schema do documento; a migração vai tratá-lo como formato legado.",
            ]
          : []),
      ],
    },
    errors: [],
  };
}
