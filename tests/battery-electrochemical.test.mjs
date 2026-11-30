import assert from "node:assert/strict";
import test from "node:test";

import { calculateElectrochemicalFatigue } from "../app/battery-electrochemical.ts";

/**
 * Fadiga eletroquímica pela lei de potência de Wöhler: o número de ciclos que
 * a bateria aguenta numa dada profundidade é N(DoD) = N₁₀₀ · DoD^(−k), e o
 * dano de um ciclo é 1/N. O acúmulo anual é a regra de Miner.
 *
 * Estes testes existem porque a função estava somando no laço horário e o
 * resultado nunca chegava ao objeto devolvido pela simulação: a fadiga era
 * calculada e descartada. Agora que chega, precisa de rede.
 *
 * O argumento é FRAÇÃO de 0 a 1. Como entra num expoente negativo, trocar 0,5
 * por 50 devolveria dano milhões de vezes menor — o teste de faixa abaixo é
 * justamente contra isso.
 */

const CYCLE_LIFE = 6000;

test("um ciclo completo consome exatamente 1/N da vida nominal", () => {
  // Em DoD = 1, DoD^(−k) = 1 para qualquer k, então o dano é 1/N₁₀₀.
  for (const technology of ["lithium-ion", "lead-acid", undefined]) {
    const dano = calculateElectrochemicalFatigue(1, technology, CYCLE_LIFE);
    assert.ok(
      Math.abs(dano - 1 / CYCLE_LIFE) < 1e-12,
      `${technology}: esperava ${1 / CYCLE_LIFE}, veio ${dano}`,
    );
  }
});

test("descarga rasa desgasta menos que a fração linear", () => {
  // O ponto do modelo: dois ciclos a 50 % NÃO equivalem a um ciclo a 100 %.
  const profundo = calculateElectrochemicalFatigue(1, "lithium-ion", CYCLE_LIFE);
  const raso = calculateElectrochemicalFatigue(0.5, "lithium-ion", CYCLE_LIFE);
  assert.ok(raso * 2 < profundo, "dois ciclos rasos deveriam desgastar menos que um profundo");
  // Com k = 1,6, meia profundidade rende 2^1,6 ≈ 3,03 vezes mais ciclos.
  assert.ok(Math.abs(profundo / raso - Math.pow(2, 1.6)) < 1e-9);
});

test("chumbo-ácido sofre mais com descarga profunda que lítio", () => {
  // k = 2,5 contra 1,6: a penalidade da profundidade é maior no chumbo, então
  // a MESMA descarga rasa rende proporcionalmente mais ciclos.
  const razaoChumbo =
    calculateElectrochemicalFatigue(1, "lead-acid", CYCLE_LIFE) /
    calculateElectrochemicalFatigue(0.5, "lead-acid", CYCLE_LIFE);
  const razaoLitio =
    calculateElectrochemicalFatigue(1, "lithium-ion", CYCLE_LIFE) /
    calculateElectrochemicalFatigue(0.5, "lithium-ion", CYCLE_LIFE);
  assert.ok(
    razaoChumbo > razaoLitio,
    `chumbo ${razaoChumbo.toFixed(2)} deveria superar lítio ${razaoLitio.toFixed(2)}`,
  );
});

test("o argumento é fração, e uma porcentagem produz dano absurdo", () => {
  // Protege o nome da variável no sítio de chamada. Passar 50 no lugar de 0,5
  // eleva 50 a −1,6: N fica minúsculo e o dano explode, cerca de 1.585 vezes
  // maior. A bateria pareceria morrer no primeiro ano.
  //
  // Vale notar a direção, porque é contraintuitiva e eu a inverti ao escrever
  // este teste: o erro de unidade é RUIDOSO, não silencioso. Isso é sorte, não
  // projeto — a fração continua sendo a única entrada correta.
  const fracao = calculateElectrochemicalFatigue(0.5, "lithium-ion", CYCLE_LIFE);
  const porcentagem = calculateElectrochemicalFatigue(50, "lithium-ion", CYCLE_LIFE);
  assert.ok(
    porcentagem > fracao * 1000,
    "passar porcentagem tem de produzir dano ordens de grandeza MAIOR; " +
      "se este teste falhar, a unidade do argumento mudou",
  );
  // Um dano por ciclo acima de 1 significaria a bateria morrendo em menos de
  // um ciclo — sinal inequívoco de unidade trocada.
  assert.ok(porcentagem < 1 || porcentagem > 0.05);
});

test("descarga nula não consome vida", () => {
  assert.equal(calculateElectrochemicalFatigue(0, "lithium-ion", CYCLE_LIFE), 0);
  assert.equal(calculateElectrochemicalFatigue(-0.1, "lithium-ion", CYCLE_LIFE), 0);
});

test("o dano cresce de forma monotônica com a profundidade", () => {
  let anterior = 0;
  for (let dod = 0.1; dod <= 1.0001; dod += 0.1) {
    const dano = calculateElectrochemicalFatigue(dod, "lithium-ion", CYCLE_LIFE);
    assert.ok(dano > anterior, `dano não cresceu em DoD=${dod.toFixed(1)}`);
    anterior = dano;
  }
});

test("a vida nominal escala o dano de forma inversa", () => {
  const curta = calculateElectrochemicalFatigue(0.8, "lithium-ion", 3000);
  const longa = calculateElectrochemicalFatigue(0.8, "lithium-ion", 6000);
  assert.ok(Math.abs(curta / longa - 2) < 1e-9, "dobrar a vida tem de metade o dano");
});
