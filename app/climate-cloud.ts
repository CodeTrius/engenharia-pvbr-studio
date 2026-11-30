import type { ClimateDataset } from "./simulation";

type StoredClimateResponse = {
  dataset?: ClimateDataset;
  stored?: boolean;
  error?: string;
};

export class CloudClimateStorageError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CloudClimateStorageError";
    this.status = status;
  }
}

async function parseResponse(response: Response) {
  const payload = (await response.json().catch(() => null)) as
    | StoredClimateResponse
    | null;
  if (!response.ok) {
    throw new CloudClimateStorageError(
      payload?.error ?? "O armazenamento climático não respondeu corretamente.",
      response.status,
    );
  }
  return payload ?? {};
}

/** Retorna `false` quando a sessão não possui identidade de nuvem. */
export async function saveCloudClimateDataset(
  projectId: string,
  dataset: ClimateDataset,
) {
  const response = await fetch("/api/climate-datasets", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, checksum: dataset.checksum, dataset }),
  });
  if (response.status === 401) return false;
  const payload = await parseResponse(response);
  return payload.stored === true;
}

export async function loadCloudClimateDataset(
  projectId: string,
  checksum: string,
) {
  const parameters = new URLSearchParams({ projectId, checksum });
  const response = await fetch(`/api/climate-datasets?${parameters}`, {
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (response.status === 401 || response.status === 404) return null;
  const payload = await parseResponse(response);
  const dataset = payload.dataset;
  if (
    !dataset ||
    dataset.checksum !== checksum ||
    !Array.isArray(dataset.records) ||
    Math.abs(
      dataset.records.length * ((dataset.intervalMinutes ?? 60) / 60) - 8760,
    ) > 1e-9
  ) {
    throw new CloudClimateStorageError(
      "A série climática armazenada não passou na verificação de integridade.",
      422,
    );
  }
  return dataset;
}
