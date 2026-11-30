import { env } from "cloudflare:workers";

import { getChatGPTUser } from "../../chatgpt-auth.ts";

const MAX_DATASET_BYTES = 32 * 1024 * 1024;

type R2ObjectLike = { text(): Promise<string> };
type R2BucketLike = {
  get(key: string): Promise<R2ObjectLike | null>;
  put(
    key: string,
    value: string,
    options?: {
      httpMetadata?: { contentType: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<unknown>;
};

function json(payload: unknown, status = 200) {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function bucket() {
  return (env as unknown as { CLIMATE_FILES?: R2BucketLike }).CLIMATE_FILES ?? null;
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

function validIdentity(value: unknown, maximumLength: number) {
  return typeof value === "string" && value.length > 0 && value.length <= maximumLength;
}

function objectKey(ownerId: string, projectId: string, checksum: string) {
  return [ownerId, projectId, checksum].map(encodeURIComponent).join("/");
}

function validDataset(value: unknown, checksum: string) {
  if (!value || typeof value !== "object") return false;
  const dataset = value as {
    checksum?: unknown;
    source?: unknown;
    records?: unknown;
    intervalMinutes?: unknown;
  };
  const intervalMinutes =
    typeof dataset.intervalMinutes === "number"
      ? dataset.intervalMinutes
      : 60;
  return (
    dataset.checksum === checksum &&
    typeof dataset.source === "string" &&
    Array.isArray(dataset.records) &&
    [5, 10, 15, 30, 60].includes(intervalMinutes) &&
    Math.abs(dataset.records.length * (intervalMinutes / 60) - 8760) < 1e-9
  );
}

export async function GET(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const storage = bucket();
  if (!storage) return json({ error: "Armazenamento climático indisponível." }, 503);
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");
  const checksum = url.searchParams.get("checksum");
  if (!validIdentity(projectId, 180) || !validIdentity(checksum, 180)) {
    return json({ error: "Identificador climático inválido." }, 400);
  }
  const object = await storage.get(objectKey(user.userId, projectId!, checksum!));
  if (!object) return json({ error: "Série climática não encontrada." }, 404);
  const text = await object.text();
  if (new TextEncoder().encode(text).byteLength > MAX_DATASET_BYTES) {
    return json({ error: "Série climática armazenada excede o limite seguro." }, 413);
  }
  let dataset: unknown;
  try {
    dataset = JSON.parse(text) as unknown;
  } catch {
    return json({ error: "Série climática armazenada está corrompida." }, 422);
  }
  if (!validDataset(dataset, checksum!)) {
    return json({ error: "Série climática armazenada está corrompida." }, 422);
  }
  return json({ dataset });
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const storage = bucket();
  if (!storage) return json({ error: "Armazenamento climático indisponível." }, 503);
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_DATASET_BYTES) {
    return json({ error: "A série climática excede o limite de 8 MB." }, 413);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_DATASET_BYTES) {
    return json({ error: "A série climática excede o limite de 8 MB." }, 413);
  }
  try {
    const body = JSON.parse(text) as {
      projectId?: unknown;
      checksum?: unknown;
      dataset?: unknown;
    };
    if (
      !validIdentity(body.projectId, 180) ||
      !validIdentity(body.checksum, 180) ||
      !validDataset(body.dataset, body.checksum as string)
    ) {
      return json({ error: "Série climática inválida." }, 400);
    }
    const serialized = JSON.stringify(body.dataset);
    await storage.put(
      objectKey(user.userId, body.projectId as string, body.checksum as string),
      serialized,
      {
        httpMetadata: { contentType: "application/json" },
        customMetadata: {
          projectId: body.projectId as string,
          checksum: body.checksum as string,
        },
      },
    );
    return json({ stored: true });
  } catch {
    return json({ error: "O corpo da série climática não é JSON válido." }, 400);
  }
}
