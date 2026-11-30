import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("../app/equipment-catalog-studio.tsx", import.meta.url),
  "utf8",
);

test("o catálogo usa uma única busca para registros salvos e para o CEC", () => {
  assert.equal(source.match(/type="search"/gu)?.length, 1);
  assert.doesNotMatch(source, /cecQuery/u);
  assert.match(source, /searchCecCatalog\(query\)/u);
  assert.match(source, /searchCecInverterCatalog\(query\)/u);
  assert.match(source, /busca local e CEC/u);
});

test("os totais públicos aparecem separados dos equipamentos já salvos", () => {
  assert.match(source, /cecMetadata\.moduleCount/u);
  assert.match(source, /cecInverterMetadata\.inverterCount/u);
  assert.match(source, /Módulos disponíveis/u);
  assert.match(source, /Inversores disponíveis/u);
  assert.match(source, /equipamentos salvos/u);
});

test("um resultado CEC pode ser importado sem criar duplicata visível", () => {
  assert.match(source, /savedModuleIds\.has\(result\.module\.id\)/u);
  assert.match(source, /savedInverterIds\.has\(result\.inverter\.id\)/u);
  assert.match(source, /Já importado/u);
});
