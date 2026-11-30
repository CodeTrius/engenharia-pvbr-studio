/**
 * Filtra os candidatos do CEC pelo próprio motor do PVBR e emite o catálogo.
 *
 * A tradução De Soto → forma PVsyst é aproximada, e uma aproximação pode
 * produzir parâmetros que não reproduzem o catálogo do próprio módulo. Deixar
 * isso passar encheria a base de registros com aparência de dado e
 * comportamento de ruído.
 *
 * O critério é o mesmo que a validação elétrica aplica a um PAN importado: o
 * Pmax resolvido pela curva I–V tem de bater com o declarado. Escrever um
 * segundo critério aqui deixaria o catálogo discordar do motor que o consome.
 *
 * A saída é TABULAR e autodescritiva: o cabeçalho nomeia as colunas e declara
 * os campos constantes, e cada módulo é um vetor. A forma por objeto repetia
 * nomes de campo vinte e um mil vezes e triplicava o arquivo.
 *
 * Uso:
 *   python catalog/build-cec.py
 *   node catalog/validate-cec.mjs
 */

import { readFileSync, writeFileSync } from "node:fs";

import { moduleMppPowerW, modulePowerModel } from "../app/electrical.ts";

/** Mesma tolerância de `module-one-diode-inconsistent`. */
const MAXIMUM_DEVIATION = 0.15;

/** Pontos onde a curva precisa se comportar, além do de catálogo. */
const SANITY_POINTS = [
  { irradianceWm2: 1000, cellTemperatureC: 25 },
  { irradianceWm2: 500, cellTemperatureC: 25 },
  { irradianceWm2: 200, cellTemperatureC: 45 },
];

/** Ordem das colunas numéricas de cada linha. */
const COLUMNS = [
  "pmaxW",
  "vocV",
  "vmpV",
  "iscA",
  "impA",
  "betaVocPercentC",
  "alphaIscPercentC",
  "gammaPmaxPercentC",
  "widthM",
  "heightM",
  "cellsInSeries",
  "seriesResistanceOhm",
  "shuntResistanceRefOhm",
  "shuntResistanceZeroOhm",
  "diodeQualityFactor",
  "photocurrentRefA",
  "saturationCurrentRefA",
  "energyGapEv",
];

const payload = JSON.parse(readFileSync("catalog/cec-candidates.json", "utf8"));
const rejected = new Map();
const reject = (reason) => rejected.set(reason, (rejected.get(reason) ?? 0) + 1);

const seenIdentities = new Set();
const manufacturers = [];
const manufacturerIndex = new Map();
const rows = [];

for (const candidate of payload.modules) {
  if (modulePowerModel(candidate) !== "one-diode-csi") {
    reject("motor recusou o conjunto one-diode");
    continue;
  }

  const powers = SANITY_POINTS.map((point) =>
    moduleMppPowerW(candidate, point.irradianceWm2, point.cellTemperatureC),
  );
  if (powers.some((power) => !Number.isFinite(power) || power <= 0)) {
    reject("curva nao resolve em algum ponto");
    continue;
  }

  // O ponto de catálogo decide: parâmetros que não o reproduzem estão errados,
  // por melhor que a curva pareça noutro lugar.
  if (Math.abs(powers[0] - candidate.pmaxW) / candidate.pmaxW > MAXIMUM_DEVIATION) {
    reject("Pmax fora da tolerancia");
    continue;
  }

  // Menos sol e mais calor não podem render mais. Uma inversão aqui denuncia
  // parâmetros incoerentes que o teste de um ponto só não pega.
  if (!(powers[0] > powers[1] && powers[1] > powers[2])) {
    reject("potencia nao decresce com irradiancia");
    continue;
  }

  // O CEC lista alguns produtos duas vezes, com parametros identicos. Manter as
  // duas entradas faria uma sobrescrever a outra no armazenamento, em silencio,
  // porque o identificador vem de fabricante e modelo.
  const identity = candidate.manufacturer + "||" + candidate.model;
  if (seenIdentities.has(identity)) {
    reject("duplicata do proprio CEC");
    continue;
  }
  seenIdentities.add(identity);

  if (!manufacturerIndex.has(candidate.manufacturer)) {
    manufacturerIndex.set(candidate.manufacturer, manufacturers.length);
    manufacturers.push(candidate.manufacturer);
  }

  rows.push([
    manufacturerIndex.get(candidate.manufacturer),
    candidate.model,
    candidate.technology,
    ...COLUMNS.map((column) =>
      column in candidate ? candidate[column] : candidate.oneDiode[column],
    ),
  ]);
}

const output = {
  source: "cec",
  generator: payload.generator,
  /** Campos iguais em todos os registros, declarados uma vez. */
  constants: {
    maxSystemVoltageV: 1000,
    oneDiodeModel: "crystalline-silicon",
    shuntExponent: 5.5,
    temperatureCoefficientDiodeQualityPercentC: 0,
  },
  /** Campos reconstruídos na leitura, com a regra explícita. */
  derived: {
    alphaImpPercentC: "igual a alphaIscPercentC",
    betaVmpPercentC: "gammaPmaxPercentC menos alphaImpPercentC",
    id: "cec- mais fabricante e modelo em minusculas separados por hifen",
  },
  approximations: payload.approximations,
  validation: {
    rule: `Pmax da curva I-V dentro de ${MAXIMUM_DEVIATION * 100}% do declarado, e potencia monotonica em irradiancia`,
    candidates: payload.modules.length,
    accepted: rows.length,
  },
  /** Primeiras três colunas de cada linha: fabricante, modelo, tecnologia. */
  columns: ["manufacturerIndex", "model", "technology", ...COLUMNS],
  manufacturers,
  rows,
};

// Emitido como módulo, não como .json: o atributo `with { type: "json" }` é
// obrigatório no Node e quebra no Vite — em produção o import apontava para um
// .json que nunca é emitido, e o navegador levava 404.
writeFileSync(
  "app/catalog/cec-modules.data.ts",
  `// Gerado por catalog/build-cec.py. Nao edite a mao.\nexport default ${JSON.stringify(output)};\n`,
  "utf8",
);

const bytes = Buffer.byteLength(JSON.stringify(output));
console.log(`candidatos  : ${payload.modules.length}`);
console.log(`aprovados   : ${rows.length}`);
for (const [reason, count] of [...rejected].sort((a, b) => b[1] - a[1])) {
  console.log(`  rejeitado : ${reason} - ${count}`);
}
console.log(`fabricantes : ${manufacturers.length}`);
console.log(`saida       : app/catalog/cec-modules.data.ts (${(bytes / 1048576).toFixed(2)} MB)`);
