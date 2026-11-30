import assert from "node:assert/strict";
import test from "node:test";

import {
  buildGridAccessDossier,
  GRID_ACCESS_DOSSIER_VERSION,
} from "../app/grid-access.ts";
import { createEmptyEngineeringStudy } from "../app/engineering-lab.ts";
import { PROTECTION_MODEL_VERSION } from "../app/protection.ts";
import {
  createInmetroEquipmentEvidence,
  parseInmetroRegistryHtml,
} from "../app/inmetro-registry.ts";

const baseSystem = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 13,
  totalStrings: 8,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
  gridVoltageV: 380,
  gridPhaseCount: 3,
};

const location = {
  address: "Av. Brasil, 1000",
  city: "Piracicaba",
  state: "SP",
  latitude: -22.72,
  longitude: -47.64,
  altitudeM: 547,
  source: "manual",
};

function engineeringWithEvidence() {
  const study = createEmptyEngineeringStudy();
  study.equipmentQualifications = [
    {
      equipmentFingerprint: "module",
      status: "third-party-certified",
      reviewer: "Organização A",
      standard: "Registro Inmetro 000001/2026",
      evidenceUrl: "https://registro.inmetro.gov.br/module",
      validUntil: null,
      reviewedAt: "2026-08-20T00:00:00.000Z",
    },
    {
      equipmentFingerprint: "inverter",
      status: "third-party-certified",
      reviewer: "Organização A",
      standard: "Registro Inmetro 000002/2026",
      evidenceUrl: "https://registro.inmetro.gov.br/inverter",
      validUntil: null,
      reviewedAt: "2026-08-20T00:00:00.000Z",
    },
  ];
  study.protectionResults = {
    main: {
      modelVersion: PROTECTION_MODEL_VERSION,
      designCurrentAcA: 90,
      minimumAcBreakerA: 125,
      stringShortCircuitCurrentA: 14,
      minimumStringFuseA: 20,
      reverseCurrentPerStringA: 0,
      coldStringVoltageV: 650,
      selectivityMarginMinimum: 1.5,
      selectivityPoints: [],
      checks: [],
      status: "compliant-screening",
      warnings: [],
    },
  };
  return study;
}

function buildInput(overrides = {}) {
  return {
    projectName: "Usina Solar Boa Vista",
    client: "Agro Boa Vista Ltda.",
    location,
    capacityKwp: null,
    system: baseSystem,
    simulation: {},
    engineeringStudy: engineeringWithEvidence(),
    equipmentRegulatoryEvidence: {schemaVersion: 1, records: []},
    distributorId: "CPFL Paulista",
    generatorUnitId: "123456789",
    preparedBy: "Eng. Responsável",
    reviewedBy: "Eng. Revisor",
    ...overrides,
  };
}

function equipmentEvidence(kind, id, manufacturer, model, registrationNumber) {
  const verification = parseInmetroRegistryHtml(`
    <html><head><title>Registro ${registrationNumber}</title></head><body>
      <dl><dt>Status</dt><dd>Ativo</dd>
      <dt>Programa de Avaliação da Conformidade</dt><dd>Sistemas e equipamentos para energia fotovoltaica</dd>
      <dt>Portaria Inmetro</dt><dd>nº 140 de 21/03/2022</dd></dl>
      <address><strong>Detentor brasileiro</strong></address>
      <dl><dt>Fabricante:</dt><dd>${manufacturer}</dd></dl>
      <table><tr><td>07/10/2024</td><td>Incluido</td><td>${manufacturer}</td><td>${model}</td><td>Equipamento FV</td></tr></table>
    </body></html>`, {
    registrationNumber,
    expectedBrand: manufacturer,
    expectedModel: model,
    checkedAt: "2026-08-20T12:00:00.000Z",
  });
  return createInmetroEquipmentEvidence({
    equipmentKind: kind,
    equipmentId: id,
    equipmentRevisionKey: `${id}@fingerprint-${kind}`,
    equipmentFingerprint: `fingerprint-${kind}`,
    manufacturer,
    model,
    verification,
  });
}

test("monta matriz de microgeração sem alegar submissão automática", () => {
  const dossier = buildGridAccessDossier(buildInput());

  assert.equal(dossier.modelVersion, GRID_ACCESS_DOSSIER_VERSION);
  assert.equal(dossier.classification, "microgeneration");
  assert.equal(dossier.overallStatus, "attention");
  assert.equal(dossier.blockedCount, 0);
  assert.equal(dossier.checklist.length, 9);
  assert.ok(dossier.sources.every((source) => source.url.startsWith("https://")));
  assert.match(dossier.disclaimer, /não substitui ART/i);
});

test("bloqueia pacote sem distribuidora, proteção e evidência de equipamentos", () => {
  const dossier = buildGridAccessDossier(
    buildInput({
      distributorId: null,
      generatorUnitId: null,
      engineeringStudy: createEmptyEngineeringStudy(),
    }),
  );

  assert.equal(dossier.overallStatus, "blocked");
  assert.ok(dossier.blockedCount >= 3);
  assert.equal(
    dossier.checklist.find((item) => item.id === "protection-study")?.status,
    "blocked",
  );
  assert.equal(
    dossier.checklist.find((item) => item.id === "utility-form")?.status,
    "blocked",
  );
});

test("exige estudo de rede para minigeração", () => {
  const dossier = buildGridAccessDossier(
    buildInput({
      system: {
        ...baseSystem,
        totalStrings: 20,
        inverterCount: 2,
      },
    }),
  );

  assert.equal(dossier.classification, "minigeneration");
  assert.equal(
    dossier.checklist.find((item) => item.id === "network-study")?.status,
    "blocked",
  );
});

test("sinaliza faixa acima de 3 MW para enquadramento especial", () => {
  const dossier = buildGridAccessDossier(
    buildInput({
      capacityKwp: 4_000,
    }),
  );

  assert.equal(dossier.classification, "minigeneration-special-review");
  assert.equal(
    dossier.checklist.find((item) => item.id === "connection-class")?.status,
    "attention",
  );
});

test("marca a evidência dos equipamentos como pronta com dois registros oficiais ativos", () => {
  const dossier = buildGridAccessDossier(buildInput({
    equipmentRegulatoryEvidence: {
      schemaVersion: 1,
      records: [
        equipmentEvidence("module", "pvbr-topcon-580", "PVBR Referência", "Mono TOPCon 580 W", "004323/2024"),
        equipmentEvidence("inverter", "pvbr-string-60", "PVBR Referência", "String 60K-TL", "004324/2024"),
      ],
    },
  }));

  assert.equal(
    dossier.checklist.find((item) => item.id === "equipment-evidence")?.status,
    "ready",
  );
});
