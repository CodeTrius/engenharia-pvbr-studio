import { env } from "cloudflare:workers";

import { getChatGPTUser } from "../../../chatgpt-auth.ts";
import {
  GOVERNANCE_ATTACHMENT_LIMIT_BYTES,
  type AttachmentCategory,
  type ProjectAccessRole,
} from "../../../governance.ts";

type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { rows_written?: number } }>;
};
type D1DatabaseLike = { prepare(sql: string): D1Statement };
type R2ObjectLike = { body: ReadableStream; httpEtag?: string };
type R2BucketLike = {
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
  get(key: string): Promise<R2ObjectLike | null>;
  delete(key: string): Promise<void>;
};
type Permission = { owner_id: string; revision: number; shared_role: ProjectAccessRole | null };

const json = (payload: unknown, status = 200) => Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
const database = () => (env.DB as unknown as D1DatabaseLike | undefined) ?? null;
const bucket = () => (env.CLIMATE_FILES as unknown as R2BucketLike | undefined) ?? null;
const sameOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
};

async function permissionFor(db: D1DatabaseLike, projectId: string, userId: string) {
  const result = await db.prepare(
    `SELECT p.owner_id, p.revision,
      (SELECT pa.role FROM project_access pa WHERE pa.project_id = p.id AND pa.user_id = ? AND pa.revoked_at IS NULL LIMIT 1) AS shared_role
     FROM projects p WHERE p.id = ? AND p.deleted_at IS NULL AND
       (p.owner_id = ? OR EXISTS (SELECT 1 FROM project_access granted WHERE granted.project_id = p.id AND granted.user_id = ? AND granted.revoked_at IS NULL)) LIMIT 1`,
  ).bind(userId, projectId, userId, userId).all<Permission>();
  return result.results[0] ?? null;
}

async function sha256(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)))
    .map((part) => part.toString(16).padStart(2, "0")).join("");
}

function safeFileName(name: string) {
  const printable = Array.from(name, (character) => character.charCodeAt(0) < 32 ? "_" : character).join("");
  const cleaned = printable.replace(/[\\/:*?"<>|]/g, "_").trim().slice(0, 180);
  return cleaned || "anexo.bin";
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const db = database();
  const storage = bucket();
  if (!db || !storage) return json({ error: "Armazenamento profissional indisponível." }, 503);
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > GOVERNANCE_ATTACHMENT_LIMIT_BYTES + 64 * 1024) return json({ error: "O anexo excede 25 MB." }, 413);
  const form = await request.formData().catch(() => null);
  const projectId = String(form?.get("projectId") ?? "").trim();
  const projectRevision = Number(form?.get("projectRevision"));
  const category = String(form?.get("category") ?? "other") as AttachmentCategory;
  const file = form?.get("file");
  if (!projectId || !Number.isInteger(projectRevision) || !(file instanceof File) || !["climate", "component", "measurement", "report", "evidence", "other"].includes(category)) {
    return json({ error: "Metadados do anexo inválidos." }, 400);
  }
  if (file.size < 1 || file.size > GOVERNANCE_ATTACHMENT_LIMIT_BYTES) return json({ error: "O anexo deve ter entre 1 byte e 25 MB." }, 413);
  const permission = await permissionFor(db, projectId, user.userId);
  if (!permission || permission.shared_role === "viewer") return json({ error: "Sem permissão para anexar ao projeto." }, 403);
  if (permission.revision !== projectRevision) return json({ error: "A revisão mudou; recarregue antes de anexar." }, 409);
  const id = crypto.randomUUID();
  const fileName = safeFileName(file.name);
  const buffer = await file.arrayBuffer();
  const checksum = await sha256(buffer);
  const objectKey = `projects/${permission.owner_id}/${projectId}/attachments/${id}/${encodeURIComponent(fileName)}`;
  const mediaType = file.type || "application/octet-stream";
  await storage.put(objectKey, buffer, {
    httpMetadata: { contentType: mediaType },
    customMetadata: { projectId, projectRevision: String(projectRevision), checksum, uploadedBy: user.userId },
  });
  const now = Date.now();
  try {
    await db.prepare(
      `INSERT INTO project_attachments
        (id, project_id, project_revision, object_key, file_name, media_type, byte_size, checksum, category, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, projectId, projectRevision, objectKey, fileName, mediaType, file.size, checksum, category, user.userId, now).run();
    await db.prepare(
      `INSERT INTO governance_audit_events (id, project_id, actor_id, action, subject_id, metadata, created_at)
       VALUES (?, ?, ?, 'project.attachment-uploaded', ?, ?, ?)`,
    ).bind(crypto.randomUUID(), projectId, user.userId, id, JSON.stringify({ fileName, byteSize: file.size, category, checksum }), now).run();
  } catch (error) {
    await storage.delete(objectKey).catch(() => undefined);
    throw error;
  }
  return json({ attachment: { id, projectRevision, fileName, mediaType, byteSize: file.size, checksum, category, createdAt: now } }, 201);
}

export async function GET(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const db = database();
  const storage = bucket();
  if (!db || !storage) return json({ error: "Armazenamento profissional indisponível." }, 503);
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId")?.trim() ?? "";
  const id = url.searchParams.get("id")?.trim() ?? "";
  const permission = await permissionFor(db, projectId, user.userId);
  if (!permission) return json({ error: "Projeto não encontrado ou sem acesso." }, 404);
  const result = await db.prepare(
    `SELECT object_key, file_name, media_type, checksum FROM project_attachments
     WHERE id = ? AND project_id = ? AND deleted_at IS NULL LIMIT 1`,
  ).bind(id, projectId).all<{ object_key: string; file_name: string; media_type: string; checksum: string }>();
  const attachment = result.results[0];
  if (!attachment) return json({ error: "Anexo não encontrado." }, 404);
  const object = await storage.get(attachment.object_key);
  if (!object) return json({ error: "Blob do anexo não encontrado." }, 404);
  return new Response(object.body, {
    headers: {
      "Content-Type": attachment.media_type,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.file_name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-PVBR-Checksum": attachment.checksum,
    },
  });
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const db = database();
  const storage = bucket();
  if (!db || !storage) return json({ error: "Armazenamento profissional indisponível." }, 503);
  const body = (await request.json().catch(() => null)) as { projectId?: unknown; id?: unknown } | null;
  const projectId = typeof body?.projectId === "string" ? body.projectId : "";
  const id = typeof body?.id === "string" ? body.id : "";
  const permission = await permissionFor(db, projectId, user.userId);
  if (!permission || (permission.owner_id !== user.userId && permission.shared_role !== "editor")) return json({ error: "Sem permissão para remover anexos." }, 403);
  const result = await db.prepare(
    `SELECT object_key, uploaded_by FROM project_attachments WHERE id = ? AND project_id = ? AND deleted_at IS NULL LIMIT 1`,
  ).bind(id, projectId).all<{ object_key: string; uploaded_by: string }>();
  const attachment = result.results[0];
  if (!attachment) return json({ error: "Anexo não encontrado." }, 404);
  if (permission.owner_id !== user.userId && attachment.uploaded_by !== user.userId) return json({ error: "Somente o proprietário ou quem enviou pode remover." }, 403);
  const now = Date.now();
  await db.prepare(`UPDATE project_attachments SET deleted_at = ? WHERE id = ? AND project_id = ?`).bind(now, id, projectId).run();
  await storage.delete(attachment.object_key);
  await db.prepare(
    `INSERT INTO governance_audit_events (id, project_id, actor_id, action, subject_id, metadata, created_at)
     VALUES (?, ?, ?, 'project.attachment-deleted', ?, '{}', ?)`,
  ).bind(crypto.randomUUID(), projectId, user.userId, id, now).run();
  return json({ deleted: true });
}
