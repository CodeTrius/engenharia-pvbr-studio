import assert from "node:assert/strict";
import test from "node:test";

import {
  aneelTariffMetadata,
  aneelTariffToSceeFields,
  findAneelTariff,
  listAneelDistributors,
  listAneelOptions,
} from "../app/catalog/aneel-tariffs.ts";

/**
 * Instantâneo das tarifas homologadas da ANEEL.
 *
 * O que estes testes prendem não é o valor de nenhuma tarifa — esses mudam a
 * cada reajuste — e sim a ESTRUTURA que o SCEE depende: TUSD e TE separadas,
 * energia em MWh contra demanda em kW, e a vigência acompanhando cada resposta.
 */

const metadata = await aneelTariffMetadata();

test("o instantâneo cobre as distribuidoras do país", async () => {
  const distributors = await listAneelDistributors();
  assert.ok(distributors.length > 50, `apenas ${distributors.length}`);
  assert.equal(metadata.distributorCount, distributors.length);
  assert.ok(metadata.tariffCount > 5000);
  // Ordenadas para o seletor não sair embaralhado.
  const siglas = distributors.map((entry) => entry.sigla);
  assert.deepEqual(siglas, [...siglas].sort((a, b) => a.localeCompare(b, "pt-BR")));
});

test("cada distribuidora declara os subgrupos e modalidades que publica", async () => {
  const { subgroups, modalities } = await listAneelOptions("LIGHT SESA");
  assert.ok(subgroups.includes("B1"));
  assert.ok(subgroups.includes("A4"));
  assert.ok(modalities.includes("Convencional"));
  assert.ok(modalities.includes("Azul"));
  assert.ok(modalities.includes("Verde"));
});

test("o grupo B devolve tarifa única com TUSD e TE separadas", async () => {
  const result = await findAneelTariff({
    distributorSigla: "LIGHT SESA",
    subgroup: "B1",
    modality: "Convencional",
    subclass: "Residencial",
  });

  assert.ok(result, "B1 residencial convencional não encontrado");
  assert.equal(result.energy.length, 1);
  assert.equal(result.energy[0].unit, "MWh");
  assert.equal(result.energy[0].post, "Não se aplica");
  // Somar na origem destruiria a base do Fio B.
  assert.ok(result.energy[0].tusdRsPerUnit > 0);
  assert.ok(result.energy[0].teRsPerUnit > 0);

  const fields = aneelTariffToSceeFields(result);
  // A ANEEL publica em R$/MWh; o motor usa R$/kWh.
  assert.ok(fields.energyTariffRskWh > 0.2 && fields.energyTariffRskWh < 3);
  assert.ok(fields.tusdEnergyRskWh < fields.energyTariffRskWh);
});

test("a tarifa da energia compensada tem TE menor e TUSD preservada", async () => {
  const consumo = await findAneelTariff({
    distributorSigla: "LIGHT SESA",
    subgroup: "B1",
    modality: "Convencional",
    subclass: "Residencial",
  });
  const compensada = await findAneelTariff({
    distributorSigla: "LIGHT SESA",
    subgroup: "B1",
    modality: "Convencional",
    subclass: "Residencial",
    detail: "SCEE",
  });

  assert.ok(compensada, "tarifa SCEE não encontrada");
  // É esta a estrutura da Lei 14.300: a energia compensada deixa de pagar a
  // maior parte da TE, mas continua pagando a TUSD — que é o Fio B.
  assert.ok(
    compensada.energy[0].teRsPerUnit < consumo.energy[0].teRsPerUnit,
    "a TE da energia compensada deveria ser menor",
  );
  assert.ok(compensada.energy[0].tusdRsPerUnit > 0);
});

test("o grupo A separa energia por posto e demanda em kW", async () => {
  const result = await findAneelTariff({
    distributorSigla: "LIGHT SESA",
    subgroup: "A4",
    modality: "Azul",
  });

  assert.ok(result, "A4 azul não encontrado");
  assert.ok(result.energy.every((entry) => entry.unit === "MWh"));
  assert.ok(result.demand.every((entry) => entry.unit === "kW"));
  assert.ok(result.energy.some((entry) => entry.post === "Ponta"));
  assert.ok(result.demand.some((entry) => entry.post === "Ponta"));

  const fields = aneelTariffToSceeFields(result);
  // Azul cobra demanda nos dois postos, e a de ponta é a mais cara.
  assert.ok(fields.demandTariffPeakRskW > 0);
  assert.ok(fields.demandTariffOffPeakRskW > 0);
  assert.ok(fields.demandTariffPeakRskW > fields.demandTariffOffPeakRskW);
  // Só a energia é convertida de MWh para kWh; a demanda já vem em kW.
  assert.ok(fields.energyTariffPeakRskWh < 5);
  assert.ok(fields.demandTariffPeakRskW > 5);
});

test("a modalidade verde concentra o custo de ponta na energia", async () => {
  const azul = await findAneelTariff({
    distributorSigla: "LIGHT SESA",
    subgroup: "A4",
    modality: "Azul",
  });
  const verde = await findAneelTariff({
    distributorSigla: "LIGHT SESA",
    subgroup: "A4",
    modality: "Verde",
  });

  const azulFields = aneelTariffToSceeFields(azul);
  const verdeFields = aneelTariffToSceeFields(verde);
  // É o que distingue as duas modalidades: a verde troca demanda de ponta cara
  // por energia de ponta cara.
  assert.ok(verdeFields.energyTariffPeakRskWh > azulFields.energyTariffPeakRskWh);
});

test("toda resposta carrega vigência e resolução", async () => {
  const result = await findAneelTariff({
    distributorSigla: "LIGHT SESA",
    subgroup: "B1",
    modality: "Convencional",
    subclass: "Residencial",
  });

  assert.match(result.validity.resolution, /RESOLU/i);
  assert.match(result.validity.start, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(result.validity.end, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(typeof result.expired, "boolean");
});

test("uma tarifa vencida é declarada, não devolvida em silêncio", async () => {
  // Consultada muito no futuro, qualquer homologação vigente hoje estará
  // vencida — e o resultado precisa dizer isso em vez de entregar o número.
  const result = await findAneelTariff(
    {
      distributorSigla: "LIGHT SESA",
      subgroup: "B1",
      modality: "Convencional",
      subclass: "Residencial",
    },
    "2099-01-01",
  );
  assert.equal(result.expired, true);
});

test("distribuidora inexistente devolve nulo", async () => {
  const result = await findAneelTariff({
    distributorSigla: "NAO EXISTE",
    subgroup: "B1",
    modality: "Convencional",
  });
  assert.equal(result, null);
});

test("o instantâneo declara data da base e limites de uso", async () => {
  assert.match(metadata.datasetGeneratedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(metadata.referenceDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(
    metadata.notes.some((note) => /vigencia|vigência/i.test(note)),
    "o vencimento precisa estar declarado",
  );
  assert.ok(
    metadata.notes.some((note) => /Fio B/i.test(note)),
    "a separação TUSD/TE precisa estar explicada",
  );
});

test("as consultas que a tela emite resolvem na maioria das distribuidoras", async () => {
  // A tela usa uma forma fixa: Grupo B pede B1 Convencional Residencial, e
  // Grupo A pede A4 na modalidade escolhida. Se a ANEEL renomear um subgrupo ou
  // uma modalidade, o seletor passaria a devolver "nao publicado" para todo
  // mundo — e isso pareceria ausencia de dado, nao defeito.
  const distributors = await listAneelDistributors();
  let groupB = 0;
  let groupA = 0;
  for (const entry of distributors) {
    const b = await findAneelTariff({
      distributorSigla: entry.sigla,
      subgroup: "B1",
      modality: "Convencional",
      subclass: "Residencial",
    });
    if (b?.energy.length) groupB += 1;
    const a = await findAneelTariff({
      distributorSigla: entry.sigla,
      subgroup: "A4",
      modality: "Verde",
    });
    if (a?.energy.length) groupA += 1;
  }
  const share = groupB / distributors.length;
  assert.ok(
    share > 0.8,
    `so ${groupB} de ${distributors.length} distribuidoras resolvem B1 residencial`,
  );
  assert.ok(groupA > distributors.length * 0.7, `A4 verde em apenas ${groupA}`);
});

test("as maiores distribuidoras do país estão cobertas", async () => {
  const distributors = await listAneelDistributors();
  const siglas = distributors.map((entry) => entry.sigla).join(" | ");
  // Nomes conferidos no proprio arquivo: a ANEEL usa ELETROPAULO para a
  // concessionaria de Sao Paulo e hifen em CPFL-PAULISTA.
  for (const sigla of ["CPFL-PAULISTA", "CEMIG-D", "COPEL-DIS", "LIGHT SESA", "ELETROPAULO"]) {
    assert.ok(siglas.includes(sigla), `${sigla} ausente do instantâneo`);
  }
});
