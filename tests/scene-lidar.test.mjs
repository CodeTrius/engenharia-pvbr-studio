import assert from "node:assert/strict";
import test from "node:test";

import { parseXyzPointCloud } from "../app/scene-lidar.ts";

/**
 * A versão 0.1 deste parser não conseguia ler arquivo algum: as expressões
 * regulares estavam com escape duplo, e `/\\r?\\n/` casa o TEXTO literal
 * "\r\n" em vez da quebra de linha. O `split` devolvia o arquivo inteiro como
 * uma linha só. E o terreno que ela montava tinha campos que `SceneTerrain`
 * não possui, então nem chegava a ser um terreno válido.
 *
 * O primeiro teste aqui é justamente o que a 0.1 não passava.
 */

const nuvem = [
  "# levantamento aerofotogramétrico",
  "0 0 100.0",
  "10 0 101.5",
  "10 10 102.0",
  "0 10 100.8",
  "5 5 101.2",
].join("\n");

test("lê uma nuvem XYZ sem cabeçalho e triangula", () => {
  const { terrain, errors } = parseXyzPointCloud(nuvem);
  assert.deepEqual(errors, []);
  assert.equal(terrain.kind, "triangulated");
  assert.equal(terrain.vertices.length, 5);
  assert.ok(terrain.triangles.length >= 3, "esperava malha com triângulos");
});

test("as quebras de linha são reconhecidas em LF e CRLF", () => {
  // O defeito de escape duplo se manifestava exatamente aqui: uma linha só.
  const lf = parseXyzPointCloud(nuvem);
  const crlf = parseXyzPointCloud(nuvem.replace(/\n/g, "\r\n"));
  assert.equal(lf.terrain.vertices.length, crlf.terrain.vertices.length);
  assert.equal(crlf.terrain.vertices.length, 5);
});

test("aceita espaço, vírgula, ponto e vírgula e tabulação", () => {
  const base = ["0 0 100", "10 0 101", "10 10 102", "0 10 103"];
  const contagens = [" ", ",", ";", "\t"].map((separador) => {
    const texto = base.map((linha) => linha.split(" ").join(separador)).join("\n");
    return parseXyzPointCloud(texto).terrain?.vertices.length;
  });
  assert.deepEqual(contagens, [4, 4, 4, 4]);
});

test("linhas ilegíveis são CONTADAS, não descartadas em silêncio", () => {
  const comCabecalho = ["east north elevation", ...nuvem.split("\n").slice(1)].join("\n");
  const { terrain, warnings } = parseXyzPointCloud(comCabecalho);
  assert.equal(terrain.vertices.length, 5, "os pontos válidos continuam entrando");
  assert.ok(
    warnings.some((aviso) => /ignorada/.test(aviso)),
    `o cabeçalho recusado precisa aparecer em aviso: ${JSON.stringify(warnings)}`,
  );
});

test("comentários com # e // não viram pontos", () => {
  const { terrain } = parseXyzPointCloud(
    ["# nota", "// outra nota", "0 0 1", "1 0 2", "1 1 3"].join("\n"),
  );
  assert.equal(terrain.vertices.length, 3);
});

test("menos de três pontos recusa, e o texto diz quantos vieram", () => {
  const { terrain, errors } = parseXyzPointCloud("0 0 1\n1 1 2");
  assert.equal(terrain, null);
  assert.match(errors[0], /2 ponto/);
  assert.match(errors[0], /3/);
});

test("um arquivo sem número nenhum recusa citando as linhas ignoradas", () => {
  const { terrain, errors } = parseXyzPointCloud("alfa beta gama\ndelta epsilon zeta");
  assert.equal(terrain, null);
  assert.match(errors[0], /ignorada/);
});

test("o rótulo informado chega ao terreno", () => {
  const { terrain } = parseXyzPointCloud(nuvem, { label: "voo-2026.xyz" });
  assert.equal(terrain.sourceLabel, "voo-2026.xyz");
});
