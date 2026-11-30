/**
 * ICMS sobre a energia compensada na geração distribuída.
 *
 * É o tributo que mais mexe no número, e por um motivo que não é óbvio: ele não
 * incide sobre o lucro do projeto, e sim sobre a CONTA que o projeto deixa de
 * pagar. Numa usina de autoconsumo o benefício é a tarifa evitada, e a parcela
 * de ICMS dessa tarifa só é evitada se o estado isentar a energia compensada.
 * Onde não isenta, o ICMS continua sendo cobrado sobre o consumo bruto e o
 * benefício encolhe — tipicamente de 17 % a 22 %, que é ordem de grandeza
 * suficiente para inverter a decisão de investir.
 *
 * DUAS COISAS QUE ESTE MODELO ACERTA E QUE UMA ALÍQUOTA SOLTA ERRARIA:
 *
 * 1. O ICMS é calculado POR DENTRO: ele integra a própria base. Numa tarifa que
 *    já o contém, a parcela dele é `tarifa × alíquota`. Numa tarifa que não o
 *    contém, acrescentá-lo custa `alíquota / (1 − alíquota)` — 18 % viram
 *    21,95 % de acréscimo. Tratar os dois casos com a mesma conta erra quase
 *    4 pontos numa alíquota de 18 %.
 *
 * 2. A isenção do Convênio ICMS 16/2015 é ESTADUAL e opcional. Nem todo estado
 *    aderiu, alguns aderiram tarde e há revogações. Por isso a adesão entra como
 *    declaração do projeto, com data de referência, e não como constante que
 *    envelhece em silêncio dentro do código.
 *
 * O que o módulo garante é a aritmética sobre os parâmetros informados. Alíquota
 * vigente e situação da adesão são responsabilidade da contabilidade e da
 * conferência da fatura — veja `BRAZILIAN_ICMS_LIMITATIONS`.
 */

export const BRAZILIAN_ICMS_MODEL_VERSION = "PVBR Brazilian ICMS 1.0";

/**
 * Data da referência da tabela de alíquotas. Está aqui para que o aviso de
 * defasagem possa ser calculado, e não para dar ao número uma aparência de
 * atualidade que ele não tem.
 */
export const BRAZILIAN_ICMS_REFERENCE_DATE = "2026-09";

export const BRAZILIAN_ICMS_LIMITATIONS = [
  "Não é orientação tributária. O modelo executa a aritmética da alíquota e da adesão informadas; a vigência de ambas é responsabilidade da contabilidade do projeto e da conferência da fatura.",
  "A tabela de alíquotas por UF é REFERÊNCIA DATADA, e não fato corrente. Alíquota modal muda por lei estadual, e o modelo avisa sempre que o número vier da tabela em vez de conferido na fatura.",
  "A adesão ao Convênio ICMS 16/2015 entra como declaração do projeto. Adesões, prazos e revogações variam por estado, por classe de consumo e por potência, e não há fonte única e estável para consultar.",
  "Fundos estaduais de combate à pobreza (FECP/FECOEP) entram somados à alíquota informada, quando o projetista os inclui. O modelo não os separa nem conhece as bases próprias de cada estado.",
  "A incidência de ICMS sobre o Fio B cobrado da energia compensada é declarada pelo projeto, porque é matéria disputada e decidida caso a caso. O padrão segue a alíquota, e o efeito aparece separado no resultado.",
  "Não há apuração de crédito de ICMS. Contribuinte que credita o imposto da energia — indústria, por exemplo — tem carga efetiva MENOR que a calculada aqui.",
  "A conta é por alíquota única sobre a tarifa evitada. Bandeiras tarifárias, iluminação pública, multas e outros itens da fatura não entram, e cada um tem regra própria de incidência.",
  "A Lei Complementar 194/2022 tornou a energia essencial e limitou a alíquota à modal do estado. O modelo confere o valor informado contra esse teto e avisa, mas não impede o cálculo: há discussão judicial e há adicionais de fundo legítimos acima da modal.",
] as const;

export type BrazilianState =
  | "AC" | "AL" | "AM" | "AP" | "BA" | "CE" | "DF" | "ES" | "GO"
  | "MA" | "MG" | "MS" | "MT" | "PA" | "PB" | "PE" | "PI" | "PR"
  | "RJ" | "RN" | "RO" | "RR" | "RS" | "SC" | "SE" | "SP" | "TO";

/**
 * A tarifa informada no cadastro já contém o ICMS, ou não? A resposta muda a
 * conta, e não dá para descobrir sozinho: a fatura residencial traz a tarifa
 * COM tributos, enquanto tabela homologada de distribuidora costuma vir SEM.
 */
export type BrazilianIcmsBasis = "tariff-includes-icms" | "tariff-excludes-icms";

export type BrazilianIcmsConfiguration = {
  state: BrazilianState;
  /** Alíquota total aplicada à energia, incluindo fundo estadual se houver. */
  ratePercent: number;
  /** De onde veio a alíquota: conferida na fatura ou herdada da tabela. */
  rateSource: "invoice" | "reference-table" | "manual";
  basis: BrazilianIcmsBasis;
  /**
   * O estado isenta a energia compensada (Convênio ICMS 16/2015)? Isentando, a
   * parcela de ICMS entra no benefício; não isentando, ela não é evitada.
   */
  compensatedEnergyExempt: boolean;
  /** ICMS incide sobre o Fio B cobrado da energia compensada? */
  appliesToFioB: boolean;
};

export type BrazilianIcmsReferenceEntry = {
  state: BrazilianState;
  name: string;
  /** Alíquota modal da energia elétrica na data de referência. */
  modalRatePercent: number;
  /** Fundo estadual de combate à pobreza somado à modal, quando houver. */
  povertyFundPercent: number;
};

/**
 * Alíquotas modais de energia elétrica por UF, como PONTO DE PARTIDA a conferir.
 *
 * A Lei Complementar 194/2022 classificou energia elétrica como bem essencial e
 * afastou as alíquotas seletivas de 25 % a 30 % que vários estados aplicavam,
 * levando a incidência à modal. Os valores abaixo seguem a modal publicada por
 * cada estado na data de `BRAZILIAN_ICMS_REFERENCE_DATE`.
 *
 * NÃO use sem conferir. Alíquota modal muda por lei estadual ordinária, com
 * frequência maior que a deste arquivo, e o fundo de combate à pobreza tem base
 * e vigência próprias em cada estado.
 */
export const BRAZILIAN_ICMS_REFERENCE_TABLE: readonly BrazilianIcmsReferenceEntry[] = [
  { state: "AC", name: "Acre", modalRatePercent: 19, povertyFundPercent: 0 },
  { state: "AL", name: "Alagoas", modalRatePercent: 19, povertyFundPercent: 1 },
  { state: "AM", name: "Amazonas", modalRatePercent: 20, povertyFundPercent: 0 },
  { state: "AP", name: "Amapá", modalRatePercent: 18, povertyFundPercent: 0 },
  { state: "BA", name: "Bahia", modalRatePercent: 20.5, povertyFundPercent: 0 },
  { state: "CE", name: "Ceará", modalRatePercent: 20, povertyFundPercent: 2 },
  { state: "DF", name: "Distrito Federal", modalRatePercent: 20, povertyFundPercent: 0 },
  { state: "ES", name: "Espírito Santo", modalRatePercent: 17, povertyFundPercent: 2 },
  { state: "GO", name: "Goiás", modalRatePercent: 19, povertyFundPercent: 0 },
  { state: "MA", name: "Maranhão", modalRatePercent: 22, povertyFundPercent: 2 },
  { state: "MG", name: "Minas Gerais", modalRatePercent: 18, povertyFundPercent: 2 },
  { state: "MS", name: "Mato Grosso do Sul", modalRatePercent: 17, povertyFundPercent: 0 },
  { state: "MT", name: "Mato Grosso", modalRatePercent: 17, povertyFundPercent: 0 },
  { state: "PA", name: "Pará", modalRatePercent: 19, povertyFundPercent: 0 },
  { state: "PB", name: "Paraíba", modalRatePercent: 20, povertyFundPercent: 2 },
  { state: "PE", name: "Pernambuco", modalRatePercent: 20.5, povertyFundPercent: 2 },
  { state: "PI", name: "Piauí", modalRatePercent: 21, povertyFundPercent: 2 },
  { state: "PR", name: "Paraná", modalRatePercent: 19.5, povertyFundPercent: 2 },
  { state: "RJ", name: "Rio de Janeiro", modalRatePercent: 20, povertyFundPercent: 2 },
  { state: "RN", name: "Rio Grande do Norte", modalRatePercent: 18, povertyFundPercent: 2 },
  { state: "RO", name: "Rondônia", modalRatePercent: 19.5, povertyFundPercent: 2 },
  { state: "RR", name: "Roraima", modalRatePercent: 20, povertyFundPercent: 2 },
  { state: "RS", name: "Rio Grande do Sul", modalRatePercent: 17, povertyFundPercent: 0 },
  { state: "SC", name: "Santa Catarina", modalRatePercent: 17, povertyFundPercent: 0 },
  { state: "SE", name: "Sergipe", modalRatePercent: 19, povertyFundPercent: 2 },
  { state: "SP", name: "São Paulo", modalRatePercent: 18, povertyFundPercent: 0 },
  { state: "TO", name: "Tocantins", modalRatePercent: 20, povertyFundPercent: 2 },
] as const;

export function icmsReferenceFor(state: BrazilianState): BrazilianIcmsReferenceEntry {
  const entry = BRAZILIAN_ICMS_REFERENCE_TABLE.find((row) => row.state === state);
  if (!entry) {
    throw new Error(`UF sem entrada na tabela de referência de ICMS: ${state}`);
  }
  return entry;
}

/** Alíquota de partida da UF, já somando o fundo estadual quando existe. */
export function referenceRatePercent(state: BrazilianState): number {
  const entry = icmsReferenceFor(state);
  return entry.modalRatePercent + entry.povertyFundPercent;
}

export function defaultIcmsConfiguration(
  state: BrazilianState,
): BrazilianIcmsConfiguration {
  return {
    state,
    ratePercent: referenceRatePercent(state),
    rateSource: "reference-table",
    basis: "tariff-includes-icms",
    // A maioria dos estados aderiu ao Convênio 16/2015, então isentar é o
    // padrão MENOS surpreendente — mas continua sendo declaração a conferir, e
    // o resultado avisa enquanto ela não for confirmada na fatura.
    compensatedEnergyExempt: true,
    appliesToFioB: true,
  };
}

const clampRate = (percent: number) =>
  Number.isFinite(percent) ? Math.min(Math.max(percent, 0), 99) : 0;

export type BrazilianIcmsTariffBreakdown = {
  modelVersion: string;
  /** Tarifa cheia por kWh, com ICMS. */
  grossTariffRskWh: number;
  /** Tarifa sem ICMS por kWh. */
  netTariffRskWh: number;
  /** Parcela de ICMS embutida na tarifa cheia. */
  icmsRskWh: number;
  /** Alíquota efetiva sobre a tarifa SEM imposto, por dentro. */
  effectiveRateOnNetPercent: number;
  /**
   * Parcela de ICMS que NÃO é evitada pela compensação. Zero quando o estado
   * isenta a energia compensada.
   */
  nonAvoidableIcmsRskWh: number;
};

/**
 * Decompõe a tarifa entre energia e ICMS, respeitando a base declarada.
 *
 * Com `tariff-includes-icms`, a tarifa informada é o preço final e a parcela do
 * imposto é `tarifa × alíquota`, porque o ICMS integra a própria base. Com
 * `tariff-excludes-icms`, a tarifa é o preço antes do imposto e o acréscimo é
 * `alíquota / (1 − alíquota)` — em 18 %, 21,95 %.
 */
export function decomposeIcmsTariff(
  tariffRskWh: number,
  config: BrazilianIcmsConfiguration,
): BrazilianIcmsTariffBreakdown {
  const tariff = Number.isFinite(tariffRskWh) ? Math.max(0, tariffRskWh) : 0;
  const rate = clampRate(config.ratePercent) / 100;

  let gross: number;
  let icms: number;
  if (config.basis === "tariff-includes-icms") {
    gross = tariff;
    icms = tariff * rate;
  } else {
    // Gross-up: o imposto entra na própria base, então dividir por (1 − r).
    gross = rate < 1 ? tariff / (1 - rate) : tariff;
    icms = gross - tariff;
  }
  const net = gross - icms;

  return {
    modelVersion: BRAZILIAN_ICMS_MODEL_VERSION,
    grossTariffRskWh: gross,
    netTariffRskWh: net,
    icmsRskWh: icms,
    effectiveRateOnNetPercent: rate < 1 ? (rate / (1 - rate)) * 100 : 0,
    // Isentando, o ICMS da energia compensada não é cobrado e entra inteiro no
    // benefício. Não isentando, ele segue incidindo sobre o consumo bruto: a
    // compensação abate a energia, e não o imposto sobre ela.
    nonAvoidableIcmsRskWh: config.compensatedEnergyExempt ? 0 : icms,
  };
}

export type BrazilianIcmsAssessment = {
  modelVersion: string;
  referenceDate: string;
  breakdown: BrazilianIcmsTariffBreakdown;
  /** ICMS incidente sobre o Fio B cobrado da energia compensada, por kWh. */
  fioBIcmsRskWh: number;
  /** Total por kWh que a compensação NÃO evita por conta do ICMS. */
  totalNonAvoidableRskWh: number;
  warnings: string[];
};

/**
 * Avalia o ICMS sobre a tarifa evitada e sobre o Fio B.
 *
 * `fioBRskWh` é a parcela de Fio B já cobrada da energia compensada pela Lei
 * 14.300. Quando o ICMS incide sobre ela, esse imposto também não é evitado.
 */
export function assessBrazilianIcms(
  tariffRskWh: number,
  fioBRskWh: number,
  config: BrazilianIcmsConfiguration,
): BrazilianIcmsAssessment {
  const breakdown = decomposeIcmsTariff(tariffRskWh, config);
  const rate = clampRate(config.ratePercent) / 100;
  const fioB = Number.isFinite(fioBRskWh) ? Math.max(0, fioBRskWh) : 0;
  const fioBIcms = config.appliesToFioB ? fioB * rate : 0;

  const warnings: string[] = [];
  const reference = icmsReferenceFor(config.state);
  const referenceTotal = reference.modalRatePercent + reference.povertyFundPercent;

  if (config.rateSource === "reference-table") {
    warnings.push(
      `A alíquota de ${config.ratePercent.toFixed(2)} % veio da tabela de referência de ${BRAZILIAN_ICMS_REFERENCE_DATE}, e não da fatura. Confirme a alíquota vigente em ${config.state} antes de usar o resultado.`,
    );
  }
  if (config.ratePercent > referenceTotal + 0.001) {
    warnings.push(
      `A alíquota informada (${config.ratePercent.toFixed(2)} %) supera a modal de ${config.state} somada ao fundo estadual (${referenceTotal.toFixed(2)} %). A LC 194/2022 limitou a energia à modal; confirme se há adicional legítimo ou erro de digitação.`,
    );
  }
  if (!config.compensatedEnergyExempt) {
    warnings.push(
      `${config.state} está declarado SEM isenção do Convênio ICMS 16/2015: o imposto segue incidindo sobre o consumo bruto, e R$ ${breakdown.icmsRskWh.toFixed(4)}/kWh deixam de ser evitados.`,
    );
  } else {
    warnings.push(
      `A isenção do Convênio ICMS 16/2015 está declarada para ${config.state}. Adesões variam por estado, classe e potência — confirme na fatura antes de emitir o relatório.`,
    );
    if (config.appliesToFioB && fioBIcms > 0) {
      // Isentar a ENERGIA compensada não isenta o ICMS do Fio B cobrado sobre
      // ela: são bases distintas. Sem este aviso, ligar o modelo num estado
      // isento derruba o benefício e parece defeito, quando é o imposto do
      // Fio B aparecendo pela primeira vez.
      warnings.push(
        `Mesmo com a isenção, R$ ${fioBIcms.toFixed(4)}/kWh de ICMS sobre o Fio B seguem reduzindo o benefício. A isenção alcança a energia compensada, e não a TUSD cobrada sobre ela — matéria disputada, que você pode desligar acima.`,
      );
    }
  }

  return {
    modelVersion: BRAZILIAN_ICMS_MODEL_VERSION,
    referenceDate: BRAZILIAN_ICMS_REFERENCE_DATE,
    breakdown,
    fioBIcmsRskWh: fioBIcms,
    totalNonAvoidableRskWh: breakdown.nonAvoidableIcmsRskWh + fioBIcms,
    warnings,
  };
}
