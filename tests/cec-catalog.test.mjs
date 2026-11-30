import assert from "node:assert/strict";
import test from "node:test";

import {
  moduleIvSolution,
  moduleMppPowerW,
  modulePowerModel,
  moduleUsesOneDiode,
} from "../app/electrical.ts";
import { loadCecCatalog } from "../app/catalog/cec-catalog.ts";

/**
 * O catálogo do CEC é dado público traduzido da parametrização De Soto para a
 * forma deste motor, com aproximações declaradas. O que estes testes prendem
 * não é a exatidão da tradução — isso foi medido contra o pvlib na geração — e
 * sim que o arquivo entregue continua sendo lido corretamente e que cada
 * registro resolve pela curva I-V.
 *
 * O portão de Pmax da geração é quase vazio por construção: os parâmetros do
 * CEC são ajustados para reproduzir o catálogo no STC, e as duas formulações
 * coincidem ali. Por isso aqui se verifica o comportamento FORA do STC.
 */

const { modules, metadata } = await loadCecCatalog();

test("o catálogo carrega milhares de módulos de centenas de fabricantes", () => {
  assert.ok(modules.length > 20000, `apenas ${modules.length} módulos`);
  assert.ok(metadata.manufacturerCount > 500);
  assert.equal(metadata.moduleCount, modules.length);
});

test("todo registro resolve pela curva I-V, não pelo modelo linear", () => {
  // Se algum caísse no linear, o catálogo estaria entregando física pior do
  // que promete — e a promessa é justamente trazer um diodo.
  const linear = modules.filter((module) => !moduleUsesOneDiode(module));
  assert.equal(
    linear.length,
    0,
    `${linear.length} módulos caíram no modelo linear, p. ex. ${linear[0]?.id}`,
  );
  assert.equal(modulePowerModel(modules[0]), "one-diode-csi");
});

test("os identificadores são únicos", () => {
  // Identificadores repetidos fariam um módulo sobrescrever outro no
  // armazenamento, em silêncio.
  const ids = new Set(modules.map((module) => module.id));
  assert.equal(ids.size, modules.length);
});

test("a procedência distingue CEC de PAN em todos os registros", () => {
  // Um projeto exportado carrega esta marca. Confundir os dois faria um número
  // aproximado passar por parâmetro de fabricante.
  assert.ok(modules.every((module) => module.source?.kind === "cec"));
  assert.ok(modules.every((module) => module.source?.parserVersion));
});

test("os campos derivados obedecem a identidade declarada", () => {
  for (const entry of modules.slice(0, 500)) {
    assert.equal(entry.alphaImpPercentC, entry.alphaIscPercentC);
    const sum = entry.alphaImpPercentC + entry.betaVmpPercentC;
    assert.ok(
      Math.abs(sum - entry.gammaPmaxPercentC) < 1e-9,
      `${entry.id}: alphaImp + betaVmp deveria dar gammaPmax`,
    );
  }
});

test("uma amostra ampla se comporta fora do STC", () => {
  // O ponto de catálogo é reproduzido por construção. O que pode quebrar está
  // longe dele: sol fraco, célula quente.
  const step = Math.floor(modules.length / 300);
  for (let index = 0; index < modules.length; index += step) {
    const entry = modules[index];
    const atStc = moduleMppPowerW(entry, 1000, 25);
    const atHalfSun = moduleMppPowerW(entry, 500, 25);
    const whenHot = moduleMppPowerW(entry, 1000, 60);

    assert.ok(atStc > 0, `${entry.id}: sem potência no STC`);
    assert.ok(
      Math.abs(atStc - entry.pmaxW) / entry.pmaxW < 0.15,
      `${entry.id}: Pmax ${atStc.toFixed(1)} contra ${entry.pmaxW} declarados`,
    );
    assert.ok(atHalfSun > 0 && atHalfSun < atStc, `${entry.id}: meia luz`);
    assert.ok(whenHot > 0 && whenHot < atStc, `${entry.id}: célula quente`);
  }
});

test("a curva I-V é coerente numa amostra", () => {
  const step = Math.floor(modules.length / 200);
  for (let index = 0; index < modules.length; index += step) {
    const entry = modules[index];
    const solution = moduleIvSolution(entry, 900, 45);
    assert.ok(solution, `${entry.id}: sem solução I-V`);
    assert.ok(solution.mppVoltageV > 0);
    assert.ok(solution.mppVoltageV < solution.openCircuitVoltageV);
    assert.ok(solution.mppPowerW > 0);
  }
});

test("as aproximações da tradução vêm declaradas com o arquivo", () => {
  // Estes números não são de fabricante, e o catálogo tem de dizer isso sem
  // que ninguém precise ler o gerador.
  assert.ok(metadata.approximations.length >= 3);
  assert.ok(
    metadata.approximations.some((note) => /Rp_0/i.test(note)),
    "a tradução do shunt precisa estar declarada",
  );
  assert.ok(
    metadata.approximations.some((note) => /alphaImp/i.test(note)),
    "os coeficientes derivados precisam estar declarados",
  );
  assert.match(metadata.translationError, /pvlib/i);
  assert.match(metadata.generator, /pvlib/i);
});

test("os módulos brasileiros mais comuns estão presentes", () => {
  const haystack = modules
    .map((module) => `${module.manufacturer} ${module.model}`.toLowerCase())
    .join("\\n");
  for (const brand of ["canadian", "trina", "jinko", "risen", "byd"]) {
    assert.ok(haystack.includes(brand), `${brand} não encontrado`);
  }
});
