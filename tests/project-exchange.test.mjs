import assert from "node:assert/strict";
import test from "node:test";

import {
  PROJECT_EXCHANGE_FORMAT,
  PROJECT_EXCHANGE_VERSION,
  exportProjectBundle,
  importProjectBundle,
  mergeWithoutOverwriting,
  serializeProjectBundle,
} from "../app/project-exchange.ts";
import { SIMULATION_MODEL_VERSION } from "../app/simulation.ts";

const payload = {
  schemaVersion: 9,
  projects: [
    {
      id: "usina-1",
      name: "Usina Piracicaba",
      capacityKwp: 75.24,
      climate: { source: "nasa-power", year: 2023, checksum: "abc" },
      simulation: { annualEnergyMwh: 123.5, modelVersion: SIMULATION_MODEL_VERSION },
    },
    { id: "usina-2", name: "Ampliação", capacityKwp: 150.5 },
  ],
};

const roundTrip = () => {
  const { bundle } = exportProjectBundle(payload, {
    exportedAt: "2026-01-01T00:00:00.000Z",
  });
  return importProjectBundle(serializeProjectBundle(bundle));
};

test("a ida e volta preserva o documento exatamente", () => {
  const { result, errors } = roundTrip();

  assert.deepEqual(errors, []);
  // O envelope não pode reinterpretar nada: o documento volta idêntico.
  assert.deepEqual(result.payload, payload);
  assert.equal(result.bundle.projectCount, 2);
  assert.equal(result.bundle.payloadSchemaVersion, 9);
  assert.equal(result.bundle.format, PROJECT_EXCHANGE_FORMAT);
  assert.equal(result.bundle.generator, PROJECT_EXCHANGE_VERSION);
});

test("o checksum não depende da ordem das chaves", () => {
  const reordered = {
    projects: payload.projects,
    schemaVersion: payload.schemaVersion,
  };
  const first = exportProjectBundle(payload).bundle;
  const second = exportProjectBundle(reordered).bundle;

  // Serialização estável: reordenar chaves não pode invalidar um backup.
  assert.equal(first.checksum, second.checksum);
});

test("edição manual do conteúdo é detectada", () => {
  const { bundle } = exportProjectBundle(payload, {
    exportedAt: "2026-01-01T00:00:00.000Z",
  });
  const tampered = JSON.parse(serializeProjectBundle(bundle));
  tampered.payload.projects[0].capacityKwp = 999;

  const { result, errors } = importProjectBundle(JSON.stringify(tampered));
  assert.equal(result, null);
  assert.equal(errors[0].code, "checksum-mismatch");
  assert.match(errors[0].message, /corrompido ou editado manualmente/i);
});

test("um formato mais novo é recusado em vez de aberto pela metade", () => {
  const { bundle } = exportProjectBundle(payload);
  const future = { ...bundle, format: PROJECT_EXCHANGE_FORMAT + 1 };

  const { result, errors } = importProjectBundle(JSON.stringify(future));
  assert.equal(result, null);
  assert.equal(errors[0].code, "unsupported-format");
  assert.match(errors[0].message, /Atualize o programa/i);
});

test("resultados de outro motor são marcados como históricos", () => {
  const { bundle } = exportProjectBundle(payload);
  const older = {
    ...bundle,
    modelVersions: {
      simulation: "PVBR Hourly 0.1",
      transposition: "PVBR Transposition 0.1",
    },
  };

  const { result } = importProjectBundle(JSON.stringify(older));
  assert.equal(result.modelDrift, true);
  assert.ok(
    result.warnings.some((warning) =>
      /históricos e recalcule/i.test(warning),
    ),
  );

  // Sem divergência não há alarme falso.
  const current = importProjectBundle(serializeProjectBundle(bundle)).result;
  assert.equal(current.modelDrift, false);
  assert.ok(
    !current.warnings.some((warning) => /históricos/i.test(warning)),
  );
});

test("o pacote declara as versões de modelo vigentes na exportação", () => {
  const { bundle } = exportProjectBundle(payload);

  assert.equal(bundle.modelVersions.simulation, SIMULATION_MODEL_VERSION);
  assert.ok(bundle.modelVersions.transposition.length > 0);
  assert.match(bundle.exportedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("exportar sem projetos é recusado", () => {
  for (const empty of [
    { schemaVersion: 9, projects: [] },
    {},
    null,
  ]) {
    const { bundle, errors } = exportProjectBundle(empty);
    assert.equal(bundle, null);
    assert.equal(errors[0].code, "empty-payload");
  }
});

test("arquivos que não são pacotes são recusados com mensagem própria", () => {
  assert.equal(
    importProjectBundle("isto não é json").errors[0].code,
    "invalid-json",
  );
  assert.equal(
    importProjectBundle(JSON.stringify({ qualquer: "coisa" })).errors[0].code,
    "not-a-bundle",
  );
  // Um documento de armazenamento cru também não é um pacote.
  assert.equal(
    importProjectBundle(JSON.stringify(payload)).errors[0].code,
    "not-a-bundle",
  );
});

test("importar nunca sobrescreve um projeto existente", () => {
  const existing = [
    { id: "usina-1", name: "Usina Piracicaba", capacityKwp: 999 },
    { id: "usina-3", name: "Outra", capacityKwp: 10 },
  ];
  const { merged, copies } = mergeWithoutOverwriting(existing, payload.projects);

  assert.equal(copies, 1);
  assert.equal(merged.length, 4);

  // O original permanece EXATAMENTE como estava: 999 kWp não vira 75,24.
  const original = merged.find((project) => project.id === "usina-1");
  assert.equal(original.capacityKwp, 999);
  assert.equal(original.name, "Usina Piracicaba");

  // E o que veio do pacote entrou identificável, sem perder o conteúdo.
  const copy = merged.find((project) => project.id === "usina-1-importado");
  assert.equal(copy.capacityKwp, 75.24);
  assert.match(copy.name, /\(importado\)$/);

  // Quem não colidiu entra intacto, sem renomear.
  const untouched = merged.find((project) => project.id === "usina-2");
  assert.equal(untouched.name, "Ampliação");
});

test("colisões repetidas não se sobrescrevem entre si", () => {
  const existing = [
    { id: "p", name: "Original" },
    { id: "p-importado", name: "Importado antes" },
  ];
  const incoming = [
    { id: "p", name: "Do pacote A" },
    { id: "p", name: "Do pacote B" },
  ];
  const { merged, copies } = mergeWithoutOverwriting(existing, incoming);

  assert.equal(copies, 2);
  // Quatro entradas distintas: nada foi perdido no caminho.
  assert.equal(merged.length, 4);
  assert.equal(new Set(merged.map((entry) => entry.id)).size, 4);
  assert.equal(merged.find((entry) => entry.id === "p").name, "Original");
  assert.equal(
    merged.find((entry) => entry.id === "p-importado").name,
    "Importado antes",
  );
});

test("importar num espaço vazio preserva os identificadores originais", () => {
  const { merged, copies } = mergeWithoutOverwriting([], payload.projects);

  assert.equal(copies, 0);
  assert.deepEqual(
    merged.map((project) => project.id),
    ["usina-1", "usina-2"],
  );
});

test("a junção não modifica as listas recebidas", () => {
  const existing = [{ id: "usina-1", name: "Original" }];
  const incoming = [{ id: "usina-1", name: "Do pacote" }];
  mergeWithoutOverwriting(existing, incoming);

  assert.equal(existing.length, 1);
  assert.equal(existing[0].name, "Original");
  assert.equal(incoming[0].id, "usina-1");
  assert.equal(incoming[0].name, "Do pacote");
});

test("o arquivo serializado é legível e termina com quebra de linha", () => {
  const { bundle } = exportProjectBundle(payload);
  const text = serializeProjectBundle(bundle);

  assert.ok(text.endsWith("\n"));
  assert.ok(text.includes('"generator"'));
  assert.ok(text.includes('"checksum"'));
  // Indentado: um backup precisa poder ser inspecionado a olho.
  assert.ok(text.includes("\n  "));
});
