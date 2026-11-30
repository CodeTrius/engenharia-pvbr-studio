import assert from "node:assert/strict";
import test from "node:test";

import {
  INVOICE_IMPORT_LIMITATIONS,
  checkInvoiceAgainstHomologated,
  detectDistributor,
  parseBrazilianNumber,
  netTariffRsPerKwh,
  parseInvoiceText,
} from "../app/invoice-import.ts";
import {
  aneelTariffToSceeFields,
  findAneelTariff,
  listAneelDistributors,
} from "../app/catalog/aneel-tariffs.ts";

/**
 * Leitura de fatura. O extrator é heurístico por natureza, então o que estes
 * testes prendem não é a leitura de nenhuma distribuidora em particular — e sim
 * as garantias que tornam a heurística utilizável: número brasileiro lido
 * certo, campo ausente declarado ausente em vez de chutado, e evidência junto
 * de cada valor.
 */

const grupoB = `
CPFL PAULISTA - COMPANHIA PAULISTA DE FORCA E LUZ
Unidade Consumidora: 123456789
Referente a AGOSTO/2026
Classe: Residencial   Subclasse: Residencial
Consumo kWh                       450          0,73945        332,75
Energia injetada kWh              180
Energia compensada kWh            180
Saldo de creditos kWh             1.240
Contrib Ilum Publica                                            18,90
TOTAL A PAGAR                                                  R$ 560,32
`;

const grupoA = `
CEMIG-D DISTRIBUICAO
Unidade Consumidora: 300012345
Mes de referencia 07/2026
Modalidade tarifaria: Verde
Consumo Ponta kWh                  3.200
Consumo Fora Ponta kWh            48.500
Demanda contratada kW                300
Demanda medida kW                  287,4
TOTAL A PAGAR                                             R$ 74.318,55
`;

test("número brasileiro é lido com vírgula decimal", () => {
  // Ler o ponto como decimal transformaria 1.234,56 em 1,234 — erro de mil
  // vezes que sai plausível na tela.
  assert.equal(parseBrazilianNumber("1.234,56"), 1234.56);
  assert.equal(parseBrazilianNumber("48.500"), 48500);
  assert.equal(parseBrazilianNumber("287,4"), 287.4);
  assert.equal(parseBrazilianNumber("0,73945"), 0.73945);
  assert.equal(parseBrazilianNumber("R$ 74.318,55"), 74318.55);
  assert.equal(parseBrazilianNumber(""), null);
  assert.equal(parseBrazilianNumber("abc"), null);
});

test("uma fatura de Grupo B é lida com consumo, SCEE e total", () => {
  const invoice = parseInvoiceText(grupoB);

  assert.equal(invoice.consumptionKwh.value, 450);
  assert.equal(invoice.injectedKwh.value, 180);
  assert.equal(invoice.compensatedKwh.value, 180);
  assert.equal(invoice.creditBalanceKwh.value, 1240);
  assert.equal(invoice.totalAmountRs.value, 560.32);
  assert.equal(invoice.consumerUnit.value, "123456789");
  // Sem linha de demanda, o grupo é B — mas por ausência, e a confiança diz isso.
  assert.equal(invoice.tariffGroup.value, "B");
  assert.equal(invoice.tariffGroup.confidence, "low");
});

test("uma fatura de Grupo A é reconhecida pela demanda e separa os postos", () => {
  const invoice = parseInvoiceText(grupoA);

  assert.equal(invoice.tariffGroup.value, "A");
  assert.equal(invoice.tariffGroup.confidence, "high");
  assert.equal(invoice.consumptionPeakKwh.value, 3200);
  assert.equal(invoice.consumptionOffPeakKwh.value, 48500);
  assert.equal(invoice.contractedDemandKw.value, 300);
  assert.equal(invoice.measuredDemandKw.value, 287.4);
  assert.equal(invoice.modality.value, "Verde");
});

test("todo valor lido carrega a linha que o originou", () => {
  const invoice = parseInvoiceText(grupoA);
  // Sem evidência, conferir a leitura exigiria refazer o trabalho na fatura.
  assert.match(invoice.consumptionPeakKwh.evidence, /Consumo Ponta/i);
  assert.match(invoice.measuredDemandKw.evidence, /Demanda medida/i);
  assert.match(invoice.totalAmountRs.evidence, /TOTAL A PAGAR/i);
});

test("campo ausente é declarado ausente, não chutado", () => {
  const invoice = parseInvoiceText(grupoB);
  // A fatura de Grupo B não traz demanda; inventar um número aqui seria pior
  // que não ler nada.
  assert.equal(invoice.measuredDemandKw.value, null);
  assert.equal(invoice.measuredDemandKw.confidence, "absent");
  assert.equal(invoice.measuredDemandKw.evidence, null);
});

test("texto sem fatura nenhuma avisa em vez de devolver zeros", () => {
  const invoice = parseInvoiceText("linha qualquer\noutra linha");
  assert.equal(invoice.consumptionKwh.value, null);
  assert.ok(
    invoice.warnings.some((warning) => /nenhum consumo/i.test(warning)),
    "a ausência de consumo precisa ser dita",
  );

  const empty = parseInvoiceText("");
  assert.ok(empty.warnings.some((warning) => /vazio/i.test(warning)));
});

test("a distribuidora é reconhecida contra a lista real da ANEEL", async () => {
  const siglas = (await listAneelDistributors()).map((entry) => entry.sigla);

  const paulista = detectDistributor(grupoB, siglas);
  assert.equal(paulista.value, "CPFL-PAULISTA");
  assert.match(paulista.evidence, /CPFL/);

  const cemig = detectDistributor(grupoA, siglas);
  assert.equal(cemig.value, "CEMIG-D");

  // Sem menção reconhecível, nada é atribuído.
  const nenhuma = detectDistributor("fatura de energia", siglas);
  assert.equal(nenhuma.value, null);
});

test("a fatura reconhecida é conferida contra a tarifa homologada", async () => {
  const siglas = (await listAneelDistributors()).map((entry) => entry.sigla);
  const invoice = parseInvoiceText(grupoB, siglas);
  assert.equal(invoice.distributor.value, "CPFL-PAULISTA");
  assert.ok(invoice.impliedTariffRsPerKwh > 0);

  const tariff = await findAneelTariff({
    distributorSigla: invoice.distributor.value,
    subgroup: "B1",
    modality: "Convencional",
    subclass: "Residencial",
  });
  const homologated = aneelTariffToSceeFields(tariff).energyTariffRskWh;
  const check = checkInvoiceAgainstHomologated(
    invoice.impliedTariffRsPerKwh,
    homologated,
  );

  // A fatura traz tributos e a ANEEL não, então a média implícita é maior.
  assert.ok(check.ratio > 1);
  assert.equal(check.verdict, "plausible");
  assert.match(check.note, /tributos/i);
});

test("uma razão fora da faixa é apontada como suspeita, sem julgar a causa", () => {
  const baixa = checkInvoiceAgainstHomologated(0.5, 0.9);
  assert.equal(baixa.verdict, "suspicious");
  assert.match(baixa.note, /consumo lido/i);

  const alta = checkInvoiceAgainstHomologated(3.2, 0.9);
  assert.equal(alta.verdict, "suspicious");
  // A causa pode ser bandeira, multa ou erro de leitura — o texto não escolhe.
  assert.match(alta.note, /bandeira|multa|erro de leitura/i);
});

test("os limites da extração vêm declarados com o módulo", () => {
  assert.ok(INVOICE_IMPORT_LIMITATIONS.length >= 3);
  assert.ok(
    INVOICE_IMPORT_LIMITATIONS.some((note) => /heur[íi]stica/i.test(note)),
  );
  assert.ok(
    INVOICE_IMPORT_LIMITATIONS.some((note) => /confer[êe]ncia humana/i.test(note)),
  );
});

const faturaCompleta = `
LIGHT SESA
Unidade Consumidora: 987654321
Referente a JULHO/2026
Leitura anterior 05/06/2026
Leitura atual 05/07/2026
Dias de faturamento 30
Bandeira tarifaria: Vermelha Patamar 2
Consumo kWh                      620          0,88056        545,95
TUSD                                          0,57856
TE                                            0,30200
ICMS                                                          131,03
PIS                                                             3,60
COFINS                                                         16,58
TOTAL A PAGAR                                              R$ 697,16
`;

test("tributos, bandeira e período de leitura são extraídos", () => {
  const invoice = parseInvoiceText(faturaCompleta);

  assert.equal(invoice.icmsRs.value, 131.03);
  assert.equal(invoice.pisRs.value, 3.6);
  assert.equal(invoice.cofinsRs.value, 16.58);
  assert.ok(Math.abs(invoice.totalTaxesRs - 151.21) < 1e-9);

  assert.match(invoice.flag.value, /Vermelha/i);
  assert.equal(invoice.readingStart.value, "05/06/2026");
  assert.equal(invoice.readingEnd.value, "05/07/2026");
  assert.equal(invoice.billedDays.value, 30);
});

test("os componentes TUSD e TE são lidos separados", () => {
  const invoice = parseInvoiceText(faturaCompleta);
  // Sem limite de palavra, /te/ casaria com "TOTAL", "tarifaria" e metade da
  // fatura — devolvendo um numero qualquer com cara de tarifa.
  assert.equal(invoice.tusdRsPerKwh.value, 0.57856);
  assert.equal(invoice.teRsPerKwh.value, 0.302);
  assert.ok(invoice.tusdRsPerKwh.value > invoice.teRsPerKwh.value);
});

test("a tarifa líquida de tributos aproxima a homologada", async () => {
  const siglas = (await listAneelDistributors()).map((entry) => entry.sigla);
  const invoice = parseInvoiceText(faturaCompleta, siglas);
  assert.equal(invoice.distributor.value, "LIGHT SESA");

  const net = netTariffRsPerKwh(invoice);
  assert.ok(net > 0, "sem tarifa líquida");

  const tariff = await findAneelTariff({
    distributorSigla: "LIGHT SESA",
    subgroup: "B1",
    modality: "Convencional",
    subclass: "Residencial",
  });
  const homologated = aneelTariffToSceeFields(tariff).energyTariffRskWh;

  // Descontados os tributos, o que resta deveria ficar perto do homologado —
  // muito mais perto que a media crua, que carrega ICMS e iluminacao publica.
  const ratio = net / homologated;
  assert.ok(
    ratio > 0.85 && ratio < 1.25,
    `líquida ${net.toFixed(5)} contra homologada ${homologated.toFixed(5)} (${ratio.toFixed(2)}×)`,
  );

  const cru = invoice.impliedTariffRsPerKwh / homologated;
  assert.ok(
    Math.abs(ratio - 1) < Math.abs(cru - 1),
    "descontar tributos precisa aproximar, não afastar",
  );
});

test("sem tributos lidos a tarifa líquida não é inventada", () => {
  const invoice = parseInvoiceText(grupoB);
  assert.equal(invoice.totalTaxesRs, null);
  assert.equal(netTariffRsPerKwh(invoice), null);
});

test("dois rótulos na mesma linha não devolvem o mesmo valor", () => {
  // Layout comum: as duas leituras impressas lado a lado. Extrair o primeiro
  // numero da linha dava a data anterior para as duas, e o periodo faturado
  // saia com zero dias — plausivel e errado.
  const invoice = parseInvoiceText(
    "Leitura anterior 05/07/2026 Leitura atual 05/08/2026\nConsumo kWh 450",
  );
  assert.equal(invoice.readingStart.value, "05/07/2026");
  assert.equal(invoice.readingEnd.value, "05/08/2026");
  assert.notEqual(invoice.readingStart.value, invoice.readingEnd.value);
});

test("o valor vem depois do rótulo, não de antes dele", () => {
  // Um numero a esquerda do rotulo — codigo de item, por exemplo — nao pode ser
  // confundido com a grandeza.
  const invoice = parseInvoiceText("0123 Demanda contratada kW 300");
  assert.equal(invoice.contractedDemandKw.value, 300);
});

test("rótulo acentuado é encontrado sem desalinhar o corte", () => {
  // A normalizacao usada para achar a posicao precisa preservar o comprimento;
  // decompor o acento deslocaria o indice e cortaria a linha no lugar errado.
  const invoice = parseInvoiceText("Referência 08/2026\nConsumo kWh 620");
  assert.equal(invoice.referenceMonth.value, "08/2026");
  assert.equal(invoice.consumptionKwh.value, 620);
});
