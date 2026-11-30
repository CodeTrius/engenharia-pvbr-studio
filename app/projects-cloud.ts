export type CloudProjectRecord<T> = {
  id: string;
  name: string;
  payloadSchemaVersion: number;
  payload: T;
  revision: number;
  createdAt: number;
  updatedAt: number;
  accessRole: CloudProjectAccessRole;
};

export type CloudProjectAccessRole = "owner" | "editor" | "reviewer" | "viewer";

export type CloudWriteResult<T> =
  | { status: "ok"; project: CloudProjectRecord<T> }
  | { status: "conflict"; currentRevision: number }
  | { status: "forbidden" }
  | { status: "not-found" };

export class CloudProjectStorageError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CloudProjectStorageError";
    this.status = status;
  }
}

async function responseJson<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!response.ok) {
    throw new CloudProjectStorageError(
      payload?.error ?? "A persistência em nuvem não respondeu corretamente.",
      response.status,
    );
  }
  return payload as T;
}

async function writeResponseJson<T>(response: Response) {
  if (response.status === 409 || response.status === 403 || response.status === 404) {
    return (await response.json()) as CloudWriteResult<T>;
  }
  return responseJson<CloudWriteResult<T>>(response);
}

export async function loadCloudProjects<T>() {
  const response = await fetch("/api/projects", {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (response.status === 401) return null;
  return responseJson<{ projects: CloudProjectRecord<T>[] }>(response);
}

export async function createCloudProject<T>(
  project: T & { id: string; name: string },
  payloadSchemaVersion: number,
  source: "create" | "import-local" = "create",
) {
  return writeResponseJson<T>(
    await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project, payloadSchemaVersion, source }),
    }),
  );
}

export async function updateCloudProject<T>(
  project: T & { id: string; name: string },
  payloadSchemaVersion: number,
  expectedRevision: number,
) {
  return writeResponseJson<T>(
    await fetch("/api/projects", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project, payloadSchemaVersion, expectedRevision }),
    }),
  );
}

export async function deleteCloudProject(
  id: string,
  expectedRevision: number,
) {
  return writeResponseJson<unknown>(
    await fetch("/api/projects", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, expectedRevision }),
    }),
  );
}
