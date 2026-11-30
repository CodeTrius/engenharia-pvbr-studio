import { env } from "cloudflare:workers";

import { getChatGPTUser } from "../../chatgpt-auth.ts";

type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { rows_written?: number } }>;
};

type D1DatabaseLike = {
  prepare(sql: string): D1Statement;
};

type ProjectPermission = {
  owner_id: string;
  shared_role: "editor" | "reviewer" | "viewer" | null;
};

type ProjectCommentRow = {
  id: string;
  project_id: string;
  author_id: string;
  author_email: string;
  body: string;
  status: "open" | "resolved";
  created_at: number;
  updated_at: number;
  resolved_at: number | null;
  resolved_by: string | null;
};

const json = (payload: unknown, status = 200) =>
  Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" },
  });

function database() {
  return (env.DB as unknown as D1DatabaseLike | undefined) ?? null;
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

async function permissionFor(
  db: D1DatabaseLike,
  projectId: string,
  userId: string,
) {
  const result = await db
    .prepare(
      `SELECT p.owner_id,
        (SELECT pa.role
          FROM project_access pa
          WHERE pa.project_id = p.id
            AND pa.user_id = ?
            AND pa.revoked_at IS NULL
          LIMIT 1) AS shared_role
       FROM projects p
       WHERE p.id = ? AND p.deleted_at IS NULL AND
         (p.owner_id = ? OR EXISTS (
           SELECT 1 FROM project_access granted
           WHERE granted.project_id = p.id
             AND granted.user_id = ?
             AND granted.revoked_at IS NULL
         ))
       LIMIT 1`,
    )
    .bind(userId, projectId, userId, userId)
    .all<ProjectPermission>();
  return result.results[0] ?? null;
}

function canWrite(permission: ProjectPermission, userId: string) {
  return (
    permission.owner_id === userId ||
    permission.shared_role === "editor" ||
    permission.shared_role === "reviewer"
  );
}

export async function GET(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const db = database();
  if (!db) return json({ error: "Banco colaborativo indisponível." }, 503);
  const projectId = new URL(request.url).searchParams.get("projectId")?.trim() ?? "";
  if (!projectId) return json({ error: "Projeto não informado." }, 400);
  const permission = await permissionFor(db, projectId, user.userId);
  if (!permission) return json({ error: "Projeto não encontrado ou sem acesso." }, 404);
  const comments = await db
    .prepare(
      `SELECT id, project_id, author_id, author_email, body, status,
              created_at, updated_at, resolved_at, resolved_by
       FROM project_comments
       WHERE project_id = ?
       ORDER BY created_at ASC`,
    )
    .bind(projectId)
    .all<ProjectCommentRow>();
  return json({
    permission:
      permission.owner_id === user.userId ? "owner" : permission.shared_role,
    comments: comments.results,
  });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const db = database();
  if (!db) return json({ error: "Banco colaborativo indisponível." }, 503);
  const body = (await request.json().catch(() => null)) as
    | { projectId?: unknown; body?: unknown }
    | null;
  const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
  const commentBody = typeof body?.body === "string" ? body.body.trim() : "";
  if (!projectId || !commentBody || commentBody.length > 4000) {
    return json({ error: "Projeto ou comentário inválido (máximo 4.000 caracteres)." }, 400);
  }
  const permission = await permissionFor(db, projectId, user.userId);
  if (!permission) return json({ error: "Projeto não encontrado ou sem acesso." }, 404);
  if (!canWrite(permission, user.userId)) {
    return json({ error: "O papel de visualização não permite comentar." }, 403);
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO project_comments
        (id, project_id, author_id, author_email, body, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
    )
    .bind(id, projectId, user.userId, user.email, commentBody, now, now)
    .run();
  return json({ id, status: "open", createdAt: now }, 201);
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const db = database();
  if (!db) return json({ error: "Banco colaborativo indisponível." }, 503);
  const body = (await request.json().catch(() => null)) as
    | { projectId?: unknown; commentId?: unknown; resolved?: unknown }
    | null;
  const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
  const commentId = typeof body?.commentId === "string" ? body.commentId.trim() : "";
  if (!projectId || !commentId || typeof body?.resolved !== "boolean") {
    return json({ error: "Solicitação inválida." }, 400);
  }
  const permission = await permissionFor(db, projectId, user.userId);
  if (!permission) return json({ error: "Projeto não encontrado ou sem acesso." }, 404);
  if (!canWrite(permission, user.userId)) {
    return json({ error: "Sem permissão para resolver comentários." }, 403);
  }
  const now = Date.now();
  const outcome = await db
    .prepare(
      `UPDATE project_comments
       SET status = ?, updated_at = ?, resolved_at = ?, resolved_by = ?
       WHERE id = ? AND project_id = ?`,
    )
    .bind(
      body.resolved ? "resolved" : "open",
      now,
      body.resolved ? now : null,
      body.resolved ? user.userId : null,
      commentId,
      projectId,
    )
    .run();
  if ((outcome.meta?.rows_written ?? 0) !== 1) {
    return json({ error: "Comentário não encontrado." }, 404);
  }
  return json({ id: commentId, status: body.resolved ? "resolved" : "open" });
}

