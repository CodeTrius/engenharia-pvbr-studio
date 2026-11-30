import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const dashboard = readFileSync(
  new URL("../app/dashboard.tsx", import.meta.url),
  "utf8",
);

test("a exclusão fica visível somente para o proprietário e exige confirmação", () => {
  assert.match(dashboard, /accessRole === "owner"/u);
  // O rótulo é renderizado por expressão, alternando com o estado de exclusão:
  // `{deletingProject ? "Excluindo…" : "Excluir projeto"}`. A asserção anterior
  // exigia `>Excluir projeto<`, texto JSX literal, e falhava contra um botão
  // que funciona — conferido na tela. Procurar o rótulo em si sobrevive a
  // mudanças de formatação sem deixar de exigir que ele exista.
  assert.match(dashboard, /"Excluir projeto"/u);
  assert.match(dashboard, /"Excluindo…"/u);
  assert.match(dashboard, /window\.confirm\(/u);
  assert.match(dashboard, /Esta ação não pode ser desfeita pela interface/u);
});

test("um projeto em nuvem é excluído antes de sair do estado local", () => {
  const remoteDelete = dashboard.indexOf(
    "await deleteCloudProject(project.id, revision)",
  );
  const localDelete = dashboard.indexOf(
    "current.filter((candidate) => candidate.id !== project.id)",
  );
  assert.ok(remoteDelete >= 0);
  assert.ok(localDelete > remoteDelete);
  assert.match(dashboard, /result\.status === "conflict"/u);
  assert.match(dashboard, /result\.status === "forbidden"/u);
});

test("a exclusão limpa seleção e metadados de sincronização", () => {
  assert.match(dashboard, /cloudRevisionsRef\.current\.delete\(project\.id\)/u);
  assert.match(dashboard, /cloudSnapshotsRef\.current\.delete\(project\.id\)/u);
  assert.match(dashboard, /setSelectedProjectId\(null\)/u);
  assert.match(dashboard, /setWorkspaceView\("overview"\)/u);
});
