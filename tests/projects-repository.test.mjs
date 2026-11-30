import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { nodeSqliteDatabase } from "../db/adapters.ts";
import {
  createProject,
  deleteProject,
  getAccessibleProject,
  getProject,
  listAccessibleProjects,
  listProjectRevisions,
  listProjects,
  updateAccessibleProject,
  updateProject,
} from "../db/projects-repository.ts";

/**
 * O DDL vem do arquivo gerado pelo drizzle-kit, não de uma cópia escrita à
 * mão: o teste exercita exatamente o esquema que o D1 vai receber.
 */
function createDatabase() {
  const directory = new URL("../drizzle/", import.meta.url);
  const migrations = readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  assert.ok(migrations.length > 0, "nenhuma migração gerada em drizzle/");
  const database = new DatabaseSync(":memory:");
  for (const migration of migrations) {
    const sql = readFileSync(new URL(migration, directory), "utf-8");
    for (const statement of sql.split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (trimmed) database.exec(trimmed);
    }
  }
  return nodeSqliteDatabase(database);
}

const owner = "owner-1";

async function seed(db, overrides = {}) {
  return createProject(db, {
    id: "projeto-1",
    ownerId: owner,
    name: "Usina Piracicaba",
    payloadSchemaVersion: 8,
    payload: { projects: [{ id: "p1", capacityKwp: 75.24 }] },
    now: 1_000,
    ...overrides,
  });
}

test("cria e relê o projeto preservando payload e versão de schema", async () => {
  const db = createDatabase();
  const created = await seed(db);

  assert.equal(created.status, "ok");
  assert.equal(created.project.revision, 1);

  const read = await getProject(db, { id: "projeto-1", ownerId: owner });
  assert.equal(read.name, "Usina Piracicaba");
  assert.equal(read.payloadSchemaVersion, 8);
  // O servidor não reinterpreta o documento: ele volta idêntico.
  assert.deepEqual(read.payload, {
    projects: [{ id: "p1", capacityKwp: 75.24 }],
  });
});

test("escrita com revisão desatualizada é recusada em vez de sobrescrever", async () => {
  const db = createDatabase();
  await seed(db);

  // Duas abas leem a revisão 1.
  const first = await updateProject(db, {
    id: "projeto-1",
    ownerId: owner,
    expectedRevision: 1,
    name: "Renomeado pela aba A",
    payloadSchemaVersion: 8,
    payload: { autor: "A" },
    now: 2_000,
  });
  const second = await updateProject(db, {
    id: "projeto-1",
    ownerId: owner,
    expectedRevision: 1,
    name: "Renomeado pela aba B",
    payloadSchemaVersion: 8,
    payload: { autor: "B" },
    now: 3_000,
  });

  assert.equal(first.status, "ok");
  assert.equal(first.project.revision, 2);
  assert.equal(second.status, "conflict");
  assert.equal(second.currentRevision, 2);

  // O trabalho da aba A continua lá: o da aba B não o apagou.
  const current = await getProject(db, { id: "projeto-1", ownerId: owner });
  assert.equal(current.name, "Renomeado pela aba A");
  assert.deepEqual(current.payload, { autor: "A" });
});

test("o histórico é acrescido a cada escrita aceita e nunca reescrito", async () => {
  const db = createDatabase();
  await seed(db);
  await updateProject(db, {
    id: "projeto-1",
    ownerId: owner,
    expectedRevision: 1,
    name: "Revisado",
    payloadSchemaVersion: 8,
    payload: { etapa: 2 },
    now: 2_000,
  });
  await updateProject(db, {
    id: "projeto-1",
    ownerId: owner,
    expectedRevision: 9,
    name: "Ignorado",
    payloadSchemaVersion: 8,
    payload: { etapa: 99 },
    now: 3_000,
  });

  const history = await listProjectRevisions(db, { projectId: "projeto-1" });
  assert.equal(history.length, 2, "a escrita recusada não pode entrar na trilha");
  assert.deepEqual(
    history.map((entry) => [entry.revision, entry.source]),
    [
      [1, "create"],
      [2, "update"],
    ],
  );
  // A revisão 1 preserva o payload original, não o estado final.
  assert.deepEqual(history[0].payload, {
    projects: [{ id: "p1", capacityKwp: 75.24 }],
  });
  assert.deepEqual(history[1].payload, { etapa: 2 });
});

test("exclusão some da listagem mas preserva a trilha de auditoria", async () => {
  const db = createDatabase();
  await seed(db);
  const removed = await deleteProject(db, {
    id: "projeto-1",
    ownerId: owner,
    expectedRevision: 1,
    now: 4_000,
  });

  assert.equal(removed.status, "ok");
  assert.deepEqual(await listProjects(db, { ownerId: owner }), []);
  assert.equal(await getProject(db, { id: "projeto-1", ownerId: owner }), null);

  const history = await listProjectRevisions(db, { projectId: "projeto-1" });
  assert.deepEqual(
    history.map((entry) => entry.source),
    ["create", "delete"],
  );
});

test("um projeto não vaza para outro dono", async () => {
  const db = createDatabase();
  await seed(db);

  assert.equal(
    await getProject(db, { id: "projeto-1", ownerId: "outro-dono" }),
    null,
  );
  assert.deepEqual(await listProjects(db, { ownerId: "outro-dono" }), []);

  const intruso = await updateProject(db, {
    id: "projeto-1",
    ownerId: "outro-dono",
    expectedRevision: 1,
    name: "Sequestrado",
    payloadSchemaVersion: 8,
    payload: {},
    now: 5_000,
  });
  assert.equal(intruso.status, "not-found");

  const current = await getProject(db, { id: "projeto-1", ownerId: owner });
  assert.equal(current.name, "Usina Piracicaba");
});

test("recriar um id existente é conflito, não sobrescrita", async () => {
  const db = createDatabase();
  await seed(db);
  const again = await seed(db, { name: "Outro projeto", now: 6_000 });

  assert.equal(again.status, "conflict");
  const current = await getProject(db, { id: "projeto-1", ownerId: owner });
  assert.equal(current.name, "Usina Piracicaba");
});

test("importação do armazenamento local fica marcada na trilha", async () => {
  const db = createDatabase();
  const imported = await seed(db, { source: "import-local" });

  assert.equal(imported.status, "ok");
  const history = await listProjectRevisions(db, { projectId: "projeto-1" });
  assert.equal(history[0].source, "import-local");
});

test("shared editor can list, read, and save without becoming owner", async () => {
  const db = createDatabase();
  await seed(db);
  await db.batch([
    {
      sql: `INSERT INTO project_access
        (project_id, user_id, organization_id, role, granted_by, created_at, updated_at, revoked_at)
        VALUES (?, ?, NULL, 'editor', ?, ?, ?, NULL)`,
      params: ["projeto-1", "editor-1", owner, 1_100, 1_100],
    },
  ]);

  const visible = await listAccessibleProjects(db, { actorId: "editor-1" });
  assert.equal(visible.length, 1);
  assert.equal(visible[0].accessRole, "editor");
  assert.equal(visible[0].ownerId, owner);
  assert.equal(
    (await getAccessibleProject(db, { id: "projeto-1", actorId: "editor-1" }))
      ?.accessRole,
    "editor",
  );

  const saved = await updateAccessibleProject(db, {
    id: "projeto-1",
    actorId: "editor-1",
    expectedRevision: 1,
    name: "Revisado pelo editor",
    payloadSchemaVersion: 9,
    payload: { collaborator: true },
    now: 2_000,
  });
  assert.equal(saved.status, "ok");
  assert.equal(saved.project.accessRole, "editor");
  const history = await listProjectRevisions(db, { projectId: "projeto-1" });
  assert.equal(history.at(-1).authorId, "editor-1");
});

test("reviewer and viewer can see the snapshot but cannot change it", async () => {
  const db = createDatabase();
  await seed(db);
  await db.batch([
    {
      sql: `INSERT INTO project_access
        (project_id, user_id, organization_id, role, granted_by, created_at, updated_at, revoked_at)
        VALUES (?, ?, NULL, ?, ?, ?, ?, NULL)`,
      params: ["projeto-1", "reviewer-1", "reviewer", owner, 1_100, 1_100],
    },
    {
      sql: `INSERT INTO project_access
        (project_id, user_id, organization_id, role, granted_by, created_at, updated_at, revoked_at)
        VALUES (?, ?, NULL, ?, ?, ?, ?, NULL)`,
      params: ["projeto-1", "viewer-1", "viewer", owner, 1_100, 1_100],
    },
  ]);

  for (const actorId of ["reviewer-1", "viewer-1"]) {
    assert.equal((await listAccessibleProjects(db, { actorId })).length, 1);
    const result = await updateAccessibleProject(db, {
      id: "projeto-1",
      actorId,
      expectedRevision: 1,
      name: "Not authorized",
      payloadSchemaVersion: 9,
      payload: {},
      now: 2_000,
    });
    assert.equal(result.status, "forbidden");
  }
  assert.equal((await getProject(db, { id: "projeto-1", ownerId: owner })).revision, 1);
});
