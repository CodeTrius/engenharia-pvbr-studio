import assert from "node:assert/strict";
import test from "node:test";

import {
  SCENE_DXF_PARSER_VERSION,
  parseDxfScene,
} from "../app/scene-dxf.ts";

/** Monta um DXF ASCII a partir de pares código/valor. */
const dxf = (pairs) =>
  pairs.map(([code, value]) => `${code}\n${value}`).join("\n") + "\n";

const header = (insUnits) =>
  insUnits === null
    ? []
    : [
        [0, "SECTION"],
        [2, "HEADER"],
        [9, "$INSUNITS"],
        [70, String(insUnits)],
        [0, "ENDSEC"],
      ];

/** Um 3DFACE triangular: quarto canto repetindo o terceiro. */
const face = (corners) => {
  const pairs = [[0, "3DFACE"], [8, "0"]];
  const four = corners.length === 4 ? corners : [...corners, corners[2]];
  four.forEach(([x, y, z], corner) => {
    pairs.push([10 + corner, String(x)]);
    pairs.push([20 + corner, String(y)]);
    pairs.push([30 + corner, String(z)]);
  });
  return pairs;
};

const sceneOf = (insUnits, entities) =>
  dxf([
    ...header(insUnits),
    [0, "SECTION"],
    [2, "ENTITIES"],
    ...entities,
    [0, "ENDSEC"],
    [0, "EOF"],
  ]);

/** Cubo simples de 10 unidades, duas faces bastam para ter altura. */
const twoFaces = [
  ...face([
    [0, 0, 0],
    [10, 0, 0],
    [10, 0, 10],
  ]),
  ...face([
    [0, 0, 0],
    [10, 0, 10],
    [0, 0, 10],
  ]),
];

test("um arquivo que não é DXF ASCII é recusado", () => {
  const { result, errors } = parseDxfScene("isto não é um DXF");
  assert.equal(result, null);
  assert.equal(errors[0].code, "not-dxf");
  assert.match(errors[0].message, /bin[áa]rio/i);
});

test("sem unidade declarada a importação para em vez de supor metros", () => {
  // Este é o ponto central: um DXF em milímetros lido como metros produziria
  // obstáculos mil vezes maiores, e a simulação rodaria sem reclamar.
  for (const insUnits of [null, 0]) {
    const { result, errors } = parseDxfScene(sceneOf(insUnits, twoFaces));
    assert.equal(result, null);
    assert.equal(errors[0].code, "unknown-unit");
    assert.match(errors[0].message, /mil[íi]metros/i);
  }
});

test("a unidade do arquivo é aplicada e declarada", () => {
  const { result } = parseDxfScene(sceneOf(4, twoFaces)); // 4 = milímetros
  assert.equal(result.unit.source, "file");
  assert.equal(result.unit.metresPerUnit, 0.001);
  // Dez milímetros são um centímetro: a altura tem que refletir isso.
  assert.ok(Math.abs(result.obstacle.heightM - 0.01) < 1e-9);
});

test("a unidade informada vale quando o arquivo não declara", () => {
  const { result } = parseDxfScene(sceneOf(null, twoFaces), { unit: "cm" });
  assert.equal(result.unit.source, "declared");
  assert.ok(Math.abs(result.obstacle.heightM - 0.1) < 1e-9);
});

test("a mesma geometria em unidades diferentes escala proporcionalmente", () => {
  const millimetres = parseDxfScene(sceneOf(4, twoFaces)).result;
  const metres = parseDxfScene(sceneOf(6, twoFaces)).result;

  assert.ok(
    Math.abs(metres.obstacle.heightM / millimetres.obstacle.heightM - 1000) <
      1e-6,
    "a razão entre metros e milímetros deveria ser exatamente mil",
  );
});

test("um 3DFACE quadrilátero vira dois triângulos", () => {
  const quad = face([
    [0, 0, 0],
    [10, 0, 0],
    [10, 0, 10],
    [0, 0, 10],
  ]);
  const { result } = parseDxfScene(sceneOf(6, quad));
  assert.equal(result.entityCounts.faces, 1);
  assert.equal(result.obstacle.triangles.length, 2);
});

test("um 3DFACE com o quarto canto repetido fica com um triângulo só", () => {
  const { result } = parseDxfScene(
    sceneOf(6, face([
      [0, 0, 0],
      [10, 0, 0],
      [10, 0, 10],
    ])),
  );
  assert.equal(result.obstacle.triangles.length, 1);
});

test("uma polilinha fechada com espessura é extrudada", () => {
  const polyline = [
    [0, "LWPOLYLINE"],
    [8, "0"],
    [70, "1"],
    [38, "0"],
    [39, "8"],
    [10, "0"], [20, "0"],
    [10, "6"], [20, "0"],
    [10, "6"], [20, "4"],
    [10, "0"], [20, "4"],
  ];
  const { result } = parseDxfScene(sceneOf(6, polyline));

  assert.equal(result.entityCounts.extrudedPolylines, 1);
  assert.ok(Math.abs(result.obstacle.heightM - 8) < 1e-9);
  // Quatro paredes de dois triângulos, mais a tampa em leque.
  assert.equal(result.obstacle.triangles.length, 4 * 2 + 2);
});

test("uma polilinha sem espessura não vira obstáculo", () => {
  const flat = [
    [0, "LWPOLYLINE"],
    [70, "1"],
    [10, "0"], [20, "0"],
    [10, "6"], [20, "0"],
    [10, "6"], [20, "4"],
  ];
  const { result, errors } = parseDxfScene(sceneOf(6, flat));

  assert.equal(result, null);
  assert.equal(errors[0].code, "no-geometry");
  // A mensagem precisa dizer o que fazer, e blocos são a causa mais comum.
  assert.match(errors[0].message, /INSERT|bloco/i);
});

test("um desenho totalmente plano é recusado", () => {
  const flatFace = face([
    [0, 0, 0],
    [10, 0, 0],
    [10, 5, 0],
  ]);
  const { result, errors } = parseDxfScene(sceneOf(6, flatFace));

  assert.equal(result, null);
  assert.equal(errors[0].code, "degenerate");
  assert.match(errors[0].message, /n[ãa]o projeta sombra/i);
});

test("a malha é normalizada para a base local e centrada", () => {
  const raised = [
    ...face([
      [100, 200, 50],
      [110, 200, 50],
      [110, 200, 60],
    ]),
    ...face([
      [100, 200, 50],
      [110, 200, 60],
      [100, 200, 60],
    ]),
  ];
  const { result } = parseDxfScene(sceneOf(6, raised));

  // A cota mínima vira zero: a base do obstáculo assenta no terreno local.
  assert.ok(Math.min(...result.obstacle.vertices.map((v) => v.z)) < 1e-9);
  assert.ok(Math.abs(result.obstacle.heightM - 10) < 1e-9);
  // E o centro do desenho vira a posição do obstáculo na cena.
  assert.ok(Math.abs(result.obstacle.xM - 105) < 1e-9);
  assert.ok(Math.abs(result.obstacle.yM - 200) < 1e-9);
});

test("o resultado avisa sobre orientação e proveniência", () => {
  const { result } = parseDxfScene(sceneOf(6, twoFaces), {
    label: "implantacao.dxf",
  });

  assert.equal(result.obstacle.kind, "mesh");
  assert.equal(result.obstacle.name, "implantacao");
  assert.ok(result.obstacle.sourceChecksum.startsWith("fnv1a-"));
  assert.ok(
    result.warnings.some((warning) => warning.includes(SCENE_DXF_PARSER_VERSION)),
  );
  // O DXF não carrega georreferência; ler o eixo errado gira a sombra.
  assert.ok(
    result.warnings.some((warning) => /norte verdadeiro/i.test(warning)),
  );
});

test("entidades não suportadas são contadas em vez de silenciadas", () => {
  const withNoise = [
    ...twoFaces,
    [0, "TEXT"], [1, "Bloco A"],
    [0, "INSERT"], [2, "PREDIO"],
    [0, "DIMENSION"], [8, "cotas"],
  ];
  const { result } = parseDxfScene(sceneOf(6, withNoise));

  assert.equal(result.entityCounts.ignored, 3);
  assert.ok(
    result.warnings.some((warning) => /3 entidade\(s\)/.test(warning)),
  );
});
