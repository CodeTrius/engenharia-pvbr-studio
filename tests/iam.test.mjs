import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_IAM_MODEL,
  DEFAULT_PHYSICAL_IAM,
  IAM_MODEL_VERSION,
  calculateIam,
  iamModelLabel,
  validateIamModel,
} from "../app/iam.ts";

const cosOf = (angleDeg) => Math.cos((angleDeg * Math.PI) / 180);

test("todos os modelos valem 1 na incidência normal", () => {
  const table = {
    kind: "user-table",
    points: [
      { angleDeg: 0, value: 1 },
      { angleDeg: 60, value: 0.95 },
      { angleDeg: 90, value: 0 },
    ],
  };
  for (const model of [DEFAULT_IAM_MODEL, DEFAULT_PHYSICAL_IAM, table]) {
    assert.ok(
      Math.abs(calculateIam(model, cosOf(0)) - 1) < 1e-9,
      `${model.kind} não normaliza em 0°`,
    );
  }
});

test("todos decrescem com o ângulo e zeram no rasante", () => {
  const table = {
    kind: "user-table",
    points: [
      { angleDeg: 0, value: 1 },
      { angleDeg: 45, value: 0.98 },
      { angleDeg: 75, value: 0.85 },
      { angleDeg: 90, value: 0 },
    ],
  };
  for (const model of [DEFAULT_IAM_MODEL, DEFAULT_PHYSICAL_IAM, table]) {
    let previous = calculateIam(model, cosOf(0));
    for (const angle of [10, 30, 50, 70, 85]) {
      const current = calculateIam(model, cosOf(angle));
      assert.ok(
        current <= previous + 1e-9,
        `${model.kind} cresce entre ângulos`,
      );
      previous = current;
    }
    // Feixe paralelo ao plano ou vindo de trás não incide.
    assert.equal(calculateIam(model, 0), 0);
    assert.equal(calculateIam(model, -0.5), 0);
  }
});

test("o Fresnel cai mais rápido que o ASHRAE em incidência rasante", () => {
  // Comportamento conhecido: os dois praticamente coincidem até 60° e o modelo
  // físico penaliza mais o feixe muito inclinado.
  const at = (angle) => ({
    ashrae: calculateIam(DEFAULT_IAM_MODEL, cosOf(angle)),
    physical: calculateIam(DEFAULT_PHYSICAL_IAM, cosOf(angle)),
  });

  const moderate = at(40);
  assert.ok(Math.abs(moderate.ashrae - moderate.physical) < 0.02);

  const grazing = at(80);
  assert.ok(grazing.physical < grazing.ashrae - 0.05);
});

test("vidro mais espesso ou mais absorvente transmite menos", () => {
  const thin = calculateIam(DEFAULT_PHYSICAL_IAM, cosOf(60));
  const thick = calculateIam(
    { ...DEFAULT_PHYSICAL_IAM, thicknessM: 0.006 },
    cosOf(60),
  );
  const absorbing = calculateIam(
    { ...DEFAULT_PHYSICAL_IAM, extinctionCoefficientPerM: 20 },
    cosOf(60),
  );

  // O IAM é normalizado pela incidência normal, então a absorção afeta o
  // resultado apenas pelo caminho extra fora da normal.
  assert.ok(thick < thin);
  assert.ok(absorbing < thin);
});

test("a tabela do fabricante é interpolada linearmente", () => {
  const model = {
    kind: "user-table",
    points: [
      { angleDeg: 0, value: 1 },
      { angleDeg: 60, value: 0.9 },
      { angleDeg: 90, value: 0 },
    ],
  };

  assert.ok(Math.abs(calculateIam(model, cosOf(30)) - 0.95) < 1e-9);
  assert.ok(Math.abs(calculateIam(model, cosOf(60)) - 0.9) < 1e-9);
  // Fora dos extremos o valor da borda é estendido, sem extrapolar.
  const sparse = {
    kind: "user-table",
    points: [
      { angleDeg: 20, value: 0.99 },
      { angleDeg: 70, value: 0.9 },
    ],
  };
  assert.ok(Math.abs(calculateIam(sparse, cosOf(5)) - 0.99) < 1e-9);
  assert.ok(Math.abs(calculateIam(sparse, cosOf(85)) - 0.9) < 1e-9);
});

test("a validação recusa parâmetros impossíveis", () => {
  assert.ok(
    validateIamModel({ kind: "ashrae", b0: 2 }).some(
      (issue) => issue.id === "iam-b0-range",
    ),
  );
  assert.ok(
    validateIamModel({ ...DEFAULT_PHYSICAL_IAM, refractiveIndex: 0.8 }).some(
      (issue) => issue.id === "iam-refractive-index",
    ),
  );
  assert.ok(
    validateIamModel({ ...DEFAULT_PHYSICAL_IAM, thicknessM: 0.5 }).some(
      (issue) => issue.id === "iam-thickness",
    ),
  );
  assert.ok(
    validateIamModel({ kind: "user-table", points: [{ angleDeg: 0, value: 1 }] }).some(
      (issue) => issue.id === "iam-table-too-short",
    ),
  );
  assert.deepEqual(validateIamModel(DEFAULT_IAM_MODEL), []);
  assert.deepEqual(validateIamModel(DEFAULT_PHYSICAL_IAM), []);
});

test("uma tabela crescente é avisada, não silenciosamente aceita", () => {
  const issues = validateIamModel({
    kind: "user-table",
    points: [
      { angleDeg: 0, value: 0.9 },
      { angleDeg: 40, value: 0.95 },
      { angleDeg: 80, value: 0.7 },
    ],
  });

  // Fisicamente o IAM não cresce com o ângulo; ensaio ruidoso merece revisão.
  assert.ok(
    issues.some(
      (issue) =>
        issue.id === "iam-table-not-monotonic" && issue.severity === "warning",
    ),
  );
});

test("os rótulos identificam o modelo no relatório", () => {
  assert.match(iamModelLabel(DEFAULT_IAM_MODEL), /ASHRAE/);
  assert.match(iamModelLabel(DEFAULT_PHYSICAL_IAM), /Fresnel/);
  assert.match(
    iamModelLabel({ kind: "user-table", points: [{ angleDeg: 0, value: 1 }] }),
    /Tabela do fabricante/,
  );
  assert.match(IAM_MODEL_VERSION, /ASHRAE\/Fresnel\/tabela/);
});
