import assert from "node:assert/strict";
import test from "node:test";

import {
  applyAutomaticNearShadingMask,
  createRegularRowSubstringMask,
} from "../app/module-layout.ts";

/**
 * Estes testes existem por causa de um defeito que passou por 558 testes
 * verdes: a máscara de sombreamento vinha em resolução de célula — 144 num
 * módulo de 72 — e `applyAutomaticNearShadingMask` lia um índice por diodo de
 * bypass, três. Pegava as três primeiras células, que são do TOPO, e devolvia
 * visibilidade um para um módulo metade sombreado. Ligar o Module Layout
 * apagava a perda por sombreamento próximo em vez de refiná-la.
 *
 * Nenhum teste tocava essa função. Estes tocam.
 */

const DIRECT = 800;
const DIFFUSE = 200;
/** Com difusa 200 de 1000, um grupo sem beam nenhum fica neste piso. */
const DIFFUSE_ONLY = 0.2;

function moduleWithBypassGroups(count) {
  return {
    strings: [
      {
        modules: [
          {
            row: 0,
            column: 0,
            substringIrradianceFactors: Array.from({ length: count }, () => 1),
          },
        ],
      },
    ],
  };
}

const applyTo = (layout, mask) =>
  applyAutomaticNearShadingMask(layout, mask, DIRECT, DIFFUSE).strings[0]
    .modules[0].substringIrradianceFactors;

test("uma máscara em resolução de célula chega aos grupos de bypass", () => {
  const layout = moduleWithBypassGroups(3);
  // 6 × 24 = 144 células, metade inferior do módulo na sombra.
  const mask = createRegularRowSubstringMask(1, 1, 144, 0.5, 6, 24);
  const factors = applyTo(layout, mask);

  assert.equal(factors.length, 3, "o módulo tem três diodos, não 144");
  // O terço superior está limpo; os dois de baixo têm ao menos uma fileira de
  // células na sombra e ficam limitados pela pior delas.
  assert.equal(factors[0], 1);
  assert.ok(
    factors[1] < 0.9 && factors[2] < 0.9,
    `os grupos sombreados não foram afetados: ${JSON.stringify(factors)}`,
  );
});

test("um módulo metade sombreado NÃO devolve visibilidade total", () => {
  // Esta é a regressão exata. Antes da correção o resultado era [1, 1, 1].
  const factors = applyTo(
    moduleWithBypassGroups(3),
    createRegularRowSubstringMask(1, 1, 144, 0.5, 6, 24),
  );
  assert.ok(
    factors.some((factor) => factor < 1),
    "a perda por sombreamento próximo desapareceu de novo",
  );
});

test("o agregador é o mínimo do grupo, não a média", () => {
  // Só 10 % da altura na sombra. A média diria que o grupo de baixo enxerga
  // ~70 % do beam; a série diz que a pior fileira manda, e ela está no escuro.
  const factors = applyTo(
    moduleWithBypassGroups(3),
    createRegularRowSubstringMask(1, 1, 144, 0.1, 6, 24),
  );
  assert.ok(
    Math.abs(factors[2] - DIFFUSE_ONLY) < 1e-9,
    `esperava o piso de difusa no grupo inferior, veio ${factors[2]}`,
  );
  assert.equal(factors[0], 1);
  assert.equal(factors[1], 1);
});

test("a grade sai na ordem da cena: linha a linha, de cima para baixo", () => {
  // A agregação reparte o vetor em faixas contíguas. Se a ordem trocasse, cada
  // grupo receberia células de alturas erradas — e o erro seria invisível,
  // porque os números continuariam plausíveis.
  const mask = createRegularRowSubstringMask(1, 1, 144, 0.5, 6, 24);
  assert.equal(mask.visibilityFactors.length, 144);
  assert.deepEqual(mask.visibilityFactors.slice(0, 6), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual(mask.visibilityFactors.slice(138, 144), [0, 0, 0, 0, 0, 0]);
});

test("a grade entra na assinatura, porque muda o conteúdo sem mudar o total", () => {
  // 144 faixas empilhadas e uma grade 6×24 têm o mesmo comprimento e ordens
  // diferentes. `simulation.ts` memoiza por assinatura: iguais, devolveria uma
  // pela outra.
  const bands = createRegularRowSubstringMask(1, 1, 144, 0.5);
  const grid = createRegularRowSubstringMask(1, 1, 144, 0.5, 6, 24);
  assert.equal(bands.visibilityFactors.length, grid.visibilityFactors.length);
  assert.notEqual(bands.signature, grid.signature);
});

test("máscara e módulo de mesmo tamanho continuam mapeando um para um", () => {
  // O caminho anterior à grade não pode ter mudado de resultado.
  const factors = applyTo(
    moduleWithBypassGroups(3),
    createRegularRowSubstringMask(1, 1, 3, 1 / 3),
  );
  assert.equal(factors[0], 1);
  assert.equal(factors[1], 1);
  assert.ok(Math.abs(factors[2] - DIFFUSE_ONLY) < 1e-9);
});

test("uma máscara mais grossa que o módulo não devolve 1 em silêncio", () => {
  // Módulo com quatro diodos contra máscara de duas faixas: o mapeamento
  // proporcional faz dois grupos caírem em cada faixa, em vez de ler fora do
  // vetor e assumir céu limpo.
  const factors = applyTo(
    moduleWithBypassGroups(4),
    createRegularRowSubstringMask(1, 1, 2, 1),
  );
  assert.equal(factors.length, 4);
  assert.ok(
    factors.every((factor) => Math.abs(factor - DIFFUSE_ONLY) < 1e-9),
    `com o módulo inteiro na sombra, nenhum grupo pode ver beam: ${JSON.stringify(factors)}`,
  );
});

test("sem irradiância de referência, nada é inventado", () => {
  const mask = createRegularRowSubstringMask(1, 1, 144, 0.5, 6, 24);
  const factors = applyAutomaticNearShadingMask(
    moduleWithBypassGroups(3),
    mask,
    0,
    0,
  ).strings[0].modules[0].substringIrradianceFactors;
  assert.deepEqual(factors, [1, 1, 1]);
});
