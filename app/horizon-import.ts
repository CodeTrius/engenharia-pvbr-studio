import {
  canonicalHorizonProfile,
  pvsystAzimuthToCompass,
  validateHorizonProfile,
  type HorizonPoint,
} from "./horizon.ts";

/**
 * Importação de perfis de horizonte gerados por outras ferramentas.
 *
 * O risco desta importação não é ler número errado: é ler o número certo com a
 * convenção errada. Um arquivo em convenção PVsyst (0° = sul) lido como
 * bússola (0° = norte) produz um horizonte ESPELHADO leste-oeste, que continua
 * plausível na tela e erra a geração da manhã e da tarde trocadas.
 *
 * Por isso o detector separa duas coisas: a FORMA do arquivo, que dá para
 * inferir com segurança, e a CONVENÇÃO de azimute, que só é inferida quando os
 * dados não deixam dúvida. Um arquivo com azimutes assinados é ambíguo — pode
 * ser 0° = sul do PVsyst ou 0° = norte assinado — e nesse caso a importação
 * exige a escolha explícita em vez de adivinhar.
 */
export const HORIZON_IMPORT_VERSION = "PVBR Horizon Import 0.1";

export type HorizonAzimuthConvention =
  /** 0° = norte, 90° = leste. Meteonorm, PVGIS e a maioria. */
  | "compass"
  /** 0° = sul, negativo a leste. PVsyst. */
  | "pvsyst";

export type HorizonLayout =
  /** Duas colunas: azimute e elevação. */
  | "azimuth-elevation"
  /** Uma coluna de elevações em passo angular constante. */
  | "elevation-only";

export type HorizonFormatDetection = {
  layout: HorizonLayout | null;
  /** Convenção inferida, quando os dados são conclusivos. */
  azimuthConvention: HorizonAzimuthConvention | null;
  /** Verdadeiro quando há azimutes negativos e a origem é ambígua. */
  requiresConventionChoice: boolean;
  /** Passo angular, quando o arquivo é de coluna única. */
  stepDeg: number | null;
  pointCount: number;
  /** Ferramenta reconhecida pelo cabeçalho, quando declarada. */
  detectedTool: string | null;
  notes: string[];
};

export type HorizonImportResult = {
  version: typeof HORIZON_IMPORT_VERSION;
  points: HorizonPoint[];
  detection: HorizonFormatDetection;
  azimuthConvention: HorizonAzimuthConvention;
  warnings: string[];
};

export type HorizonImportError = {
  code:
    | "no-numeric-rows"
    | "ambiguous-convention"
    | "unknown-layout"
    | "invalid-profile"
    | "inconsistent-step";
  message: string;
};

/**
 * Assinaturas de cabeçalho. Servem para rotular a procedência no relatório,
 * não para afirmar leitura fiel do formato proprietário.
 */
const TOOL_SIGNATURES: { pattern: RegExp; label: string }[] = [
  { pattern: /meteonorm/i, label: "Meteonorm" },
  { pattern: /pvgis/i, label: "PVGIS" },
  { pattern: /horizon|horizon/i, label: "horiZON" },
  { pattern: /carnaval/i, label: "Carnaval" },
  { pattern: /sun\s*eye|solmetric/i, label: "SunEye/Solmetric" },
  { pattern: /pvsyst/i, label: "PVsyst" },
];

function numeric(value: string) {
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function splitRow(line: string) {
  if (line.includes(";")) return line.split(";");
  if (line.includes("\t")) return line.split("\t");
  if (/\s/.test(line.trim())) return line.trim().split(/\s+/);
  return line.split(",");
}

export function detectHorizonFormat(contents: string): HorizonFormatDetection {
  const notes: string[] = [];
  const lines = contents
    .replace(/^\uFEFF/, "")    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const header = lines.slice(0, 12).join(" ");
  const detectedTool =
    TOOL_SIGNATURES.find((entry) => entry.pattern.test(header))?.label ?? null;

  // Só linhas puramente numéricas entram; cabeçalhos e comentários saem.
  const numericRows = lines
    .filter((line) => !line.startsWith("#") && !line.startsWith("//"))
    .map(splitRow)
    .map((cells) => cells.map(numeric))
    .filter(
      (cells) => cells.length > 0 && cells.every((value) => value !== null),
    ) as number[][];

  if (numericRows.length === 0) {
    return {
      layout: null,
      azimuthConvention: null,
      requiresConventionChoice: false,
      stepDeg: null,
      pointCount: 0,
      detectedTool,
      notes: ["Nenhuma linha puramente numérica foi encontrada."],
    };
  }

  const columnCount = Math.min(...numericRows.map((row) => row.length));
  if (columnCount === 1) {
    // Coluna única: elevações em passo constante cobrindo a volta completa.
    const stepDeg = 360 / numericRows.length;
    if (!Number.isInteger(Math.round(stepDeg * 1000) / 1000)) {
      notes.push(
        `As ${numericRows.length} linhas não dividem 360° num passo inteiro; o passo assumido é ${stepDeg.toFixed(3)}°.`,
      );
    }
    return {
      layout: "elevation-only",
      // Sem coluna de azimute não há o que inferir: o passo começa no norte,
      // que é a convenção das ferramentas que emitem esse formato.
      azimuthConvention: "compass",
      requiresConventionChoice: false,
      stepDeg,
      pointCount: numericRows.length,
      detectedTool,
      notes,
    };
  }

  const azimuths = numericRows.map((row) => row[0]);
  const minimum = Math.min(...azimuths);
  const maximum = Math.max(...azimuths);
  const hasNegative = minimum < -1e-9;

  let azimuthConvention: HorizonAzimuthConvention | null = null;
  let requiresConventionChoice = false;
  if (!hasNegative && maximum > 180) {
    // Varre além de 180° sem negativos: só a bússola faz isso.
    azimuthConvention = "compass";
    notes.push(
      `Azimutes de ${minimum.toFixed(1)}° a ${maximum.toFixed(1)}° sem valores negativos: convenção de bússola.`,
    );
  } else if (hasNegative) {
    requiresConventionChoice = true;
    notes.push(
      `Azimutes de ${minimum.toFixed(1)}° a ${maximum.toFixed(1)}° incluem negativos. Isso tanto pode ser a convenção PVsyst (0° = sul) quanto uma bússola assinada (0° = norte); as duas leituras espelham o horizonte uma em relação à outra.`,
    );
  } else {
    requiresConventionChoice = true;
    notes.push(
      `Azimutes de ${minimum.toFixed(1)}° a ${maximum.toFixed(1)}° não cobrem faixa suficiente para distinguir a convenção.`,
    );
  }

  return {
    layout: "azimuth-elevation",
    azimuthConvention,
    requiresConventionChoice,
    stepDeg: null,
    pointCount: numericRows.length,
    detectedTool,
    notes,
  };
}

export function importHorizonProfile(
  contents: string,
  options: {
    /** Obrigatória quando a detecção não conclui sozinha. */
    azimuthConvention?: HorizonAzimuthConvention;
    /** Azimute do primeiro valor num arquivo de coluna única. */
    firstAzimuthDeg?: number;
  } = {},
): { result: HorizonImportResult | null; errors: HorizonImportError[] } {
  const detection = detectHorizonFormat(contents);
  if (!detection.layout) {
    return {
      result: null,
      errors: [
        {
          code: "no-numeric-rows",
          message:
            "O arquivo não contém linhas numéricas de horizonte reconhecíveis.",
        },
      ],
    };
  }

  const convention =
    options.azimuthConvention ?? detection.azimuthConvention ?? null;
  if (!convention) {
    return {
      result: null,
      errors: [
        {
          code: "ambiguous-convention",
          message: `${detection.notes.join(" ")} Informe a convenção do arquivo antes de importar: ler na convenção errada espelha o horizonte de leste para oeste.`,
        },
      ],
    };
  }

  const lines = contents
    .replace(/^\uFEFF/, "")    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("//"));
  const numericRows = lines
    .map(splitRow)
    .map((cells) => cells.map(numeric))
    .filter(
      (cells) => cells.length > 0 && cells.every((value) => value !== null),
    ) as number[][];

  const points: HorizonPoint[] = [];
  if (detection.layout === "elevation-only") {
    const step = detection.stepDeg ?? 360 / numericRows.length;
    const first = options.firstAzimuthDeg ?? 0;
    numericRows.forEach((row, index) => {
      points.push({
        azimuthDeg: ((first + index * step) % 360 + 360) % 360,
        elevationDeg: row[0],
      });
    });
  } else {
    for (const row of numericRows) {
      const rawAzimuth = row[0];
      points.push({
        azimuthDeg:
          convention === "pvsyst"
            ? pvsystAzimuthToCompass(rawAzimuth)
            : ((rawAzimuth % 360) + 360) % 360,
        elevationDeg: row[1],
      });
    }
  }

  const validation = validateHorizonProfile(points);
  if (validation.errors.length > 0) {
    return {
      result: null,
      errors: validation.errors.map((message) => ({
        code: "invalid-profile" as const,
        message,
      })),
    };
  }

  const canonical = canonicalHorizonProfile(points);
  return {
    result: {
      version: HORIZON_IMPORT_VERSION,
      points: canonical,
      detection,
      azimuthConvention: convention,
      warnings: [
        `${HORIZON_IMPORT_VERSION}: ${detection.pointCount} pontos, forma ${detection.layout}, convenção ${convention}${detection.detectedTool ? `, cabeçalho compatível com ${detection.detectedTool}` : ""}.`,
        ...(convention === "pvsyst"
          ? [
              "Azimutes convertidos da convenção PVsyst (0° = sul) para bússola (0° = norte).",
            ]
          : []),
        ...(options.azimuthConvention && detection.azimuthConvention &&
        options.azimuthConvention !== detection.azimuthConvention
          ? [
              `A convenção informada (${options.azimuthConvention}) contraria a detectada (${detection.azimuthConvention}). A informada prevaleceu; confira o horizonte resultante.`,
            ]
          : []),
        ...detection.notes,
        ...validation.warnings,
      ],
    },
    errors: [],
  };
}
