import { env } from "cloudflare:workers";

import { getChatGPTUser } from "../../chatgpt-auth.ts";
import { d1Database } from "../../../db/adapters.ts";
import {
  createProject,
  deleteProject,
  listAccessibleProjects,
  updateAccessibleProject,
} from "../../../db/projects-repository.ts";

const MAX_PROJECT_BYTES = 4 * 1024 * 1024;
const PROJECT_SCHEMA_VERSION = 9;

function json(payload: unknown, status = 200) {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function ownerId() {
  return (await getChatGPTUser())?.userId ?? null;
}

function projectDatabase() {
  return env.DB
    ? d1Database(env.DB as Parameters<typeof d1Database>[0])
    : null;
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

async function readBody(request: Request) {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_PROJECT_BYTES) {
    throw new RangeError("O projeto excede o limite de 4 MB por revisão.");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_PROJECT_BYTES) {
    throw new RangeError("O projeto excede o limite de 4 MB por revisão.");
  }
  return JSON.parse(text) as Record<string, unknown>;
}

function projectFromBody(body: Record<string, unknown>) {
  const project = body.project;
  if (!project || typeof project !== "object") return null;
  const id = (project as { id?: unknown }).id;
  const name = (project as { name?: unknown }).name;
  if (
    typeof id !== "string" ||
    !id.trim() ||
    id.length > 160 ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 240
  ) {
    return null;
  }
  return { id, name, payload: project };
}

export async function GET() {
  const owner = await ownerId();
  if (!owner) return json({ error: "Autenticação necessária." }, 401);
  const database = projectDatabase();
  if (!database) return json({ error: "Banco de projetos indisponível." }, 503);
  const projects = await listAccessibleProjects(database, { actorId: owner });
  return json({ projects });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const owner = await ownerId();
  if (!owner) return json({ error: "Autenticação necessária." }, 401);
  const database = projectDatabase();
  if (!database) return json({ error: "Banco de projetos indisponível." }, 503);
  try {
    const body = await readBody(request);
    const project = projectFromBody(body);
    if (!project) return json({ error: "Projeto inválido." }, 400);
    const source = body.source === "import-local" ? "import-local" : "create";
    const result = await createProject(database, {
      ...project,
      ownerId: owner,
      payloadSchemaVersion: PROJECT_SCHEMA_VERSION,
      now: Date.now(),
      source,
    });
    return json(result, result.status === "conflict" ? 409 : result.status === "ok" ? 201 : 404);
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Projeto inválido." },
      error instanceof RangeError ? 413 : 400,
    );
  }
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const owner = await ownerId();
  if (!owner) return json({ error: "Autenticação necessária." }, 401);
  const database = projectDatabase();
  if (!database) return json({ error: "Banco de projetos indisponível." }, 503);
  try {
    const body = await readBody(request);
    const project = projectFromBody(body);
    const expectedRevision = Number(body.expectedRevision);
    if (!project || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
      return json({ error: "Revisão ou projeto inválido." }, 400);
    }
    const result = await updateAccessibleProject(database, {
      ...project,
      actorId: owner,
      expectedRevision,
      payloadSchemaVersion: PROJECT_SCHEMA_VERSION,
      now: Date.now(),
    });
    return json(
      result,
      result.status === "conflict"
        ? 409
        : result.status === "forbidden"
          ? 403
          : result.status === "ok"
            ? 200
            : 404,
    );
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Projeto inválido." },
      error instanceof RangeError ? 413 : 400,
    );
  }
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const owner = await ownerId();
  if (!owner) return json({ error: "Autenticação necessária." }, 401);
  const database = projectDatabase();
  if (!database) return json({ error: "Banco de projetos indisponível." }, 503);
  try {
    const body = await readBody(request);
    const id = typeof body.id === "string" ? body.id : "";
    const expectedRevision = Number(body.expectedRevision);
    if (!id || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
      return json({ error: "Identificador ou revisão inválida." }, 400);
    }
    const result = await deleteProject(database, {
      id,
      ownerId: owner,
      expectedRevision,
      now: Date.now(),
    });
    return json(result, result.status === "conflict" ? 409 : result.status === "ok" ? 200 : 404);
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : "Requisição inválida." },
      error instanceof RangeError ? 413 : 400,
    );
  }
}
