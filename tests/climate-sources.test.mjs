import assert from "node:assert/strict";
import test from "node:test";

import {
  CLIMATE_SOURCE_CATALOG,
  getClimateSource,
  listClimateSourcesByStatus,
} from "../app/climate-sources.ts";

test("catálogo climático tem identificadores únicos e somente links oficiais HTTPS", () => {
  const ids = CLIMATE_SOURCE_CATALOG.map((source) => source.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, [
    "nasa-power",
    "inmet",
    "sonda",
    "labren-atlas",
    "cresesb-sundata",
    "pvgis",
    "nsrdb",
    "era5",
  ]);
  for (const source of CLIMATE_SOURCE_CATALOG) {
    assert.ok(source.officialLinks.length > 0);
    assert.ok(source.limitations.length > 0);
    assert.ok(source.implementationNotes.length > 0);
    assert.ok(
      source.officialLinks.every((link) => link.url.startsWith("https://")),
      `${source.id} contém link não HTTPS`,
    );
  }
});

test("NASA é API ativa e INMET é upload rastreável, não TMY", () => {
  const nasa = getClimateSource("nasa-power");
  const inmet = getClimateSource("inmet");

  assert.equal(nasa.status, "available");
  assert.deepEqual(nasa.integrationModes, ["direct-api"]);
  assert.equal(nasa.typicalMeteorologicalYear, false);
  assert.equal(inmet.status, "available");
  assert.ok(inmet.integrationModes.includes("file-upload"));
  assert.ok(inmet.integrationModes.includes("external-reference"));
  assert.equal(inmet.typicalMeteorologicalYear, false);
  assert.equal(inmet.variables.dni, false);
  assert.equal(inmet.variables.dhi, false);
  assert.ok(inmet.limitations.some((text) => text.includes("kJ/m²")));
  assert.ok(inmet.limitations.some((text) => text.includes("preenchido")));
});

test("SONDA permite upload/referência e exige validação por formato", () => {
  const sonda = getClimateSource("sonda");
  assert.equal(sonda.status, "available");
  assert.deepEqual(sonda.integrationModes, ["file-upload", "external-reference"]);
  assert.ok(sonda.limitations.some((text) => text.includes("formato")));
  assert.equal(sonda.variables.ghi, "varies");
});

test("LABREN e CRESESB permanecem referência, sem fingir série horária", () => {
  const labren = getClimateSource("labren-atlas");
  const cresesb = getClimateSource("cresesb-sundata");

  assert.equal(labren.status, "reference-only");
  assert.deepEqual(labren.integrationModes, ["external-reference"]);
  assert.equal(labren.license.commercialUse, "permission-required");
  assert.match(labren.license.notes, /não pode ser copiada ou reproduzida/u);
  assert.ok(labren.limitations.some((text) => text.includes("não podem ser apresentados como TMY")));
  assert.equal(cresesb.status, "reference-only");
  assert.equal(cresesb.typicalMeteorologicalYear, false);
  assert.ok(cresesb.limitations.some((text) => text.includes("não constituem uma série horária")));
});

test("PVGIS está ativo; NSRDB e ERA5 têm núcleo pronto sem conector direto", () => {
  assert.deepEqual(
    listClimateSourcesByStatus("planned").map((source) => source.id),
    [],
  );
  assert.deepEqual(
    listClimateSourcesByStatus("core-ready").map((source) => source.id),
    ["nsrdb", "era5"],
  );
  assert.equal(getClimateSource("pvgis").status, "available");
  assert.ok(getClimateSource("pvgis").integrationModes.includes("direct-api"));
  assert.ok(getClimateSource("nsrdb").integrationModes.includes("file-upload"));
  assert.ok(getClimateSource("era5").integrationModes.includes("file-upload"));
  assert.ok(getClimateSource("nsrdb").limitations.some((text) => text.includes("chave de API")));
  assert.ok(getClimateSource("era5").limitations.some((text) => text.includes("energia acumulada")));
});

test("filtro por status também separa as fontes disponíveis e de referência", () => {
  assert.deepEqual(
    listClimateSourcesByStatus("available").map((source) => source.id),
    ["nasa-power", "inmet", "sonda", "pvgis"],
  );
  assert.deepEqual(
    listClimateSourcesByStatus("reference-only").map((source) => source.id),
    ["labren-atlas", "cresesb-sundata"],
  );
});
