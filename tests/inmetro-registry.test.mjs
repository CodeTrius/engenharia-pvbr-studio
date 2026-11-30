import assert from "node:assert/strict";
import test from "node:test";

import {
  appendProjectEquipmentRegulatoryEvidence,
  buildInmetroRegistryUrl,
  createInmetroEquipmentEvidence,
  isInmetroEquipmentEvidence,
  normalizeProjectEquipmentRegulatoryEvidence,
  normalizeInmetroRegistrationNumber,
  parseInmetroRegistryHtml,
} from "../app/inmetro-registry.ts";

function registryHtml({
  status = "Ativo",
  program = "Sistemas e equipamentos para energia fotovoltaica (módulo, controlador de carga, inversor e bateria)",
  rows = `
    <tr>
      <td class="print">07/10/2024</td>
      <td><span>Incluido</span></td>
      <td>SOLAR N PLUS</td>
      <td>SP-N16/156HG645W</td>
      <td>MÓDULO FOTOVOLTAICO BIFACIAL, POTÊNCIA: 645W</td>
      <td></td>
    </tr>`,
} = {}) {
  return `<!doctype html>
    <html><head><title>Registro 004323/2024 | Avaliação da Conformidade</title></head>
    <body>
      <dl>
        <dt>Status</dt><dd>${status}</dd>
        <dt>Concessão</dt><dd>02/04/2024</dd>
        <dt>Validade</dt><dd>02/04/2028</dd>
      </dl>
      <address><strong>DETENTOR BRASILEIRO LTDA</strong></address>
      <span id="ctl00_MainContent_lbCNPJ">12.345.678/0001-90</span>
      <dl>
        <dt>Programa de Avaliação da Conformidade</dt><dd>${program}</dd>
        <dt>Portaria Inmetro</dt><dd><abbr>nº</abbr> 140 de 21/03/2022</dd>
        <dt>Nome de Família</dt><dd>MÓDULOS - SOLAR N PLUS</dd>
        <dt>Certificado</dt><dd>Não aplicável</dd>
        <dt>Modelo da Avaliação da Conformidade</dt><dd>Não aplicável</dd>
        <dt>Fabricante:</dt><dd>Solar N Plus New Energy Technology Co., LTD.</dd>
      </dl>
      <table><tbody>${rows}</tbody></table>
    </body></html>`;
}

test("normaliza o número e constrói somente a URL oficial de detalhe", () => {
  assert.equal(normalizeInmetroRegistrationNumber(" 004323/2024 "), "004323/2024");
  assert.equal(normalizeInmetroRegistrationNumber("4323/2024"), null);
  const url = new URL(buildInmetroRegistryUrl("004323/2024"));
  assert.equal(url.origin, "https://registro.inmetro.gov.br");
  assert.equal(url.searchParams.get("NumeroRegistro"), "004323/2024");
  assert.equal(url.searchParams.get("pag"), "1");
});

test("confirma registro ativo somente quando o modelo consta como incluído", () => {
  const result = parseInmetroRegistryHtml(registryHtml(), {
    registrationNumber: "004323/2024",
    expectedBrand: "Solar N Plus New Energy Technology",
    expectedModel: "SP N16 156HG645W",
    checkedAt: "2026-08-20T12:00:00.000Z",
  });

  assert.equal(result.status, "active");
  assert.equal(result.assessment, "verified");
  assert.equal(result.isRegisteredForUse, true);
  assert.equal(result.modelMatchQuality, "normalized");
  assert.equal(result.brandMatches, true);
  assert.equal(result.matchedProduct.model, "SP-N16/156HG645W");
  assert.equal(result.ordinance, "nº 140 de 21/03/2022");
  assert.equal(result.holderCnpj, "12.345.678/0001-90");
  assert.equal(result.checkedAt, "2026-08-20T12:00:00.000Z");
});

test("vincula a consulta a uma revisão exata e preserva trilha auditável no projeto", () => {
  const verification = parseInmetroRegistryHtml(registryHtml(), {
    registrationNumber: "004323/2024",
    expectedModel: "SP-N16/156HG645W",
    checkedAt: "2026-08-20T12:00:00.000Z",
  });
  const evidence = createInmetroEquipmentEvidence({
    equipmentKind: "module",
    equipmentId: "solar-n-plus-645",
    equipmentRevisionKey: "solar-n-plus-645@fnv1a64-abc",
    equipmentFingerprint: "fnv1a64-abc",
    manufacturer: "Solar N Plus",
    model: "SP-N16/156HG645W",
    verification,
  });
  const projectEvidence = appendProjectEquipmentRegulatoryEvidence(undefined, evidence);

  assert.equal(isInmetroEquipmentEvidence(evidence), true);
  assert.equal(projectEvidence.records.length, 1);
  assert.equal(projectEvidence.records[0].verification.assessment, "verified");
  assert.notEqual(projectEvidence.records[0].verification, verification);

  const tampered = structuredClone(evidence);
  tampered.verification.sourceUrl = "https://example.com/falso";
  assert.deepEqual(
    normalizeProjectEquipmentRegulatoryEvidence({schemaVersion: 1, records: [tampered]}).records,
    [],
  );
});

test("a exclusão mais recente do modelo impede o selo de registro ativo", () => {
  const rows = `
    <tr><td>10/02/2026</td><td>Excluido</td><td>SOLAR N PLUS</td><td>SP-N16/156HG645W</td><td>Modelo removido</td><td></td></tr>
    <tr><td>07/10/2024</td><td>Incluido</td><td>SOLAR N PLUS</td><td>SP-N16/156HG645W</td><td>Modelo incluído</td><td></td></tr>`;
  const result = parseInmetroRegistryHtml(registryHtml({ rows }), {
    registrationNumber: "004323/2024",
    expectedModel: "SP-N16/156HG645W",
  });

  assert.equal(result.matchedProduct.currentlyIncluded, false);
  assert.equal(result.assessment, "model-not-listed");
  assert.equal(result.isRegisteredForUse, false);
});

test("registro não fotovoltaico e status restrito nunca viram verificação plena", () => {
  const outsideProgram = parseInmetroRegistryHtml(
    registryHtml({ program: "Brinquedos" }),
    {
      registrationNumber: "004323/2024",
      expectedModel: "SP-N16/156HG645W",
    },
  );
  assert.equal(outsideProgram.assessment, "outside-photovoltaic-program");

  const restricted = parseInmetroRegistryHtml(
    registryHtml({ status: "Ativo com restrição" }),
    {
      registrationNumber: "004323/2024",
      expectedModel: "SP-N16/156HG645W",
    },
  );
  assert.equal(restricted.assessment, "active-restriction");
  assert.equal(restricted.isRegisteredForUse, false);
});

test("falha de forma fechada quando a página oficial limita acessos", () => {
  assert.throws(
    () => parseInmetroRegistryHtml(
      "<html><title>Limite de Acessos Excedido</title></html>",
      {
        registrationNumber: "004323/2024",
        expectedModel: "SP-N16/156HG645W",
      },
    ),
    /limite temporário/i,
  );
});
