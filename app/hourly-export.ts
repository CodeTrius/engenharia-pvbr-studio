import type { HourlyTimestampConvention } from "./parity.ts";
import type {
  HourlySimulationTraceRecord,
  SimulationResult,
} from "./simulation.ts";

/**
 * Exportação horária dos resultados.
 *
 * Um CSV horário costuma sair do programa e viver anos numa planilha, longe do
 * projeto que o gerou. Por isso o arquivo carrega a proveniência no próprio
 * cabeçalho: versões de modelo, fingerprint das entradas, fonte e checksum do
 * clima, e a convenção do carimbo de tempo. Sem isso o número exportado deixa
 * de ser atribuível a um cálculo.
 *
 * O traço horário é opcional na simulação (`includeHourlyTrace`), então a
 * exportação recusa um resultado sem traço em vez de escrever um arquivo vazio.
 */
export const HOURLY_EXPORT_VERSION = "PVBR Hourly Export 0.1";

/**
 * O motor registra o centro do intervalo. Declarar isso importa: somar uma
 * série de centro de intervalo com uma de início desloca tudo em meia hora.
 */
export const HOURLY_EXPORT_TIMESTAMP_CONVENTION: HourlyTimestampConvention =
  "interval-center";

export type HourlyExportColumn = {
  key: keyof HourlySimulationTraceRecord;
  label: string;
  unit: string;
};

/** Colunas na ordem do encadeamento físico, do recurso ao ponto de conexão. */
export const HOURLY_EXPORT_COLUMNS: readonly HourlyExportColumn[] = [
  { key: "ghiKwhM2", label: "GHI", unit: "kWh/m2" },
  { key: "poaKwhM2", label: "POA incidente", unit: "kWh/m2" },
  { key: "poaAfterHorizonKwhM2", label: "POA apos horizonte", unit: "kWh/m2" },
  {
    key: "poaAfterNearShadingKwhM2",
    label: "POA apos sombra proxima",
    unit: "kWh/m2",
  },
  { key: "effectivePoaKwhM2", label: "POA efetiva", unit: "kWh/m2" },
  { key: "idealDcKwh", label: "DC ideal", unit: "kWh" },
  { key: "afterIamKwh", label: "DC apos IAM", unit: "kWh" },
  { key: "afterSoilingKwh", label: "DC apos sujidade", unit: "kWh" },
  {
    key: "temperatureAdjustedDcKwh",
    label: "DC apos temperatura",
    unit: "kWh",
  },
  { key: "afterMismatchKwh", label: "DC apos mismatch", unit: "kWh" },
  { key: "afterDcWiringKwh", label: "DC apos cabeamento", unit: "kWh" },
  {
    key: "afterOperatingPointKwh",
    label: "DC apos janela MPPT",
    unit: "kWh",
  },
  { key: "inverterUnclippedKwh", label: "AC antes do clipping", unit: "kWh" },
  { key: "inverterClippedKwh", label: "AC apos clipping", unit: "kWh" },
  { key: "afterAcWiringKwh", label: "AC apos cabeamento", unit: "kWh" },
  { key: "afterTransformerKwh", label: "AC apos transformador", unit: "kWh" },
  { key: "afterGridLimitKwh", label: "AC apos limite de rede", unit: "kWh" },
  { key: "pvGenerationKwh", label: "Geracao FV", unit: "kWh" },
  { key: "consumptionKwh", label: "Consumo", unit: "kWh" },
  { key: "exportKwh", label: "Exportado", unit: "kWh" },
  { key: "gridImportKwh", label: "Importado", unit: "kWh" },
  { key: "netGridEnergyKwh", label: "Energia liquida na rede", unit: "kWh" },
];

export type HourlyExportOptions = {
  /** Subconjunto de colunas; a ordem canônica é preservada. */
  columns?: readonly (keyof HourlySimulationTraceRecord)[];
  /** Padrão `;`, a convenção de planilha usada no Brasil. */
  separator?: "," | ";";
  /** Padrão `,`, idem. */
  decimal?: "." | ",";
  decimals?: number;
  /** Inclui as marcas de indisponibilidade e limitação por hora. */
  includeFlags?: boolean;
  generatedAt?: string;
};

export type HourlyExportResult = {
  csv: string;
  rowCount: number;
  columns: HourlyExportColumn[];
};

export type HourlyExportError = {
  code: "missing-trace" | "empty-trace" | "no-columns" | "separator-conflict";
  message: string;
};

function formatNumber(value: number, decimals: number, decimal: "." | ",") {
  const text = Number.isFinite(value) ? value.toFixed(decimals) : "";
  return decimal === "," ? text.replace(".", ",") : text;
}

export function buildHourlyExport(
  result: SimulationResult,
  options: HourlyExportOptions = {},
): { export: HourlyExportResult | null; errors: HourlyExportError[] } {
  const trace = result.hourlyTrace;
  if (!trace) {
    return {
      export: null,
      errors: [
        {
          code: "missing-trace",
          message:
            "Este resultado foi calculado sem traço horário. Reexecute a simulação com `includeHourlyTrace` para exportar hora a hora.",
        },
      ],
    };
  }
  if (trace.length === 0) {
    return {
      export: null,
      errors: [
        { code: "empty-trace", message: "O traço horário está vazio." },
      ],
    };
  }

  const separator = options.separator ?? ";";
  const decimal = options.decimal ?? ",";
  if (separator === "," && decimal === ",") {
    return {
      export: null,
      errors: [
        {
          code: "separator-conflict",
          message:
            "Vírgula não pode ser separador de coluna e decimal ao mesmo tempo: o arquivo sairia ambíguo.",
        },
      ],
    };
  }

  const selected = options.columns
    ? HOURLY_EXPORT_COLUMNS.filter((column) =>
        options.columns!.includes(column.key),
      )
    : [...HOURLY_EXPORT_COLUMNS];
  if (selected.length === 0) {
    return {
      export: null,
      errors: [
        { code: "no-columns", message: "Nenhuma coluna válida foi escolhida." },
      ],
    };
  }

  const decimals = options.decimals ?? 4;
  const lines: string[] = [];
  // Proveniência como comentários: o arquivo continua legível por planilha e
  // não perde a ligação com o cálculo que o produziu.
  lines.push(`# ${HOURLY_EXPORT_VERSION}`);
  lines.push(`# Motor: ${result.modelVersion}`);
  lines.push(`# Transposicao: ${result.transpositionModelVersion}`);
  lines.push(`# Fingerprint das entradas: ${result.inputFingerprint}`);
  lines.push(
    `# Clima: ${result.climateSource} | ${result.climateLabel} | checksum ${result.climateChecksum}`,
  );
  lines.push(
    `# Carimbo de tempo: ${HOURLY_EXPORT_TIMESTAMP_CONVENTION} (hora informada e o centro do intervalo)`,
  );
  lines.push(
    `# Local: latitude ${result.latitude}, longitude ${result.longitude}, fuso ${result.timeZone}`,
  );
  lines.push(`# Gerado em: ${options.generatedAt ?? new Date().toISOString()}`);
  lines.push(
    "# ATENCAO: esta serie e um calculo, nao uma medicao. Confira a proveniencia antes de comparar com dados medidos.",
  );

  const flagColumns = options.includeFlags
    ? ["Indisponivel", "Tensao limitada", "Corrente limitada", "Sobretensao"]
    : [];
  lines.push(
    [
      "Mes",
      "Dia",
      "Dia do ano",
      "Hora (centro)",
      ...selected.map((column) => `${column.label} [${column.unit}]`),
      ...flagColumns,
    ].join(separator),
  );

  for (const record of trace) {
    const values = selected.map((column) =>
      formatNumber(Number(record[column.key]), decimals, decimal),
    );
    const flags = options.includeFlags
      ? [
          record.unavailable ? "1" : "0",
          record.mpptVoltageClamped ? "1" : "0",
          record.mpptCurrentClamped ? "1" : "0",
          record.mpptOvervoltageBlocked ? "1" : "0",
        ]
      : [];
    lines.push(
      [
        String(record.month),
        String(record.day),
        String(record.dayOfYear),
        formatNumber(record.hourCenter, 2, decimal),
        ...values,
        ...flags,
      ].join(separator),
    );
  }

  return {
    export: {
      csv: `${lines.join("\n")}\n`,
      rowCount: trace.length,
      columns: selected,
    },
    errors: [],
  };
}
