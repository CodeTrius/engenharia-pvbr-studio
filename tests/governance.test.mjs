import assert from "node:assert/strict";
import test from "node:test";

import {
  GOVERNANCE_ATTACHMENT_LIMIT_BYTES,
  GOVERNANCE_SCHEMA_VERSION,
  normalizeEmail,
  validateInviteInput,
  validateQualificationInput,
  validateRetentionPolicy,
} from "../app/governance.ts";

test("governança normaliza e valida convite sem fabricar identidade", () => {
  assert.equal(GOVERNANCE_SCHEMA_VERSION, 1);
  assert.equal(normalizeEmail("  Engenheiro@Empresa.COM "), "engenheiro@empresa.com");
  const valid = validateInviteInput({ email: "revisor@empresa.com", role: "reviewer", expiresInDays: 7 });
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.role, "reviewer");
  const invalid = validateInviteInput({ email: "sem-arroba", role: "owner", expiresInDays: 90 });
  assert.equal(invalid.errors.length, 3);
});

test("política de retenção impõe limites e legal hold explícito", () => {
  const valid = validateRetentionPolicy({
    revisionRetentionDays: 3650,
    attachmentRetentionDays: 730,
    deletedProjectRetentionDays: 365,
    legalHold: true,
  });
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.legalHold, true);
  assert.equal(validateRetentionPolicy({
    revisionRetentionDays: 0,
    attachmentRetentionDays: 4000,
    deletedProjectRetentionDays: 29,
  }).errors.length, 3);
});

test("certificação externa exige HTTPS e validade futura", () => {
  const reviewed = validateQualificationInput({
    fingerprint: "sha256:0123456789abcdef",
    status: "technically-reviewed",
    standard: "Procedimento interno EQ-01",
    evidenceUrl: "https://evidencias.example/equipamento.pdf",
  });
  assert.deepEqual(reviewed.errors, []);
  const certified = validateQualificationInput({
    fingerprint: "sha256:0123456789abcdef",
    status: "third-party-certified",
    standard: "IEC 61215",
    evidenceUrl: "http://inseguro.example/laudo.pdf",
    validUntil: Date.now() - 1,
  });
  assert.ok(certified.errors.some((issue) => issue.includes("HTTPS")));
  assert.ok(certified.errors.some((issue) => issue.includes("validade futura")));
});

test("anexos profissionais têm teto explícito de 25 MiB", () => {
  assert.equal(GOVERNANCE_ATTACHMENT_LIMIT_BYTES, 25 * 1024 * 1024);
});
