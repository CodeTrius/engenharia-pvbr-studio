import assert from "node:assert/strict";
import test from "node:test";

import { parseHourlyReferenceCsv } from "../app/parity.ts";
import {
  PUBLIC_PARITY_SUITE_VERSION,
  buildPublicParityCandidateManifest,
  evaluatePublicParityCase,
  parsePublicParityManifestJson,
  summarizePublicParitySuite,
} from "../app/public-parity.ts";

const INPUT_FINGERPRINT = "simulation-input-fixture-v1";
const CLIMATE_CHECKSUM = "climate-fixture-v1";
const SIMULATION_VERSION = "PVBR Simulation Fixture 1.0";

function stageValues(dayIndex, intervalEndHour) {
  const solarHour = intervalEndHour - 0.5;
  const daylightShape = Math.max(0, Math.sin(((solarHour - 6) / 12) * Math.PI));
  const seasonalShape = 0.82 + 0.18 * Math.sin(((dayIndex + 17) / 365) * Math.PI * 2);
  const ghi = daylightShape * seasonalShape;
  const poa = ghi * (1.08 + 0.03 * Math.cos((dayIndex / 365) * Math.PI * 2));
  const effectivePoa = poa * 0.94;
  const dcArray = effectivePoa * 91;
  const acInverter = Math.min(dcArray * 0.965, 76);
  const grid = acInverter * 0.982;
  return { ghi, poa, effectivePoa, dcArray, acInverter, grid };
}

function publicReferenceFixture() {
  const rows = [
    "Export PVsyst",
    "Date;Time;GlobHor;GlobInc;GlobEff;EArray;EOutInv;E_Grid",
    ";;Wh/m2;Wh/m2;Wh/m2;kWh;kWh;kWh",
  ];
  for (let dayIndex = 0; dayIndex < 365; dayIndex += 1) {
    const date = new Date(Date.UTC(2001, 0, 1 + dayIndex));
    const label = `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/2001`;
    for (let hour = 1; hour <= 24; hour += 1) {
      const value = stageValues(dayIndex, hour);
      rows.push([
        label,
        `${String(hour).padStart(2, "0")}:00`,
        (value.ghi * 1000).toFixed(6),
        (value.poa * 1000).toFixed(6),
        (value.effectivePoa * 1000).toFixed(6),
        value.dcArray.toFixed(6),
        value.acInverter.toFixed(6),
        value.grid.toFixed(6),
      ].join(";"));
    }
  }
  return rows.join("\n");
}

function matchingTrace(overrides = {}) {
  return Array.from({ length: 8760 }, (_, hourIndex) => {
    const dayIndex = Math.floor(hourIndex / 24);
    const hour = hourIndex % 24 + 1;
    const value = stageValues(dayIndex, hour);
    return {
      hourIndex,
      ghiKwhM2: value.ghi,
      poaKwhM2: value.poa * (overrides.poaFactor ?? 1),
      effectivePoaKwhM2: value.effectivePoa,
      afterDcWiringKwh: value.dcArray,
      inverterClippedKwh: value.acInverter,
      pvGenerationKwh: value.grid,
      exportKwh: value.grid,
      netGridEnergyKwh: value.grid,
    };
  });
}

function referenceAndCandidate() {
  const parsed = parseHourlyReferenceCsv(publicReferenceFixture(), {
    source: "pvsyst",
    label: "public-case.csv",
    basis: "pv-generation",
    timestampConvention: "interval-end",
    importedAt: "2026-08-20T12:00:00.000Z",
  });
  assert.deepEqual(parsed.errors, []);
  const manifest = buildPublicParityCandidateManifest({
    caseId: "public-case-01",
    title: "Caso público controlado",
    description: "Caso sintético para provar o contrato determinístico da suíte.",
    softwareVersion: "PVsyst fixture",
    reference: parsed.dataset,
    simulationInputFingerprint: INPUT_FINGERPRINT,
    climateChecksum: CLIMATE_CHECKSUM,
    simulationModelVersion: SIMULATION_VERSION,
  });
  return { reference: parsed.dataset, manifest };
}

function evaluate(reference, manifest, trace = matchingTrace()) {
  return evaluatePublicParityCase({
    manifest,
    reference,
    trace,
    simulationInputFingerprint: INPUT_FINGERPRINT,
    climateChecksum: CLIMATE_CHECKSUM,
    simulationModelVersion: SIMULATION_VERSION,
    executedAt: "2026-08-21T12:00:00.000Z",
  });
}

test("caso candidato pode passar numericamente sem liberar alegação pública", () => {
  const { reference, manifest } = referenceAndCandidate();
  const result = evaluate(reference, manifest);

  assert.equal(result.suiteVersion, PUBLIC_PARITY_SUITE_VERSION);
  assert.equal(result.verdict, "passed");
  assert.equal(result.claimEligible, false);
  assert.equal(result.stages.length, 6);
  assert.ok(result.stages.every((stage) => stage.status === "passed"));
  assert.match(result.evidenceFingerprint, /^fnv1a-[0-9a-f]{8}$/);
});

test("revisão independente, referência pública e portas aprovadas liberam somente o caso", () => {
  const { reference, manifest } = referenceAndCandidate();
  const reviewed = {
    ...manifest,
    reference: {
      ...manifest.reference,
      redistribution: "public",
      sourceUrl: "https://example.org/public-case.csv",
    },
    review: {
      status: "independently-reviewed",
      reviewer: "Eng. Revisora",
      organization: "Laboratório independente",
      evidenceUrl: "https://example.org/review/public-case-01",
      reviewedAt: "2026-08-21T10:00:00.000Z",
    },
  };
  const result = evaluate(reference, reviewed);
  const suite = summarizePublicParitySuite([result], "2026-08-21T12:05:00.000Z");

  assert.equal(result.verdict, "passed");
  assert.equal(result.claimEligible, true);
  assert.equal(suite.claimEligibleCount, 1);
  assert.equal(suite.claimLevel, "case-specific-only");
});

test("checksum, clima, entrada e versão congelados bloqueiam o caso antes das métricas", () => {
  const { reference, manifest } = referenceAndCandidate();
  const result = evaluatePublicParityCase({
    manifest,
    reference,
    trace: matchingTrace(),
    simulationInputFingerprint: "input-alterado",
    climateChecksum: "clima-alterado",
    simulationModelVersion: "motor-alterado",
  });

  assert.equal(result.verdict, "blocked");
  assert.equal(result.alignedHourCount, 0);
  assert.ok(result.blockers.some((blocker) => /fingerprint/i.test(blocker)));
  assert.ok(result.blockers.some((blocker) => /checksum climático/i.test(blocker)));
  assert.ok(result.blockers.some((blocker) => /versão do motor/i.test(blocker)));
});

test("cada estágio obrigatório tem porta própria mesmo quando a energia de rede coincide", () => {
  const { reference, manifest } = referenceAndCandidate();
  const result = evaluate(reference, manifest, matchingTrace({ poaFactor: 1.1 }));

  assert.equal(result.verdict, "failed");
  assert.equal(result.stages.find((stage) => stage.stage === "grid").status, "passed");
  assert.equal(result.stages.find((stage) => stage.stage === "poa").status, "failed");
});

test("parser rejeita perfil de tolerância livre e revisão sem evidência pública", () => {
  const { manifest } = referenceAndCandidate();
  const looseProfile = parsePublicParityManifestJson(JSON.stringify({
    ...manifest,
    acceptanceProfileId: "limites-escolhidos-pelo-autor",
  }));
  const unsupportedReview = parsePublicParityManifestJson(JSON.stringify({
    ...manifest,
    review: {
      status: "independently-reviewed",
      reviewer: "Revisor",
      organization: "Organização",
      evidenceUrl: "arquivo-local.pdf",
      reviewedAt: "2026-08-21T10:00:00.000Z",
    },
  }));

  assert.equal(looseProfile.manifest, null);
  assert.ok(looseProfile.errors.some((error) => /tolerâncias livres/i.test(error)));
  assert.equal(unsupportedReview.manifest, null);
  assert.ok(unsupportedReview.errors.some((error) => /evidência pública/i.test(error)));
});
