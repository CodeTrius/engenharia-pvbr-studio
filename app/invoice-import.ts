/**
 * Leitura de fatura de energia elétrica brasileira.
 *
 * Não existe formato de fatura. Cada distribuidora imprime o que quer, muda o
 * layout sem aviso e usa rótulos diferentes para a mesma grandeza. Qualquer
 * extrator daqui é HEURÍSTICO, e tratá-lo como leitura confiável seria o pior
 * erro possível: um consumo lido errado não parece errado — parece um projeto.
 *
 * Três decisões seguem disso.
 *
 * Todo campo carrega a EVIDÊNCIA, o trecho de texto que o originou. Sem isso,
 * conferir a leitura exigiria abrir a fatura ao lado e refazer o trabalho.
 *
 * Todo campo carrega CONFIANÇA, e nada é preenchido em silêncio. Um rótulo
 * reconhecido com número plausível é uma coisa; um palpite por posição é outra,
 * e o projetista precisa saber qual está olhando.
 *
 * E o resultado é conferido contra as tarifas homologadas da ANEEL. A fatura diz
 * o que foi cobrado; a ANEEL diz o que foi homologado. Quando os dois discordam,
 * ou a leitura errou ou a conta errou — e as duas hipóteses interessam.
 *
 * Este módulo trabalha sobre TEXTO, e a extração de PDF vive em `invoice-pdf.ts`
 * — separada porque esta parte é lógica pura, roda em qualquer lugar e entra na
 * suíte, enquanto aquela depende do navegador e de uma biblioteca pesada.
 */

export const INVOICE_IMPORT_VERSION = "PVBR Invoice Import 0.3";

export const INVOICE_IMPORT_LIMITATIONS = [
  "A extração é heurística e por rótulo: layout novo ou rótulo incomum sai como ausente, não como palpite.",
  "PDF nativo é lido diretamente; páginas digitalizadas usam OCR local em português, limitado às seis primeiras páginas sem texto suficiente.",
  "Tributos, bandeiras, multas, juros e cobranças de terceiros não são separados componente a componente.",
  "Nenhum campo deve ir para o projeto sem conferência humana contra a fatura original.",
] as const;

export type InvoiceConfidence = "high" | "low" | "absent";

export type InvoiceField<T> = {
  value: T | null;
  confidence: InvoiceConfidence;
  /** Trecho da fatura que originou o valor, para conferência. */
  evidence: string | null;
};

export type ParsedInvoice = {
  version: typeof INVOICE_IMPORT_VERSION;
  distributor: InvoiceField<string>;
  consumerUnit: InvoiceField<string>;
  referenceMonth: InvoiceField<string>;
  tariffGroup: InvoiceField<"A" | "B">;
  modality: InvoiceField<string>;
  /** Consumo total faturado; nos postos quando a fatura os separa. */
  consumptionKwh: InvoiceField<number>;
  consumptionPeakKwh: InvoiceField<number>;
  consumptionOffPeakKwh: InvoiceField<number>;
  measuredDemandKw: InvoiceField<number>;
  contractedDemandKw: InvoiceField<number>;
  /** Energia injetada e compensada, quando a UC já participa do SCEE. */
  injectedKwh: InvoiceField<number>;
  compensatedKwh: InvoiceField<number>;
  creditBalanceKwh: InvoiceField<number>;
  totalAmountRs: InvoiceField<number>;
  /** Tributos destacados na fatura, em reais. */
  icmsRs: InvoiceField<number>;
  pisRs: InvoiceField<number>;
  cofinsRs: InvoiceField<number>;
  /** Bandeira tarifária vigente no ciclo, quando declarada. */
  flag: InvoiceField<string>;
  /** Datas de leitura, que delimitam o ciclo faturado. */
  readingStart: InvoiceField<string>;
  readingEnd: InvoiceField<string>;
  billedDays: InvoiceField<number>;
  /** Componentes tarifários quando a fatura os separa, em R$/kWh. */
  tusdRsPerKwh: InvoiceField<number>;
  teRsPerKwh: InvoiceField<number>;
  /** Tarifa média implícita: total dividido pelo consumo. Não é a tarifa. */
  impliedTariffRsPerKwh: number | null;
  /** Soma dos tributos destacados, quando ao menos um foi lido. */
  totalTaxesRs: number | null;
  warnings: string[];
};

const absent = <T,>(): InvoiceField<T> => ({
  value: null,
  confidence: "absent",
  evidence: null,
});

/**
 * Número no formato brasileiro: ponto separa milhar, vírgula separa decimal.
 * `1.234,56` é mil duzentos e trinta e quatro. Ler com o ponto como decimal
 * daria 1,234 — erro de mil vezes que passaria por valor plausível.
 */
export function parseBrazilianNumber(text: string): number | null {
  const cleaned = text.trim().replace(/[^\d.,-]/g, "");
  if (!cleaned) return null;
  const normalized = cleaned.includes(",")
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : // Sem vírgula, um ponto só com três casas depois é separador de milhar.
      /^\d{1,3}(\.\d{3})+$/.test(cleaned)
      ? cleaned.replace(/\./g, "")
      : cleaned;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

/**
 * Normalização que PRESERVA o comprimento, para que a posição achada no texto
 * normalizado sirva de índice no texto original.
 *
 * A normalização por NFD tira acento decompondo o caractere em dois, o que muda
 * o comprimento e desalinha os índices. Aqui a troca é um-para-um.
 */
const ACCENTED = "àáâãäçèéêëìíîïñòóôõöùúûü";
const PLAIN = "aaaaaceeeeiiiinooooouuuu";
const normalizeKeepingLength = (value: string) =>
  value
    .toLowerCase()
    .replace(/[àáâãäçèéêëìíîïñòóôõöùúûü]/g, (character) =>
      PLAIN[ACCENTED.indexOf(character)],
    );

/**
 * Recorta a linha a partir do fim do rótulo.
 *
 * Sem isso, duas grandezas rotuladas na mesma linha devolvem o mesmo número.
 * `Leitura anterior 05/07 Leitura atual 05/08` dava a data anterior para as
 * duas, e o período faturado saía com zero dias — erro plausível e mudo.
 */
function afterLabel(line: string, patterns: RegExp[]): string | null {
  const haystack = normalizeKeepingLength(line);
  let best: number | null = null;
  for (const pattern of patterns) {
    const match = haystack.match(pattern);
    if (match?.index === undefined) continue;
    const end = match.index + match[0].length;
    // O rótulo que termina mais cedo é o que rege a linha.
    if (best === null || end < best) best = end;
  }
  return best === null ? null : line.slice(best);
}

/** Procura um rótulo e devolve o primeiro número DEPOIS dele na linha. */
function findLabelledNumber(
  lines: string[],
  patterns: RegExp[],
  options: { min?: number; max?: number } = {},
): InvoiceField<number> {
  for (const line of lines) {
    const tail = afterLabel(line, patterns);
    if (tail === null) continue;
    // Depois do rótulo, o primeiro grupo numérico é o valor na esmagadora
    // maioria dos layouts.
    const matches = tail.match(/-?[\d.]+,\d+|-?\d[\d.]*/g);
    if (!matches) continue;
    for (const candidate of matches) {
      const value = parseBrazilianNumber(candidate);
      if (value === null) continue;
      if (options.min !== undefined && value < options.min) continue;
      if (options.max !== undefined && value > options.max) continue;
      return { value, confidence: "high", evidence: line.trim().slice(0, 160) };
    }
  }
  return absent<number>();
}

function findLabelledText(
  lines: string[],
  patterns: RegExp[],
  extract: RegExp,
): InvoiceField<string> {
  for (const line of lines) {
    const tail = afterLabel(line, patterns);
    if (tail === null) continue;
    const match = tail.match(extract);
    if (match?.[1]) {
      return {
        value: match[1].trim(),
        confidence: "high",
        evidence: line.trim().slice(0, 160),
      };
    }
  }
  return absent<string>();
}

/** Reduz a uma forma comparável: sem acento, sem caixa, sem pontuação. */
const comparable = (value: string) =>
  normalize(value).replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Reconhece a distribuidora pela sigla ou nome no texto.
 *
 * A normalização precisa ser SIMÉTRICA. Reduzir só a sigla faria `CEMIG-D`
 * virar `cemig d` e nunca encontrar `CEMIG-D` impresso na fatura — enquanto
 * `CPFL-PAULISTA` casaria por acaso, porque a fatura escreve com espaço. Uma
 * das duas passa, a outra não, e a diferença é invisível.
 *
 * Recebe as siglas conhecidas em vez de embutir uma lista: quem chama já tem a
 * base da ANEEL carregada, e duas listas de distribuidoras divergiriam.
 */
export function detectDistributor(
  text: string,
  knownSiglas: readonly string[],
): InvoiceField<string> {
  const haystack = comparable(text);
  let best: { sigla: string; core: string } | null = null;
  for (const sigla of knownSiglas) {
    const core = comparable(sigla);
    // Núcleos curtos casam com qualquer coisa; "CEA" acharia "aceao".
    if (core.length < 4) continue;
    if (!haystack.includes(core)) continue;
    // O nome mais longo ganha: `CPFL Santa Cruz` deve vencer `CPFL-PAULISTA`
    // numa fatura da primeira.
    if (!best || core.length > best.core.length) best = { sigla, core };
  }
  if (!best) return absent<string>();
  const line = text
    .split(/\r?\n/)
    .find((entry) => comparable(entry).includes(best!.core));
  return {
    value: best.sigla,
    confidence: "high",
    evidence: line?.trim().slice(0, 160) ?? null,
  };
}

export function parseInvoiceText(
  text: string,
  knownSiglas: readonly string[] = [],
): ParsedInvoice {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const warnings: string[] = [];

  const distributor = knownSiglas.length
    ? detectDistributor(text, knownSiglas)
    : absent<string>();

  const consumerUnit = findLabelledText(
    lines,
    [/unidade consumidora/, /\bn[o°.]? do cliente/, /instalacao/],
    /(\d[\d.\-/]{5,})/,
  );

  const referenceMonth = findLabelledText(
    lines,
    [/referente a/, /mes de referencia/, /referencia/],
    /([A-Za-z]{3,}\s*\/?\s*\d{4}|\d{2}\/\d{4})/,
  );

  // Grupo A se a fatura fala em demanda; do contrário, Grupo B.
  const demandLine = lines.find((line) => /demanda/.test(normalize(line)));
  const tariffGroup: InvoiceField<"A" | "B"> = demandLine
    ? { value: "A", confidence: "high", evidence: demandLine.slice(0, 160) }
    : lines.length > 0
      ? {
          value: "B",
          confidence: "low",
          evidence: "nenhuma linha de demanda encontrada",
        }
      : absent<"A" | "B">();

  const modality = findLabelledText(
    lines,
    [/modalidade/, /grupo\/?subgrupo/, /classe/],
    /(Azul|Verde|Convencional|Branca|Horosazonal)/i,
  );

  const consumptionPeakKwh = findLabelledNumber(
    lines,
    [/consumo.*ponta(?!.*fora)/, /energia.*ponta(?!.*fora)/],
    { min: 0, max: 1e7 },
  );
  const consumptionOffPeakKwh = findLabelledNumber(
    lines,
    [/consumo.*fora ponta/, /energia.*fora ponta/],
    { min: 0, max: 1e7 },
  );
  const consumptionKwh = findLabelledNumber(
    lines,
    [/consumo.*kwh/, /energia el[e]?trica.*kwh/, /^consumo/],
    { min: 0, max: 1e7 },
  );

  const measuredDemandKw = findLabelledNumber(
    lines,
    [/demanda.*medida/, /demanda.*faturada/],
    { min: 0, max: 1e6 },
  );
  const contractedDemandKw = findLabelledNumber(
    lines,
    [/demanda.*contratada/],
    { min: 0, max: 1e6 },
  );

  const injectedKwh = findLabelledNumber(
    lines,
    [/energia injetada/, /injecao/],
    { min: 0, max: 1e7 },
  );
  const compensatedKwh = findLabelledNumber(
    lines,
    [/energia compensada/, /compensacao/],
    { min: 0, max: 1e7 },
  );
  const creditBalanceKwh = findLabelledNumber(
    lines,
    [/saldo.*credito/, /credito.*acumulad/, /saldo atual/],
    { min: 0, max: 1e7 },
  );

  // Tributos: a fatura destaca cada um em reais. Servem para separar o que e
  // tarifa do que e imposto na media implicita.
  const icmsRs = findLabelledNumber(lines, [/\bicms\b/], { min: 0, max: 1e8 });
  const pisRs = findLabelledNumber(lines, [/\bpis\b/, /pis\/pasep/], { min: 0, max: 1e8 });
  const cofinsRs = findLabelledNumber(lines, [/\bcofins\b/], { min: 0, max: 1e8 });

  const flag = findLabelledText(
    lines,
    [/bandeira/],
    /(verde|amarela|vermelha[\s-]*patamar\s*[12]|vermelha|escassez h[ií]drica)/i,
  );

  const readingStart = findLabelledText(
    lines,
    [/leitura anterior/, /periodo de (leitura|faturamento)/],
    /(\d{2}\/\d{2}\/\d{4})/,
  );
  const readingEnd = findLabelledText(
    lines,
    [/leitura atual/, /proxima leitura/, /leitura seguinte/],
    /(\d{2}\/\d{2}\/\d{4})/,
  );
  const billedDays = findLabelledNumber(
    lines,
    [/dias? de? ?faturamento/, /n[o°.]? de dias/, /qtd\.? dias/],
    { min: 1, max: 120 },
  );

  // Componentes separados aparecem em R$/kWh, com muitas casas decimais.
  const tusdRsPerKwh = findLabelledNumber(lines, [/tusd/], { min: 0, max: 10 });
  const teRsPerKwh = findLabelledNumber(lines, [/\bte\b/, /tarifa de energia/], {
    min: 0,
    max: 10,
  });

  const totalAmountRs = findLabelledNumber(
    lines,
    [/total a pagar/, /valor total/, /^total\b/],
    { min: 0, max: 1e8 },
  );

  if (lines.length === 0) warnings.push("O texto está vazio.");
  if (distributor.confidence === "absent" && knownSiglas.length) {
    warnings.push(
      "Nenhuma distribuidora reconhecida no texto; escolha manualmente para conferir a tarifa.",
    );
  }
  if (
    tariffGroup.value === "A" &&
    consumptionPeakKwh.confidence === "absent"
  ) {
    warnings.push(
      "A fatura menciona demanda, o que indica Grupo A, mas não foi possível separar o consumo de ponta.",
    );
  }
  if (consumptionKwh.confidence === "absent" && consumptionPeakKwh.confidence === "absent") {
    warnings.push(
      "Nenhum consumo foi reconhecido. Sem isso a fatura não serve para dimensionar.",
    );
  }

  const totalConsumption =
    consumptionKwh.value ??
    ((consumptionPeakKwh.value ?? 0) + (consumptionOffPeakKwh.value ?? 0) || null);

  return {
    version: INVOICE_IMPORT_VERSION,
    distributor,
    consumerUnit,
    referenceMonth,
    tariffGroup,
    modality,
    consumptionKwh,
    consumptionPeakKwh,
    consumptionOffPeakKwh,
    measuredDemandKw,
    contractedDemandKw,
    injectedKwh,
    compensatedKwh,
    creditBalanceKwh,
    totalAmountRs,
    icmsRs,
    pisRs,
    cofinsRs,
    flag,
    readingStart,
    readingEnd,
    billedDays,
    tusdRsPerKwh,
    teRsPerKwh,
    totalTaxesRs:
      icmsRs.value === null && pisRs.value === null && cofinsRs.value === null
        ? null
        : (icmsRs.value ?? 0) + (pisRs.value ?? 0) + (cofinsRs.value ?? 0),
    // Média implícita, e nada além disso: o total inclui tributos, bandeiras e
    // cobranças que não são tarifa de energia.
    impliedTariffRsPerKwh:
      totalAmountRs.value !== null && totalConsumption
        ? totalAmountRs.value / totalConsumption
        : null,
    warnings,
  };
}

export type InvoiceTariffCheck = {
  /** Tarifa média implícita na fatura, tributos incluídos. */
  invoiceRsPerKwh: number;
  /** Tarifa homologada da ANEEL, sem tributos. */
  homologatedRsPerKwh: number;
  ratio: number;
  verdict: "plausible" | "suspicious";
  note: string;
};

/**
 * Confronta a tarifa média da fatura com a homologada.
 *
 * A fatura traz tributos e a ANEEL não, então a média implícita é NATURALMENTE
 * maior — tipicamente entre 1,2 e 1,8 vezes, conforme ICMS estadual. Fora dessa
 * faixa, ou a leitura errou de campo, ou a conta tem algo que precisa ser
 * olhado. Nenhuma das duas conclusões pode ser tirada automaticamente, e por
 * isso o veredito é um convite a conferir, não um julgamento.
 */
/**
 * Tarifa da fatura descontados os tributos destacados.
 *
 * A media implicita crua inclui ICMS, PIS, COFINS, iluminacao publica e o que
 * mais estiver na conta, e por isso so podia ser comparada com a homologada por
 * uma faixa larga. Com os tributos lidos, a comparacao fica direta: o que resta
 * deveria ficar perto do que a ANEEL homologou.
 */
export function netTariffRsPerKwh(invoice: ParsedInvoice): number | null {
  const consumption =
    invoice.consumptionKwh.value ??
    ((invoice.consumptionPeakKwh.value ?? 0) +
      (invoice.consumptionOffPeakKwh.value ?? 0) || null);
  if (!consumption || invoice.totalAmountRs.value === null) return null;
  if (invoice.totalTaxesRs === null) return null;
  const net = invoice.totalAmountRs.value - invoice.totalTaxesRs;
  return net > 0 ? net / consumption : null;
}

export function checkInvoiceAgainstHomologated(
  invoiceRsPerKwh: number,
  homologatedRsPerKwh: number,
): InvoiceTariffCheck {
  const ratio = invoiceRsPerKwh / homologatedRsPerKwh;
  const plausible = ratio >= 1.05 && ratio <= 2.2;
  return {
    invoiceRsPerKwh,
    homologatedRsPerKwh,
    ratio,
    verdict: plausible ? "plausible" : "suspicious",
    note: plausible
      ? `A fatura sai ${ratio.toFixed(2)}× a tarifa homologada, compatível com tributos.`
      : ratio < 1.05
        ? `A fatura sai ${ratio.toFixed(2)}× a homologada, abaixo do esperado com tributos: confira se o consumo lido corresponde ao total cobrado.`
        : `A fatura sai ${ratio.toFixed(2)}× a homologada, acima do esperado: pode haver bandeira, multa, parcelamento ou erro de leitura no consumo.`,
  };
}
