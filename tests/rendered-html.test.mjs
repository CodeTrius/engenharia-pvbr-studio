import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

import { SIMULATION_MODEL_VERSION } from "../app/simulation.ts";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", String(process.pid) + "-" + Date.now());
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the PVBR Studio workspace", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /PVBR Studio/i);
  assert.match(html, /Projetos/);
  assert.match(html, /Engenharia solar brasileira/);
  assert.match(html, /Engenharia fotovoltaica integrada/);
  assert.match(html, /Fase 23 · Sistemas especiais, rede e governança/);
  assert.match(html, /Validação/);
  assert.match(html, /Relatórios/);
  assert.match(html, /Dados climáticos/);
  assert.match(html, /Carregando projetos/);
  assert.match(html, /Validando a cópia local/);
  assert.doesNotMatch(html, /Usina Solar Boa Vista/);
  assert.doesNotMatch(html, /Definir arranjo elétrico/);
  assert.ok(html.includes(SIMULATION_MODEL_VERSION));
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});

test("removes starter artifacts and provides finished metadata", async () => {
  const [page, layout, dashboard, packageJson] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.match(page, /Dashboard/);
  assert.match(layout, /lang="pt-BR"/);
  assert.match(layout, /openGraph/);
  assert.match(layout, /\/og\.png/);
  assert.match(dashboard, /workspaceView === "report"/);
  assert.match(dashboard, /<ReportStudio/);
  assert.match(dashboard, /workspaceView === "equipment"/);
  assert.match(dashboard, /<EquipmentCatalogStudio/);
  assert.match(dashboard, /workspaceView === "fields"/);
  assert.match(dashboard, /<FieldStudio/);
  assert.match(dashboard, /<EngineeringLabStudio/);
  assert.match(dashboard, /schemaVersion: 9/);
  assert.match(packageJson, /"name": "pvbr-studio"/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);

  await assert.rejects(
    access(new URL("../app/_sites-preview", import.meta.url)),
  );
});
