import assert from "node:assert/strict";
import test from "node:test";

import {
  createPvsystImportPreview,
  createPvsystProjectDrafts,
  decodePvsystBytes,
  parsePvsystTextFile,
} from "../app/pvsyst-import.ts";

const officialProjectShape = `PVObject_=pvProject
  Comment=Projeto de validacao
  Version=6.40
  ProjectDate=01/09/26 10:00
  MeteoFileName=Geneve_SYN.MET
  PVObject_SitePrj=pvSite
    Site=Geneve-Cointrin
    Country=Switzerland
    Region=Europe
    Source=MeteoNorm
    Latitude=46.25
    Longitude=6.13
    Altitude=418
    TimeZone=1.00
    Albedo=0.20
  End of PVObject pvSite
  Albedo=0.200,0.210,0.220,0.230,0.240,0.250,0.260,0.250,0.240,0.230,0.220,0.210
  DesignTempMin=-10
  TempOper=50
  TempOperMin=20
  TempOperMax=60
End of PVObject pvProject`;

const variantShape = `PVObject_=pvVariant
  Version=8.0
  Comment=Azimute oeste
  InternalUndocumentedKey=42
  PVObject_System=pvSystem
    AnotherInternalKey=opaque
  End of PVObject pvSystem
End of PVObject pvVariant`;

test("le a estrutura textual do PRJ e extrai somente campos documentados", () => {
  const { preview, errors } = createPvsystImportPreview([
    { name: "Geneve.PRJ", contents: officialProjectShape },
  ]);

  assert.deepEqual(errors, []);
  assert.equal(preview.projectName, "Geneve");
  assert.equal(preview.pvsystVersion, "6.40");
  assert.equal(preview.meteoFileName, "Geneve_SYN.MET");
  assert.equal(preview.site.name, "Geneve-Cointrin");
  assert.equal(preview.site.country, "Switzerland");
  assert.equal(preview.site.latitude, 46.25);
  assert.equal(preview.site.longitude, 6.13);
  assert.equal(preview.site.altitudeM, 418);
  assert.equal(preview.site.albedo.length, 12);
  assert.equal(preview.designTemperatures.minimumC, -10);
  assert.equal(preview.designTemperatures.operatingMaximumC, 60);
  assert.ok(preview.mappedFields.length > 10);
  assert.ok(preview.unmappedFields.some((field) => field.key === "Comment"));
});

test("agrupa PRJ e VCi, mas nao inventa significado para campos internos", () => {
  const { preview, errors } = createPvsystImportPreview([
    { name: "Geneve.PRJ", contents: officialProjectShape },
    { name: "Geneve.VC0", contents: variantShape },
  ]);

  assert.deepEqual(errors, []);
  assert.equal(preview.variants.length, 1);
  assert.equal(preview.variants[0].label, "Azimute oeste");
  assert.equal(preview.variants[0].mappedFieldCount, 0);
  assert.ok(preview.variants[0].unmappedFieldCount >= 3);
  assert.ok(preview.warnings.some((warning) => /contrato publico/i.test(warning)));
});

test("converte cada variante em um projeto do mesmo estudo e pede revisao tecnica", () => {
  const secondVariant = variantShape.replace(
    "Azimute oeste",
    "Azimute leste",
  );
  const { preview } = createPvsystImportPreview([
    { name: "Geneve.PRJ", contents: officialProjectShape },
    { name: "Geneve.VC0", contents: variantShape },
    { name: "Geneve.VC1", contents: secondVariant },
  ]);
  const drafts = createPvsystProjectDrafts(preview);

  assert.equal(drafts.length, 2);
  assert.match(drafts[0].name, /Azimute oeste/);
  assert.match(drafts[1].name, /Azimute leste/);
  assert.equal(drafts[0].capacityKwp, 0);
  assert.equal(drafts[0].location.latitude, 46.25);
  assert.equal(drafts[0].location.source, "manual");
  assert.ok(
    drafts[0].provenance.warnings.some((warning) =>
      /Potencia, equipamentos e arranjo/i.test(warning),
    ),
  );
});

test("permite pre-visualizar variante isolada e deixa o local pendente", () => {
  const { preview, errors } = createPvsystImportPreview([
    { name: "Projeto.VCi", contents: variantShape },
  ]);
  const drafts = createPvsystProjectDrafts(preview);

  assert.deepEqual(errors, []);
  assert.equal(preview.projectFileName, null);
  assert.equal(drafts[0].location, undefined);
  assert.ok(preview.warnings.some((warning) => /sem o arquivo \.PRJ/i.test(warning)));
});

test("recusa arquivo binario e versao textual anterior a 6.40", () => {
  const binary = parsePvsystTextFile({
    name: "Antigo.PRJ",
    contents: "PVObject_=pvProject\0\u0001dados",
  });
  assert.equal(binary.result, null);
  assert.equal(binary.errors[0].code, "binary-format");

  const oldText = parsePvsystTextFile({
    name: "Antigo.PRJ",
    contents: `PVObject_=pvProject
Version=6.30
End of PVObject pvProject`,
  });
  assert.equal(oldText.result, null);
  assert.equal(oldText.errors[0].code, "unsupported-version");
});

test("detecta objetos sem fechamento e mais de um PRJ por lote", () => {
  const malformed = parsePvsystTextFile({
    name: "Quebrado.PRJ",
    contents: "PVObject_=pvProject\nVersion=8.0",
  });
  assert.equal(malformed.result, null);
  assert.equal(malformed.errors[0].code, "malformed-object");

  const duplicate = createPvsystImportPreview([
    { name: "Primeiro.PRJ", contents: officialProjectShape },
    { name: "Segundo.PRJ", contents: officialProjectShape },
  ]);
  assert.equal(duplicate.preview, null);
  assert.equal(duplicate.errors[0].code, "duplicate-project-file");
});

test("recusa raiz de PRJ incorreta, fechamentos trocados e arquivo repetido", () => {
  const wrongRoot = parsePvsystTextFile({
    name: "Errado.PRJ",
    contents: `PVObject_=pvVariant
Version=8.0
End of PVObject pvVariant`,
  });
  assert.equal(wrongRoot.result, null);
  assert.equal(wrongRoot.errors[0].code, "invalid-root");

  const wrongClose = parsePvsystTextFile({
    name: "Errado.PRJ",
    contents: `PVObject_=pvProject
Version=8.0
End of PVObject pvSite`,
  });
  assert.equal(wrongClose.result, null);
  assert.equal(wrongClose.errors[0].code, "malformed-object");

  const duplicateSource = createPvsystImportPreview([
    { name: "Geneve.PRJ", contents: officialProjectShape },
    { name: "geneve.prj", contents: officialProjectShape },
  ]);
  assert.equal(duplicateSource.preview, null);
  assert.equal(duplicateSource.errors[0].code, "duplicate-source-file");
});

test("usa Windows-1252 quando os bytes nao formam UTF-8 valido", () => {
  const bytes = Uint8Array.from([67, 97, 102, 233]);
  const decoded = decodePvsystBytes(bytes);

  assert.equal(decoded.encoding, "windows-1252");
  assert.equal(decoded.contents, "Café");
});
