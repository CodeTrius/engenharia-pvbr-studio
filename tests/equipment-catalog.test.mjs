import assert from "node:assert/strict";
import test from "node:test";

import {
  appendInmetroVerificationToRecord,
  EMPTY_EQUIPMENT_LIBRARY,
  PvsystParseError,
  equipmentRecordRevisionKey,
  getInverterCatalogRecords,
  getEquipmentRevisionRecords,
  getLatestEquipmentRecords,
  getModuleCatalogRecords,
  isUsableInverterRecord,
  isUsableModuleRecord,
  latestInmetroEquipmentEvidence,
  mergeEquipmentLibrary,
  normalizeEquipmentLibrary,
  parsePvsystComponentText,
  replaceEquipmentLibraryRecord,
} from "../app/equipment-catalog.ts";
import {
  EquipmentStorageError,
  deleteEquipmentRecord,
  loadEquipmentLibrary,
  saveEquipmentInmetroVerification,
  saveEquipmentRecord,
} from "../app/equipment-storage.ts";
import { parseInmetroRegistryHtml } from "../app/inmetro-registry.ts";
import {
  inverterEffectiveMaxInputCurrentPerMpptA,
  inverterPowerModel,
  moduleQualityLossRecommendationPercent,
  modulePowerModel,
} from "../app/electrical.ts";

const VALID_PAN = `PVObject_=pvModule
  Version=8.0
  PVObject_Commercial=pvCommercial
    Manufacturer=Solar Brasil
    Model=SB 400 Mono
    Width=1.134
    Height=2.278
  End of PVObject pvCommercial
  Technol=mtSiMono
  NCelS=72
  NCelP=1
  NDiode=3
  GRef=1000
  TRef=25
  PNom=400
  Isc=10.24
  Voc=49
  Imp=9.75
  Vmp=41.04
  muISC=4.1
  muVocSpec=-140
  muVmpSpec=-120
  muImpSpec=3.5
  muPmpReq=-0.36
  RShunt=400
  Rp_0=1600
  Rp_Exp=5.5
  RSerie=0.212
  Gamma=0.977
  muGamma=-0.0004
  VMaxIEC=1500
  Absorb=0.9
  CustomBrazilField=INMET
End of PVObject pvModule`;

const VALID_OND_KW = `PVObject_=pvGInverter
  Version=8.0
  PVObject_Commercial=pvCommercial
    Manufacturer=Inversores Brasil
    Model=IB 60K
  End of PVObject pvCommercial
  Converter=TConverter
  MonoTri=Tri
  PNomConv=60
  PMaxOUT=66
  PMaxPV=90
  VAbsMax=1100
  VMppMin=200
  VMPPMax=1000
  NbMPPT=6
  NbInputsPerMPPT=2
  IMax_InMPPT=40
  IMaxSCInMPPT=50
  EfficNom=98
  EfficMax=98.6
  PSeuil=0.3
  ModeOper=MPPT
  CompPMax=Lim
  CompVMax=Cut
  Paux=0.06
  PNight=0.01
  TPMax=25
  TPNom=40
  TPLim1=55
  TPLimAbs=60
  PLim1=45
  PLimAbs=20
  VEff=600
  ProfilPIn=1, 10, 30, 60
  ProfilEffic=90, 97, 98.5, 98
End of PVObject pvGInverter`;

function parsePan(importedAt = "2026-08-08T12:00:00.000Z") {
  return parsePvsystComponentText(VALID_PAN, {
    fileName: "solar-brasil.pan",
    encoding: "utf-8",
    importedAt,
  });
}

function inmetroResult(checkedAt = "2026-08-20T12:00:00.000Z") {
  return parseInmetroRegistryHtml(`
    <html><head><title>Registro 004323/2024</title></head><body>
      <dl><dt>Status</dt><dd>Ativo</dd>
      <dt>Programa de Avaliação da Conformidade</dt><dd>Sistemas e equipamentos para energia fotovoltaica</dd>
      <dt>Portaria Inmetro</dt><dd>nº 140 de 21/03/2022</dd></dl>
      <address><strong>DETENTOR BRASILEIRO LTDA</strong></address>
      <dl><dt>Fabricante:</dt><dd>Solar Brasil</dd></dl>
      <table><tr><td>07/10/2024</td><td>Incluido</td><td>Solar Brasil</td><td>SB 400 Mono</td><td>Módulo FV</td></tr></table>
    </body></html>`, {
    registrationNumber: "004323/2024",
    expectedBrand: "Solar Brasil",
    expectedModel: "SB 400 Mono",
    checkedAt,
  });
}

test("importa PAN textual completo, preserva campos desconhecidos e ativa one-diode", () => {
  const record = parsePan();

  assert.equal(record.kind, "module");
  assert.equal(record.status, "ready");
  assert.equal(isUsableModuleRecord(record), true);
  assert.equal(record.normalized.manufacturer, "Solar Brasil");
  assert.equal(record.normalized.cellsInSeries, 72);
  assert.equal(record.normalized.bypassDiodeCount, 3);
  assert.equal(record.normalized.absorptionFactor, 0.9);
  assert.ok(record.normalized.oneDiode.photocurrentRefA > record.normalized.iscA);
  assert.ok(record.normalized.oneDiode.saturationCurrentRefA > 0);
  assert.equal(modulePowerModel(record.normalized), "one-diode-csi");
  assert.equal(record.normalized.source.kind, "pan");
  assert.equal(record.normalized.source.checksum, record.provenance.rawFingerprint);
  assert.equal(record.raw.text, VALID_PAN);
  assert.deepEqual(
    record.raw.unknownFields.map((field) => [field.key, field.value]),
    [["CustomBrazilField", "INMET"]],
  );
  assert.equal(
    record.raw.fields.find((field) => field.key === "RSerie").usage,
    "model",
  );
  assert.equal(
    record.raw.fields.find((field) => field.key === "CustomBrazilField").usage,
    "unknown",
  );
});

test("PAN completo ativa ARev/BRev e o diodo de bypass no snapshot elétrico", () => {
  const reverseBlock = `  ARev=3.200
  BRev=12.288
  RDiode=0.010
  VRevDiode=-0.70`;
  const record = parsePvsystComponentText(
    VALID_PAN.replace("  Absorb=0.9", `  Absorb=0.9\n${reverseBlock}`),
    { fileName: "solar-brasil-reversa.pan" },
  );

  assert.equal(record.status, "ready");
  assert.equal(isUsableModuleRecord(record), true);
  assert.deepEqual(record.normalized.oneDiode.reverseCharacteristic, {
    aRevQuadraticCoefficientAperV2: 0.0032,
    bRevQuadraticCoefficientAperV2: 0.012288,
    quadraticCoefficientAperV2: 0.012288,
    coefficientSource: "BRev",
    bypassDiodeResistanceOhm: 0.01,
    bypassDiodeForwardVoltageV: 0.7,
    breakdownVoltageV: 15,
  });
  for (const field of ["ARev", "BRev", "RDiode", "VRevDiode"]) {
    assert.equal(
      record.raw.fields.find((entry) => entry.key === field).usage,
      "model",
    );
  }

  const ibc = parsePvsystComponentText(
    VALID_PAN.replace(
      "  Absorb=0.9",
      `  Absorb=0.9\n${reverseBlock.replace("ARev=3.200", "ARev=1100")}`,
    ),
    { fileName: "solar-brasil-ibc.pan" },
  );
  assert.equal(
    ibc.normalized.oneDiode.reverseCharacteristic.coefficientSource,
    "ARev",
  );
  assert.equal(
    ibc.normalized.oneDiode.reverseCharacteristic.quadraticCoefficientAperV2,
    1.1,
  );
});

test("PAN preserva AirMassRef/SandiaAMCorr sem fabricar a curva Sandia", () => {
  const record = parsePvsystComponentText(
    VALID_PAN.replace(
      "  Absorb=0.9",
      "  Absorb=0.9\n  AirMassRef=1.500\n  SandiaAMCorr=50.000",
    ),
    { fileName: "solar-brasil-sandia-reference.pan" },
  );

  assert.equal(record.status, "ready");
  assert.equal(record.normalized.airMassReference, 1.5);
  assert.equal(record.normalized.sandiaAirMassCorrectionParameter, 50);
  assert.equal(record.normalized.spectralAirMassResponse, undefined);
  for (const field of ["AirMassRef", "SandiaAMCorr"]) {
    assert.equal(
      record.raw.fields.find((entry) => entry.key === field).usage,
      "preserved",
    );
  }
  assert.equal(
    record.issues.some(
      (issue) => issue.code === "sandia-air-mass-reference-only",
    ),
    true,
  );
  assert.equal(
    record.issues.some(
      (issue) => issue.code === "preserved-unmodeled-physical-field",
    ),
    false,
  );
});

test("referência Sandia parcial ou inválida gera aviso sem contaminar o motor", () => {
  const partial = parsePvsystComponentText(
    VALID_PAN.replace("  Absorb=0.9", "  Absorb=0.9\n  AirMassRef=1.500"),
    { fileName: "solar-brasil-sandia-partial.pan" },
  );
  assert.equal(partial.status, "ready");
  assert.equal(partial.normalized.airMassReference, 1.5);
  assert.equal(
    partial.issues.some(
      (issue) => issue.code === "incomplete-sandia-air-mass-reference",
    ),
    true,
  );

  const invalid = parsePvsystComponentText(
    VALID_PAN.replace(
      "  Absorb=0.9",
      "  Absorb=0.9\n  AirMassRef=-1\n  SandiaAMCorr=-50",
    ),
    { fileName: "solar-brasil-sandia-invalid.pan" },
  );
  assert.equal(invalid.status, "ready");
  assert.equal(invalid.normalized.airMassReference, undefined);
  assert.equal(invalid.normalized.sandiaAirMassCorrectionParameter, undefined);
  assert.equal(
    invalid.issues.some(
      (issue) => issue.code === "invalid-sandia-air-mass-reference",
    ),
    true,
  );
});

test("PAN transforma PNomTolLow/Up em recomendação revisável de qualidade", () => {
  const symmetric = parsePvsystComponentText(
    VALID_PAN.replace(
      "  PNom=400",
      "  PNom=400\n  PNomTolLow=-3\n  PNomTolUp=3",
    ),
    { fileName: "solar-brasil-tolerance.pan" },
  );

  assert.equal(symmetric.status, "ready");
  assert.equal(symmetric.normalized.nominalPowerToleranceLowPercent, -3);
  assert.equal(symmetric.normalized.nominalPowerToleranceHighPercent, 3);
  assert.equal(moduleQualityLossRecommendationPercent(symmetric.normalized), 1.5);
  for (const field of ["PNomTolLow", "PNomTolUp"]) {
    assert.equal(
      symmetric.raw.fields.find((entry) => entry.key === field).usage,
      "model",
    );
  }

  const positiveSorting = parsePvsystComponentText(
    VALID_PAN.replace(
      "  PNom=400",
      "  PNom=400\n  PNomTolLow=0\n  PNomTolUp=3",
    ),
    { fileName: "solar-brasil-positive-sorting.pan" },
  );
  assert.equal(
    moduleQualityLossRecommendationPercent(positiveSorting.normalized),
    -0.75,
  );
});

test("PAN recusa tolerância nominal parcial ou invertida", () => {
  const partial = parsePvsystComponentText(
    VALID_PAN.replace("  PNom=400", "  PNom=400\n  PNomTolLow=-3"),
    { fileName: "solar-brasil-partial-tolerance.pan" },
  );
  assert.equal(partial.status, "review");
  assert.ok(
    partial.issues.some(
      (issue) => issue.code === "incomplete-nominal-power-tolerance",
    ),
  );

  const inverted = parsePvsystComponentText(
    VALID_PAN.replace(
      "  PNom=400",
      "  PNom=400\n  PNomTolLow=4\n  PNomTolUp=-1",
    ),
    { fileName: "solar-brasil-inverted-tolerance.pan" },
  );
  assert.equal(inverted.status, "review");
  assert.ok(
    inverted.issues.some(
      (issue) => issue.code === "invalid-nominal-power-tolerance",
    ),
  );
  assert.equal(moduleQualityLossRecommendationPercent(inverted.normalized), undefined);
});

test("PAN com característica reversa parcial permanece em revisão", () => {
  const record = parsePvsystComponentText(
    VALID_PAN.replace("  Absorb=0.9", "  Absorb=0.9\n  VRevDiode=-15"),
    { fileName: "solar-brasil-reversa.pan" },
  );

  assert.equal(record.status, "review");
  assert.equal(isUsableModuleRecord(record), false);
  assert.ok(
    record.issues.some(
      (issue) =>
        issue.code === "incomplete-reverse-characteristic" &&
        issue.field === "reverseCharacteristic",
    ),
  );
  assert.equal(
    record.raw.fields.find((field) => field.key === "VRevDiode").usage,
    "preserved",
  );
});

test("fingerprint PAN é determinístico e não depende do horário de importação", () => {
  const first = parsePan("2026-08-08T12:00:00.000Z");
  const second = parsePan("2026-08-09T12:00:00.000Z");

  assert.equal(first.fingerprint, second.fingerprint);
  assert.equal(first.id, second.id);
  assert.notEqual(first.provenance.importedAt, second.provenance.importedAt);
});

test("aceita versões PVsyst com patch e decide encoding por major/minor", () => {
  for (const version of ["7.0.6", "8.0.21"]) {
    const record = parsePvsystComponentText(
      VALID_PAN.replace("Version=8.0", `Version=${version}`),
      { fileName: `patch-${version}.pan` },
    );
    assert.equal(record.status, "ready");
    assert.equal(record.provenance.pvsystVersion, version);
    assert.equal(record.provenance.encoding, "utf-8");
    assert.equal(
      record.issues.some((issue) => issue.code === "invalid-pvsyst-version"),
      false,
    );
  }

  const legacyEncoding = parsePvsystComponentText(
    VALID_PAN.replace("Version=8.0", "Version=6.79"),
    { fileName: "6-79.pan" },
  );
  assert.equal(legacyEncoding.status, "ready");
  assert.equal(legacyEncoding.provenance.encoding, "legacy-unknown");

  const unsupported = parsePvsystComponentText(
    VALID_PAN.replace("Version=8.0", "Version=6.39.9"),
    { fileName: "6-39.pan" },
  );
  assert.equal(unsupported.status, "unsupported");
});

test("importa OND pvGInverter com unidade explícita e ativa curva de eficiência", () => {
  const record = parsePvsystComponentText(VALID_OND_KW, {
    fileName: "ib-60k.ond",
    encoding: "utf-8",
    ondPowerUnit: "kw",
    importedAt: "2026-08-08T12:00:00.000Z",
  });

  assert.equal(record.kind, "inverter");
  assert.equal(record.raw.declaredRootObject, "pvGInverter");
  assert.equal(record.status, "ready");
  assert.equal(isUsableInverterRecord(record), true);
  assert.equal(record.normalized.nominalAcKw, 60);
  assert.equal(record.normalized.maxDcPowerKw, 90);
  assert.equal(record.normalized.thresholdPowerKw, 0.3);
  assert.equal(record.normalized.maximumAcPowerKw, 66);
  assert.equal(record.normalized.mpptWindowMode, "cut");
  assert.equal(record.normalized.overloadMode, "limit");
  assert.equal(record.normalized.standbyPowerKw, 0.06);
  assert.equal(record.normalized.nightPowerKw, 0.01);
  assert.equal(record.normalized.thermalDeratingCurve.length, 4);
  assert.equal(record.normalized.efficiencyCurve.length, 4);
  assert.ok(Math.abs(record.normalized.efficiencyCurve[1].efficiencyPercent - 97) < 1e-9);
  assert.equal(inverterPowerModel(record.normalized), "efficiency-curve");
  assert.equal(record.normalized.source.kind, "ond");
  assert.equal(
    record.issues.some((issue) => issue.code === "ond-power-unit-confirmation"),
    false,
  );
});

test("converte explicitamente potências OND declaradas em watts", () => {
  const watts = VALID_OND_KW
    .replace("PNomConv=60", "PNomConv=60000")
    .replace("PMaxOUT=66", "PMaxOUT=66000")
    .replace("PMaxPV=90", "PMaxPV=90000")
    .replace("PSeuil=0.3", "PSeuil=300")
    .replace("ProfilPIn=1, 10, 30, 60", "ProfilPIn=1000, 10000, 30000, 60000");
  const record = parsePvsystComponentText(watts, {
    fileName: "ib-60k-watts.ond",
    ondPowerUnit: "w",
  });

  assert.equal(record.kind, "inverter");
  assert.equal(record.status, "ready");
  assert.equal(record.normalized.nominalAcKw, 60);
  assert.equal(record.operatingModel.nominalAcPowerW, 60_000);
  assert.equal(record.normalized.thresholdPowerKw, 0.3);
});

test("unidade OND omitida usa kW mas exige confirmação em warning", () => {
  const record = parsePvsystComponentText(VALID_OND_KW, {
    fileName: "ib-60k.ond",
  });

  assert.equal(record.kind, "inverter");
  assert.equal(record.operatingModel.powerUnit, "kw");
  assert.ok(
    record.issues.some((issue) => issue.code === "ond-power-unit-confirmation"),
  );
});

test("rejeita PAN/OND binário anterior ao formato textual", () => {
  assert.throws(
    () =>
      parsePvsystComponentText(`PVObject_=pvModule\0binário`, {
        fileName: "legado.pan",
      }),
    (error) => error instanceof PvsystParseError && error.code === "binary-file",
  );
});

test("campos ausentes nunca são inventados e deixam o registro para revisão", () => {
  const record = parsePvsystComponentText(
    `PVObject_=pvModule
  Version=8.0
  Manufacturer=Solar Brasil
  Model=Ficha incompleta
End of PVObject pvModule`,
    { fileName: "incompleto.pan" },
  );

  assert.equal(record.kind, "module");
  assert.equal(record.status, "review");
  assert.equal(record.normalized.pmaxW, undefined);
  assert.equal(record.normalized.oneDiode, undefined);
  assert.ok(
    record.issues.some(
      (issue) => issue.code === "missing-required-field" && issue.field === "pmaxW",
    ),
  );
});

test("merge elimina duplicata e preserva cada revisão de forma imutável", () => {
  const first = parsePan("2026-08-08T12:00:00.000Z");
  const duplicate = parsePan("2026-08-09T12:00:00.000Z");
  const initial = mergeEquipmentLibrary(EMPTY_EQUIPMENT_LIBRARY, first);
  const deduplicated = mergeEquipmentLibrary(initial, duplicate);

  assert.equal(deduplicated.records.length, 1);
  assert.equal(deduplicated.records[0].revision, 1);
  assert.equal(deduplicated.records[0].provenance.importedAt, first.provenance.importedAt);

  const changed = parsePvsystComponentText(VALID_PAN.replace("PNom=400", "PNom=401"), {
    fileName: "solar-brasil.pan",
    importedAt: "2026-08-10T12:00:00.000Z",
  });
  const revised = mergeEquipmentLibrary(deduplicated, changed);

  assert.equal(revised.records.length, 2);
  const history = getEquipmentRevisionRecords(revised, first.id);
  assert.deepEqual(
    history.map((record) => record.revision),
    [2, 1],
  );
  assert.notEqual(history[0].fingerprint, history[1].fingerprint);
  assert.equal(history[1].raw.text, first.raw.text);
  assert.equal(
    equipmentRecordRevisionKey(history[0]),
    `${history[0].id}@${history[0].fingerprint}`,
  );
  assert.equal(getLatestEquipmentRecords(revised)[0].revision, 2);

  const synchronized = mergeEquipmentLibrary(initial, {
    ...changed,
    revision: 5,
  });
  assert.deepEqual(
    getEquipmentRevisionRecords(synchronized, first.id).map(
      (record) => record.revision,
    ),
    [5, 1],
  );
});

test("evidência Inmetro atualiza o envelope sem alterar a revisão técnica", () => {
  const record = parsePan();
  const library = mergeEquipmentLibrary(EMPTY_EQUIPMENT_LIBRARY, record);
  const verified = appendInmetroVerificationToRecord(record, inmetroResult());
  const updated = replaceEquipmentLibraryRecord(library, verified);

  assert.equal(verified.fingerprint, record.fingerprint);
  assert.equal(verified.revision, record.revision);
  assert.equal(updated.records.length, 1);
  assert.equal(
    latestInmetroEquipmentEvidence(updated.records[0]).verification.registrationNumber,
    "004323/2024",
  );
  assert.equal(
    latestInmetroEquipmentEvidence(updated.records[0]).equipmentRevisionKey,
    equipmentRecordRevisionKey(record),
  );
});

test("OND aplica VMpp_PMax e IdcMax como limites de corrente auditáveis", () => {
  const record = parsePvsystComponentText(
    VALID_OND_KW.replace(
      "  IMax_InMPPT=40",
      "  IMax_InMPPT=40\n  VMpp_PMax=500\n  IdcMax=90",
    ),
    { fileName: "ib-60k-current-limits.ond", ondPowerUnit: "kw" },
  );

  assert.equal(record.status, "ready");
  assert.equal(record.normalized.minimumVoltageForNominalPowerV, 500);
  assert.equal(record.normalized.maximumDcInputCurrentA, 90);
  assert.equal(record.normalized.maxInputCurrentPerMpptA, 40);
  assert.equal(
    inverterEffectiveMaxInputCurrentPerMpptA(record.normalized),
    15,
  );
  assert.equal(record.operatingModel.effectiveMaxInputCurrentPerMpptA, 15);
  for (const field of ["VMpp_PMax", "IdcMax"]) {
    assert.equal(
      record.raw.fields.find((entry) => entry.key === field).usage,
      "model",
    );
  }
  assert.equal(
    record.issues.some(
      (issue) => issue.code === "preserved-unmodeled-physical-field",
    ),
    false,
  );
});

test("VMpp_PMax substitui IMax ausente e IdcMax zero permanece N/A", () => {
  const record = parsePvsystComponentText(
    VALID_OND_KW.replace(
      "  IMax_InMPPT=40",
      "  VMpp_PMax=500\n  IdcMax=0",
    ),
    { fileName: "ib-60k-derived-current.ond", ondPowerUnit: "kw" },
  );
  const expectedA = 60_000 / 0.98 / 500 / 6;

  assert.equal(record.status, "ready");
  assert.ok(
    Math.abs(record.normalized.maxInputCurrentPerMpptA - expectedA) < 1e-9,
  );
  assert.equal(record.normalized.maximumDcInputCurrentA, undefined);
  assert.ok(
    Math.abs(record.operatingModel.effectiveMaxInputCurrentPerMpptA - expectedA) <
      1e-9,
  );

  const outsideWindow = parsePvsystComponentText(
    VALID_OND_KW.replace(
      "  IMax_InMPPT=40",
      "  IMax_InMPPT=40\n  VMpp_PMax=1200",
    ),
    { fileName: "ib-60k-invalid-vmin-pnom.ond", ondPowerUnit: "kw" },
  );
  assert.equal(outsideWindow.status, "review");
  assert.ok(
    outsideWindow.issues.some(
      (issue) =>
        issue.code === "nominal-power-voltage-outside-mppt-window",
    ),
  );
});

test("fingerprint audita mudanças no raw e ids resistem a colisões de slug", () => {
  const original = parsePan();
  const rawChanged = parsePvsystComponentText(
    VALID_PAN.replace("CustomBrazilField=INMET", "CustomBrazilField=ONS"),
    { fileName: "solar-brasil.pan" },
  );
  assert.equal(rawChanged.id, original.id);
  assert.notEqual(rawChanged.fingerprint, original.fingerprint);

  const plus = parsePvsystComponentText(
    VALID_PAN.replace("Model=SB 400 Mono", "Model=SB+400"),
    { fileName: "plus.pan" },
  );
  const space = parsePvsystComponentText(
    VALID_PAN.replace("Model=SB 400 Mono", "Model=SB 400"),
    { fileName: "space.pan" },
  );
  assert.notEqual(plus.id, space.id);
});

test("agregador seleciona a revisão ready mais nova sem ocultá-la por review", () => {
  const ready = parsePan();
  const review = parsePvsystComponentText(
    VALID_PAN.replace("PNom=400", "PNom=800"),
    { fileName: "solar-brasil-review.pan" },
  );
  assert.equal(review.id, ready.id);
  assert.equal(review.status, "review");
  const library = mergeEquipmentLibrary(
    mergeEquipmentLibrary(EMPTY_EQUIPMENT_LIBRARY, ready),
    review,
  );
  const selected = getModuleCatalogRecords(library).find(
    (record) => record.id === ready.id,
  );

  assert.equal(getEquipmentRevisionRecords(library, ready.id).length, 2);
  assert.equal(selected.fingerprint, ready.fingerprint);
  assert.equal(selected.revision, 1);
});

test("normalização do storage remove lixo e mantém a revisão válida mais recente", () => {
  const first = parsePan();
  const latest = { ...first, revision: 3 };
  const normalized = normalizeEquipmentLibrary({
    schemaVersion: 1,
    records: [first, { nonsense: true }, latest],
    updatedAt: 42,
  });

  assert.equal(normalized.records.length, 1);
  assert.equal(normalized.records[0].revision, 3);
  assert.equal(normalized.updatedAt, null);
  assert.deepEqual(normalizeEquipmentLibrary({ schemaVersion: 999, records: [first] }), {
    schemaVersion: 1,
    records: [],
    updatedAt: null,
  });
});

test("agregadores incluem built-ins e somente imports utilizáveis", () => {
  const readyModule = parsePan();
  const reviewModule = parsePvsystComponentText(
    `PVObject_=pvModule
  Version=8.0
  Manufacturer=Incompleto
  Model=Review
End of PVObject pvModule`,
    { fileName: "review.pan" },
  );
  const inverter = parsePvsystComponentText(VALID_OND_KW, {
    fileName: "ib-60k.ond",
    ondPowerUnit: "kw",
  });
  const library = mergeEquipmentLibrary(
    EMPTY_EQUIPMENT_LIBRARY,
    [readyModule, reviewModule, inverter],
  );

  assert.ok(
    getModuleCatalogRecords(library).some(
      (record) => record.normalized.id === readyModule.normalized.id,
    ),
  );
  assert.equal(
    getModuleCatalogRecords(library).some(
      (record) => record.normalized.id === reviewModule.normalized.id,
    ),
    false,
  );
  assert.ok(
    getInverterCatalogRecords(library).some(
      (record) => record.normalized.id === inverter.normalized.id,
    ),
  );
});

test("storage é SSR-safe na leitura e dá erro acionável em mutações sem navegador", async () => {
  const library = await loadEquipmentLibrary();
  assert.deepEqual(library, {
    schemaVersion: 1,
    records: [],
    updatedAt: null,
  });

  await assert.rejects(
    saveEquipmentRecord(parsePan()),
    (error) =>
      error instanceof EquipmentStorageError && error.code === "storage-unavailable",
  );
  await assert.rejects(
    saveEquipmentInmetroVerification(parsePan(), inmetroResult()),
    (error) =>
      error instanceof EquipmentStorageError && error.code === "storage-unavailable",
  );
  await assert.rejects(
    deleteEquipmentRecord("pvsyst-module-solar-brasil-sb-400-mono"),
    (error) =>
      error instanceof EquipmentStorageError && error.code === "storage-unavailable",
  );
});

const VALID_OND_THREE_VOLTAGES = `PVObject_=pvGInverter
  Version=8.0
  PVObject_Commercial=pvCommercial
    Manufacturer=Inversores Brasil
    Model=IB 60K MPPT
  End of PVObject pvCommercial
  Converter=TConverter
    MonoTri=Tri
    PNomConv=60
    PMaxOUT=66
    PMaxPV=90
    VAbsMax=1100
    VMppMin=200
    VMPPMax=1000
    NbMPPT=6
    NbInputsPerMPPT=2
    IMax_InMPPT=40
    IMaxSCInMPPT=50
    EfficNom=98
    EfficMax=98.6
    PSeuil=0.3
    VNomEff=400,600,800
    ProfilPIOV1=TCubicProfile
      NPtsMax=11
      NPtsEff=4
      Point_1=0,0
      Point_2=6000,5580
      Point_3=30000,29100
      Point_4=61224,60000
    End of TCubicProfile
    ProfilPIOV2=TCubicProfile
      NPtsMax=11
      NPtsEff=4
      Point_1=0,0
      Point_2=6000,5700
      Point_3=30000,29400
      Point_4=61224,60000
    End of TCubicProfile
    ProfilPIOV3=TCubicProfile
      NPtsMax=11
      NPtsEff=4
      Point_1=0,0
      Point_2=6000,5640
      Point_3=30000,29250
      Point_4=61224,60000
    End of TCubicProfile
  End of TConverter
End of PVObject pvGInverter`;

test("importa OND com curvas de eficiência em três tensões CC", () => {
  const record = parsePvsystComponentText(VALID_OND_THREE_VOLTAGES, {
    fileName: "ib-60k-mppt.ond",
    encoding: "utf-8",
    importedAt: "2026-08-09T12:00:00.000Z",
    ondPowerUnit: "w",
  });

  assert.equal(record.kind, "inverter");
  assert.equal(record.status, "ready");
  assert.equal(isUsableInverterRecord(record), true);
  assert.equal(record.operatingModel.voltageEfficiencyCurves.length, 3);
  assert.deepEqual(
    record.operatingModel.voltageEfficiencyCurves.map(
      (curve) => curve.inputVoltageV,
    ),
    [400, 600, 800],
  );
  // A origem do perfil não é ponto de operação e não entra na curva.
  assert.equal(record.operatingModel.voltageEfficiencyCurves[0].points.length, 3);
  assert.equal(record.normalized.efficiencyCurves.length, 3);
  assert.equal(inverterPowerModel(record.normalized), "voltage-efficiency-curves");
  assert.equal(
    record.raw.fields.find((field) => field.key === "Point_2").usage,
    "model",
  );
  assert.equal(
    record.raw.unknownFields.some((field) => /^Point_/i.test(field.key)),
    false,
  );

  // 600 V é o perfil mais eficiente na carga parcial declarada.
  const efficiencyAtLowLoad = record.normalized.efficiencyCurves.map(
    (curve) => curve.points[0].efficiencyPercent,
  );
  assert.ok(efficiencyAtLowLoad[1] > efficiencyAtLowLoad[0]);
  assert.ok(efficiencyAtLowLoad[1] > efficiencyAtLowLoad[2]);
});

test("perfil de tensão faltante descarta o conjunto inteiro em vez de usar parte", () => {
  const truncated = VALID_OND_THREE_VOLTAGES.replace(
    / {2}ProfilPIOV3=TCubicProfile[\s\S]*?End of TCubicProfile\n/,
    "",
  );
  const record = parsePvsystComponentText(truncated, {
    fileName: "ib-60k-parcial.ond",
    encoding: "utf-8",
    importedAt: "2026-08-09T12:00:00.000Z",
    ondPowerUnit: "w",
  });

  assert.equal(record.operatingModel.voltageEfficiencyCurves, undefined);
  assert.equal(record.normalized.efficiencyCurves, undefined);
  assert.ok(
    record.issues.some(
      (issue) => issue.code === "incomplete-voltage-efficiency-curves",
    ),
  );
});
