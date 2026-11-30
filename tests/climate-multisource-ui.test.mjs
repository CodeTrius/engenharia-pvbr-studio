import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const studio = readFileSync(
  new URL("../app/climate-studio.tsx", import.meta.url),
  "utf8",
);

const css = readFileSync(
  new URL("../app/globals.css", import.meta.url),
  "utf8",
);

/*
 * O motor multi-fonte existia completo e testado, e nenhuma tela o alcançava.
 * Estes testes fixam a ligação: se alguém recortar a seção, o portão acusa em
 * vez de o módulo voltar a ficar inacessível em silêncio.
 */

test("o estúdio importa o motor multi-fonte, e não uma reimplementação", () => {
  assert.match(studio, /from "\.\/climate-multisource"/u);
  assert.match(studio, /buildMultiSourceClimateConsensus/u);
  assert.match(studio, /parseNsrdbCsv/u);
  assert.match(studio, /parseEra5HourlyPoints/u);
});

test("a seção de consenso existe e tem as três vagas de fonte", () => {
  assert.match(studio, /<h2>Consenso multi-fonte<\/h2>/u);
  assert.match(studio, /<h3>PVGIS<\/h3>/u);
  assert.match(studio, /<h3>NSRDB<\/h3>/u);
  assert.match(studio, /<h3>ERA5<\/h3>/u);
});

test("a vaga do PVGIS só aceita série cujo provedor ativo É PVGIS", () => {
  // Reaproveitar uma série da NASA POWER porque ela está carregada rotularia
  // como PVGIS um dado que não é — e o rótulo entra no fingerprint.
  assert.match(
    studio,
    /provider === "pvgis" && nasaDatasetIsCurrent \? nasaDataset : null/u,
  );
});

test("o consenso exige duas fontes, e diz por quê quando não há", () => {
  assert.match(studio, /disabled=\{multiSourceInputs\.length < 2\}/u);
  assert.match(studio, /pelo menos duas fontes independentes/u);
});

test("os erros de validação saem como vieram, com o código", () => {
  assert.match(studio, /setMultiSourceErrors\(built\.errors\)/u);
  assert.match(studio, /<code>\{issue\.code\}<\/code>/u);
});

test("a comparação par a par mostra os quatro critérios e as violações", () => {
  assert.match(studio, /annualGhiDifferencePercent/u);
  assert.match(studio, /meanAbsoluteMonthlyGhiDifferencePercent/u);
  assert.match(studio, /hourlyNormalizedRmsePercent/u);
  assert.match(studio, /hourlyPearsonR\.toFixed/u);
  assert.match(studio, /pair\.failures\.map/u);
});

test("a dispersão vira incerteza declarada na tela", () => {
  assert.match(studio, /sourceSpreadPercent\.toFixed/u);
  assert.match(studio, /recommendedClimateSourceUncertaintyPercent\.toFixed/u);
});

test("a tela declara que consenso NÃO é série certificável", () => {
  assert.match(studio, /não é série certificável/u);
  assert.match(studio, /certificationEligible: false/u);
});

test("adotar grava com a fonte própria e preserva a evidência do consenso", () => {
  assert.match(studio, /source: "multi-source-consensus"/u);
  assert.match(studio, /multiSourceConsensus: summary/u);
  assert.match(studio, /apiVersion: summary\.modelVersion/u);
});

test("triagem reprovada não bloqueia, mas avisa antes de simular em cima", () => {
  assert.match(studio, /!multiSourceConsensus\.comparison\.screeningPassed/u);
  assert.match(studio, /A triagem reprovou/u);
});

test("a seção entra numerada, entre o clima bancável e o catálogo", () => {
  // O título, e não a string solta: ela também aparece no comentário divisor
  // do bloco de manipuladores, lá no topo do arquivo.
  const consenso = studio.indexOf("<h2>Consenso multi-fonte</h2>");
  const bancavel = studio.indexOf("<h2>Clima bancável</h2>");
  const catalogo = studio.indexOf("<h2>Catálogo de fontes</h2>");
  assert.ok(bancavel > 0 && consenso > 0 && catalogo > 0);
  assert.ok(bancavel < consenso, "consenso deve vir depois do clima bancável");
  assert.ok(consenso < catalogo, "consenso deve vir antes do catálogo");
  // A renumeração do catálogo precisa ter acompanhado a inserção.
  assert.match(studio, /<span>05<\/span>/u);
});

test("as vagas não dependem só de cor para dizer se carregaram", () => {
  assert.match(css, /\.multisource-slot-ready/u);
  // O conteúdo muda junto: vaga carregada mostra GHI, vazia mostra instrução.
  assert.match(studio, /multisource-empty/u);
  assert.match(studio, /annualGhiKwhM2\.toFixed\(1\)/u);
});
