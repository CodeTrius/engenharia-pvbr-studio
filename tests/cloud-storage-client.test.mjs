import assert from "node:assert/strict";
import test from "node:test";

import {
  loadCloudClimateDataset,
  saveCloudClimateDataset,
} from "../app/climate-cloud.ts";
import {
  createCloudProject,
  loadCloudProjects,
} from "../app/projects-cloud.ts";

function dataset() {
  return {
    source: "inmet",
    label: "INMET validado",
    checksum: "checksum-8760",
    latitude: -22.7,
    longitude: -47.6,
    timeZone: 0,
    records: Array.from({ length: 8760 }, (_, index) => ({
      month: 1,
      dayOfMonth: 1,
      dayOfYear: 1,
      hour: index % 24,
      ghiWm2: 0,
      dniWm2: null,
      dhiWm2: null,
      tempAirC: 25,
      windSpeedMs: 1,
    })),
    annualGhiKwhM2: 0,
    meanTemperatureC: 25,
    year: 2023,
    timeStandard: "UTC",
    warnings: [],
  };
}

test("modo anônimo preserva o projeto local sem fingir gravação em nuvem", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 401 });
  try {
    assert.equal(await saveCloudClimateDataset("projeto-1", dataset()), false);
    assert.equal(await loadCloudProjects(), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("série R2 volta somente quando checksum e 8.760 horas reconciliam", async () => {
  const originalFetch = globalThis.fetch;
  const stored = dataset();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.projectId, "projeto-1");
      assert.equal(body.checksum, stored.checksum);
      return Response.json({ stored: true });
    }
    assert.match(url, /projectId=projeto-1/);
    return Response.json({ dataset: stored });
  };
  try {
    assert.equal(await saveCloudClimateDataset("projeto-1", stored), true);
    const loaded = await loadCloudClimateDataset("projeto-1", stored.checksum);
    assert.equal(loaded?.records.length, 8760);
    assert.equal(loaded?.checksum, stored.checksum);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resposta climática corrompida falha de forma fechada", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({ dataset: { ...dataset(), records: [] } });
  try {
    await assert.rejects(
      loadCloudClimateDataset("projeto-1", "checksum-8760"),
      /integridade/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("conflito de revisão D1 volta ao cliente sem virar erro genérico", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json(
      { status: "conflict", currentRevision: 4 },
      { status: 409 },
    );
  try {
    const result = await createCloudProject(
      { id: "projeto-1", name: "Projeto" },
      8,
    );
    assert.deepEqual(result, { status: "conflict", currentRevision: 4 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
