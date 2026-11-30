import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const dashboard = readFileSync(
  new URL("../app/dashboard.tsx", import.meta.url),
  "utf8",
);

test("o painel aceita PRJ e variantes e exige pre-visualizacao antes de criar", () => {
  assert.match(dashboard, /accept="\.json,\.prj,\.vc0/u);
  assert.match(dashboard, /multiple/u);
  assert.match(dashboard, /createPvsystImportPreview\(sources\)/u);
  assert.match(dashboard, /pvsystImportPreview &&/u);
  assert.match(dashboard, /Revise antes de criar/u);
  assert.match(dashboard, /onClick=\{confirmPvsystImport\}/u);
});

test("projetos PVsyst recebem ids novos, o mesmo estudo e estado de revisao", () => {
  assert.match(dashboard, /const studyId = `projeto-\$\{crypto\.randomUUID\(\)\}`/u);
  assert.match(dashboard, /studyId,/u);
  assert.match(dashboard, /status: "Requer atenção"/u);
  assert.match(dashboard, /pvsystImport:/u);
  assert.match(dashboard, /setProjects\(\(current\) => \[\.\.\.importedProjects, \.\.\.current\]\)/u);
});
