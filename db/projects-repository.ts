/**
 * Repositório de projetos sobre um adaptador SQL mínimo, satisfeito tanto pelo
 * D1 quanto pelo `node:sqlite`. O contrato central é a concorrência otimista:
 * toda escrita declara a revisão que esperava encontrar, e uma escrita
 * desatualizada é recusada em vez de sobrescrever silenciosamente o trabalho
 * de outra aba ou de outro dispositivo.
 */

export type SqlStatementSpec = {
  sql: string;
  params: readonly unknown[];
};

export type SqlBatchResult = {
  rowsAffected: number;
};

export type SqlDatabase = {
  select<T>(spec: SqlStatementSpec): Promise<T[]>;
  /** Executa os comandos como uma unidade atômica, na ordem informada. */
  batch(specs: readonly SqlStatementSpec[]): Promise<SqlBatchResult[]>;
};

export type ProjectRecord = {
  id: string;
  ownerId: string;
  name: string;
  payloadSchemaVersion: number;
  payload: unknown;
  revision: number;
  createdAt: number;
  updatedAt: number;
  accessRole: ProjectAccessRole;
};

export type ProjectAccessRole = "owner" | "editor" | "reviewer" | "viewer";

export type ProjectRevisionRecord = {
  projectId: string;
  revision: number;
  payloadSchemaVersion: number;
  payload: unknown;
  name: string;
  authorId: string;
  source: RevisionSource;
  createdAt: number;
};

export type RevisionSource = "create" | "update" | "delete" | "import-local";

export type WriteResult =
  | { status: "ok"; project: ProjectRecord }
  | { status: "conflict"; currentRevision: number }
  | { status: "not-found" };

type ProjectRowShape = {
  id: string;
  owner_id: string;
  name: string;
  payload_schema_version: number;
  payload: string;
  revision: number;
  created_at: number;
  updated_at: number;
  access_role?: ProjectAccessRole;
};

type RevisionRowShape = {
  project_id: string;
  revision: number;
  payload_schema_version: number;
  payload: string;
  name: string;
  author_id: string;
  source: string;
  created_at: number;
};

const PROJECT_COLUMNS =
  "id, owner_id, name, payload_schema_version, payload, revision, created_at, updated_at";

function toProjectRecord(row: ProjectRowShape): ProjectRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    payloadSchemaVersion: row.payload_schema_version,
    payload: JSON.parse(row.payload),
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    accessRole: row.access_role ?? "owner",
  };
}

/**
 * Acrescenta a linha de auditoria lendo o estado já gravado, e só quando ele
 * está na revisão que esta operação produziria.
 *
 * O `OR IGNORE` é o que torna a escrita segura sob concorrência, e não uma
 * conveniência: a chave (project_id, revision) já existir significa que outra
 * escrita chegou primeiro àquela revisão, ou seja, que a atualização desta
 * operação não se aplicou. Como a revisão é monotônica e cada incremento grava
 * exatamente uma linha de trilha dentro da mesma transação, uma inserção
 * legítima nunca é descartada por engano.
 */
function appendRevisionSpec(
  projectId: string,
  revision: number,
  authorId: string,
  source: RevisionSource,
): SqlStatementSpec {
  return {
    sql: `
      INSERT OR IGNORE INTO project_revisions (
        project_id, revision, payload_schema_version, payload,
        name, author_id, source, created_at
      )
      SELECT id, revision, payload_schema_version, payload, name, ?, ?, updated_at
      FROM projects
      WHERE id = ? AND revision = ?
    `,
    params: [authorId, source, projectId, revision],
  };
}

async function readProjectRow(
  db: SqlDatabase,
  id: string,
  ownerId: string,
  includeDeleted = false,
) {
  const rows = await db.select<ProjectRowShape & { deleted_at: number | null }>({
    sql: `SELECT ${PROJECT_COLUMNS}, deleted_at FROM projects WHERE id = ? AND owner_id = ?`,
    params: [id, ownerId],
  });
  const row = rows[0];
  if (!row) return null;
  if (!includeDeleted && row.deleted_at !== null) return null;
  return row;
}

export async function getProject(
  db: SqlDatabase,
  input: { id: string; ownerId: string },
): Promise<ProjectRecord | null> {
  const row = await readProjectRow(db, input.id, input.ownerId);
  return row ? toProjectRecord(row) : null;
}

export async function listProjects(
  db: SqlDatabase,
  input: { ownerId: string },
): Promise<ProjectRecord[]> {
  const rows = await db.select<ProjectRowShape>({
    sql: `
      SELECT ${PROJECT_COLUMNS} FROM projects
      WHERE owner_id = ? AND deleted_at IS NULL
      ORDER BY updated_at DESC
    `,
    params: [input.ownerId],
  });
  return rows.map(toProjectRecord);
}

/**
 * Lista a uniao entre projetos proprios e compartilhados. A permissao e
 * calculada no banco em vez de confiar em metadados enviados pelo navegador.
 */
export async function listAccessibleProjects(
  db: SqlDatabase,
  input: { actorId: string },
): Promise<ProjectRecord[]> {
  const rows = await db.select<ProjectRowShape>({
    sql: `
      SELECT ${PROJECT_COLUMNS},
        CASE
          WHEN owner_id = ? THEN 'owner'
          ELSE (
            SELECT pa.role FROM project_access pa
            WHERE pa.project_id = projects.id
              AND pa.user_id = ?
              AND pa.revoked_at IS NULL
            LIMIT 1
          )
        END AS access_role
      FROM projects
      WHERE deleted_at IS NULL AND (
        owner_id = ? OR EXISTS (
          SELECT 1 FROM project_access granted
          WHERE granted.project_id = projects.id
            AND granted.user_id = ?
            AND granted.revoked_at IS NULL
        )
      )
      ORDER BY updated_at DESC
    `,
    params: [input.actorId, input.actorId, input.actorId, input.actorId],
  });
  return rows.map(toProjectRecord);
}

export async function getAccessibleProject(
  db: SqlDatabase,
  input: { id: string; actorId: string },
): Promise<ProjectRecord | null> {
  const rows = await db.select<ProjectRowShape>({
    sql: `
      SELECT ${PROJECT_COLUMNS},
        CASE
          WHEN owner_id = ? THEN 'owner'
          ELSE (
            SELECT pa.role FROM project_access pa
            WHERE pa.project_id = projects.id
              AND pa.user_id = ?
              AND pa.revoked_at IS NULL
            LIMIT 1
          )
        END AS access_role
      FROM projects
      WHERE id = ? AND deleted_at IS NULL AND (
        owner_id = ? OR EXISTS (
          SELECT 1 FROM project_access granted
          WHERE granted.project_id = projects.id
            AND granted.user_id = ?
            AND granted.revoked_at IS NULL
        )
      )
      LIMIT 1
    `,
    params: [input.actorId, input.actorId, input.id, input.actorId, input.actorId],
  });
  return rows[0] ? toProjectRecord(rows[0]) : null;
}

export async function listProjectRevisions(
  db: SqlDatabase,
  input: { projectId: string },
): Promise<ProjectRevisionRecord[]> {
  const rows = await db.select<RevisionRowShape>({
    sql: `
      SELECT project_id, revision, payload_schema_version, payload,
             name, author_id, source, created_at
      FROM project_revisions
      WHERE project_id = ?
      ORDER BY revision ASC
    `,
    params: [input.projectId],
  });
  return rows.map((row) => ({
    projectId: row.project_id,
    revision: row.revision,
    payloadSchemaVersion: row.payload_schema_version,
    payload: JSON.parse(row.payload),
    name: row.name,
    authorId: row.author_id,
    source: row.source as RevisionSource,
    createdAt: row.created_at,
  }));
}

export async function createProject(
  db: SqlDatabase,
  input: {
    id: string;
    ownerId: string;
    name: string;
    payloadSchemaVersion: number;
    payload: unknown;
    now: number;
    source?: Extract<RevisionSource, "create" | "import-local">;
  },
): Promise<WriteResult> {
  const existing = await readProjectRow(db, input.id, input.ownerId, true);
  if (existing) {
    return { status: "conflict", currentRevision: existing.revision };
  }
  const source = input.source ?? "create";
  const [insert] = await db.batch([
    {
      // `OR IGNORE` transforma a corrida entre duas criações do mesmo id em
      // zero linhas afetadas, tratado abaixo como conflito, em vez de uma
      // exceção que derrubaria o lote inteiro.
      sql: `
        INSERT OR IGNORE INTO projects (
          id, owner_id, name, payload_schema_version, payload,
          revision, created_at, updated_at, deleted_at
        )
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, NULL)
      `,
      params: [
        input.id,
        input.ownerId,
        input.name,
        input.payloadSchemaVersion,
        JSON.stringify(input.payload),
        input.now,
        input.now,
      ],
    },
    appendRevisionSpec(input.id, 1, input.ownerId, source),
  ]);
  if (insert.rowsAffected === 0) {
    const current = await readProjectRow(db, input.id, input.ownerId, true);
    return current
      ? { status: "conflict", currentRevision: current.revision }
      : { status: "not-found" };
  }
  const project = await getProject(db, { id: input.id, ownerId: input.ownerId });
  return project ? { status: "ok", project } : { status: "not-found" };
}

export async function updateProject(
  db: SqlDatabase,
  input: {
    id: string;
    ownerId: string;
    expectedRevision: number;
    name: string;
    payloadSchemaVersion: number;
    payload: unknown;
    now: number;
  },
): Promise<WriteResult> {
  const nextRevision = input.expectedRevision + 1;
  const [update] = await db.batch([
    {
      sql: `
        UPDATE projects
        SET name = ?, payload_schema_version = ?, payload = ?,
            revision = revision + 1, updated_at = ?
        WHERE id = ? AND owner_id = ? AND deleted_at IS NULL AND revision = ?
      `,
      params: [
        input.name,
        input.payloadSchemaVersion,
        JSON.stringify(input.payload),
        input.now,
        input.id,
        input.ownerId,
        input.expectedRevision,
      ],
    },
    appendRevisionSpec(input.id, nextRevision, input.ownerId, "update"),
  ]);
  if (update.rowsAffected === 0) {
    const current = await readProjectRow(db, input.id, input.ownerId);
    return current
      ? { status: "conflict", currentRevision: current.revision }
      : { status: "not-found" };
  }
  const project = await getProject(db, { id: input.id, ownerId: input.ownerId });
  return project ? { status: "ok", project } : { status: "not-found" };
}

/** Atualiza um projeto proprio ou compartilhado como editor. */
export async function updateAccessibleProject(
  db: SqlDatabase,
  input: {
    id: string;
    actorId: string;
    expectedRevision: number;
    name: string;
    payloadSchemaVersion: number;
    payload: unknown;
    now: number;
  },
): Promise<WriteResult | { status: "forbidden" }> {
  const nextRevision = input.expectedRevision + 1;
  const [update] = await db.batch([
    {
      sql: `
        UPDATE projects
        SET name = ?, payload_schema_version = ?, payload = ?,
            revision = revision + 1, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL AND revision = ? AND (
          owner_id = ? OR EXISTS (
            SELECT 1 FROM project_access editable
            WHERE editable.project_id = projects.id
              AND editable.user_id = ?
              AND editable.role = 'editor'
              AND editable.revoked_at IS NULL
          )
        )
      `,
      params: [
        input.name,
        input.payloadSchemaVersion,
        JSON.stringify(input.payload),
        input.now,
        input.id,
        input.expectedRevision,
        input.actorId,
        input.actorId,
      ],
    },
    appendRevisionSpec(input.id, nextRevision, input.actorId, "update"),
  ]);
  if (update.rowsAffected === 0) {
    const current = await getAccessibleProject(db, {
      id: input.id,
      actorId: input.actorId,
    });
    if (!current) return { status: "not-found" };
    if (current.accessRole !== "owner" && current.accessRole !== "editor") {
      return { status: "forbidden" };
    }
    return { status: "conflict", currentRevision: current.revision };
  }
  const project = await getAccessibleProject(db, {
    id: input.id,
    actorId: input.actorId,
  });
  return project ? { status: "ok", project } : { status: "not-found" };
}

export async function deleteProject(
  db: SqlDatabase,
  input: {
    id: string;
    ownerId: string;
    expectedRevision: number;
    now: number;
  },
): Promise<WriteResult> {
  const nextRevision = input.expectedRevision + 1;
  const [update] = await db.batch([
    {
      sql: `
        UPDATE projects
        SET deleted_at = ?, revision = revision + 1, updated_at = ?
        WHERE id = ? AND owner_id = ? AND deleted_at IS NULL AND revision = ?
      `,
      params: [
        input.now,
        input.now,
        input.id,
        input.ownerId,
        input.expectedRevision,
      ],
    },
    appendRevisionSpec(input.id, nextRevision, input.ownerId, "delete"),
  ]);
  if (update.rowsAffected === 0) {
    const current = await readProjectRow(db, input.id, input.ownerId);
    return current
      ? { status: "conflict", currentRevision: current.revision }
      : { status: "not-found" };
  }
  const deleted = await readProjectRow(db, input.id, input.ownerId, true);
  return deleted
    ? { status: "ok", project: toProjectRecord(deleted) }
    : { status: "not-found" };
}
