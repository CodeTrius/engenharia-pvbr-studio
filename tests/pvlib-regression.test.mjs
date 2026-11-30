import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  calculateCellTemperatureC,
  findModule,
  moduleIvSolution,
} from "../app/electrical.ts";
import {
  calculateInfiniteShedsIrradiance,
  calculateSingleAxisOrientation,
  surfaceCosine,
} from "../app/plant.ts";
import { calculateIam } from "../app/iam.ts";
import { calculateSolarPosition } from "../app/simulation.ts";
import { calculateTransposition } from "../app/transposition.ts";

/**
 * Regressão científica contra o pvlib-python. O fixture guarda as entradas e a
 * resposta do pvlib; nenhum número do PVBR entra nele. Regeneração descrita em
 * tests/pvlib/README.md.
 */
const reference = JSON.parse(
  readFileSync(new URL("./pvlib/pvlib-reference.json", import.meta.url), "utf-8"),
);

const oneDiodeModule = {
  ...findModule("pvbr-topcon-580"),
  id: "one-diode-csi",
  cellsInSeries: 72,
  oneDiode: {
    model: "crystalline-silicon",
    seriesResistanceOhm: 0.2,
    shuntResistanceRefOhm: 900,
    shuntResistanceZeroOhm: 4000,
    shuntExponent: 5.5,
    diodeQualityFactor: 1.2,
    photocurrentRefA: 14.2,
    saturationCurrentRefA: 1.1e-9,
    energyGapEv: 1.121,
    temperatureCoefficientDiodeQualityPercentC: 0,
  },
};

test("o fixture declara a referência usada", () => {
  assert.equal(reference.reference, "pvlib-python");
  assert.match(reference.pvlibVersion, /^\d+\.\d+/);
  assert.ok(reference.oneDiode.length > 0);
  assert.ok(reference.transposition.length > 0);
});

test("o modelo de parâmetros não saiu de sincronia com o fixture", () => {
  // Guarda de obsolescência: o fixture foi gerado a partir destes parâmetros.
  // Se o modelo mudar, a comparação do solver perde o sentido e o fixture
  // precisa ser regenerado antes de qualquer conclusão sobre precisão.
  for (const entry of reference.oneDiode) {
    const solution = moduleIvSolution(
      oneDiodeModule,
      entry.irradianceWm2,
      entry.cellTemperatureC,
    );
    assert.ok(solution, `sem solução em ${entry.irradianceWm2} W/m²`);
    for (const key of Object.keys(entry.parameters)) {
      const drift =
        Math.abs(solution.parameters[key] - entry.parameters[key]) /
        Math.abs(entry.parameters[key]);
      assert.ok(
        drift < 1e-12,
        `parâmetro ${key} divergiu do fixture; regenere tests/pvlib/pvlib-reference.json`,
      );
    }
  }
});

test("solver de um diodo reproduz o pvlib em toda a faixa de operação", () => {
  let worstPower = 0;
  let worstVoltage = 0;
  for (const entry of reference.oneDiode) {
    const solution = moduleIvSolution(
      oneDiodeModule,
      entry.irradianceWm2,
      entry.cellTemperatureC,
    );
    const relative = (mine, theirs) => Math.abs(mine - theirs) / theirs;
    const powerError = relative(solution.mppPowerW, entry.pvlib.mppPowerW);
    const voltageError = relative(solution.mppVoltageV, entry.pvlib.mppVoltageV);
    const currentError = relative(solution.mppCurrentA, entry.pvlib.mppCurrentA);
    const vocError = relative(
      solution.openCircuitVoltageV,
      entry.pvlib.openCircuitVoltageV,
    );
    worstPower = Math.max(worstPower, powerError);
    worstVoltage = Math.max(worstVoltage, voltageError);

    assert.ok(powerError < 1e-6, `Pmp em ${entry.irradianceWm2}/${entry.cellTemperatureC}`);
    assert.ok(voltageError < 1e-5, `Vmp em ${entry.irradianceWm2}/${entry.cellTemperatureC}`);
    assert.ok(currentError < 1e-5, `Imp em ${entry.irradianceWm2}/${entry.cellTemperatureC}`);
    assert.ok(vocError < 1e-9, `Voc em ${entry.irradianceWm2}/${entry.cellTemperatureC}`);
  }
  // A potência converge melhor que a tensão porque a curva é plana no máximo.
  assert.ok(worstPower <= worstVoltage);
});

test("transposição reproduz o pvlib nos três modelos", () => {
  const byModel = new Map();
  for (const entry of reference.transposition) {
    const result = calculateTransposition({
      ...entry.input,
      configuration: entry.model,
    });
    const skyError = Math.abs(
      result.poaSkyDiffuseWm2 - entry.pvlib.poaSkyDiffuseWm2,
    );
    const groundError = Math.abs(
      result.components.groundReflectedWm2 - entry.pvlib.groundReflectedWm2,
    );

    assert.ok(
      skyError < 1e-6,
      `difusa do céu em ${entry.model}: ${result.poaSkyDiffuseWm2} vs ${entry.pvlib.poaSkyDiffuseWm2}`,
    );
    assert.ok(groundError < 1e-6, `albedo em ${entry.model}`);

    const seen = byModel.get(entry.model) ?? new Set();
    seen.add(entry.pvlib.poaSkyDiffuseWm2.toFixed(6));
    byModel.set(entry.model, seen);
  }

  // A comparação precisa discriminar: se os modelos colapsassem no mesmo
  // valor, ou se a referência fosse constante, o teste não provaria nada.
  assert.equal(byModel.size, 3);
  assert.ok(byModel.get("hay-davies").size > 16);
  assert.ok(byModel.get("perez-ineichen").size > 16);
});

test("posição solar fica dentro do envelope do modelo de ano médio", () => {
  // As equações NOAA do PVBR não dependem do ano; o SPA do pvlib depende. A
  // comparação mede esse truncamento, então o alvo não é igualdade e sim um
  // envelope conhecido. Reduzi-lo exige trocar o modelo, não afrouxar o teste.
  let worstZenith = 0;
  let worstAzimuthAwayFromZenith = 0;
  const worstZenithByDay = new Map();

  for (const entry of reference.solarPosition) {
    const position = calculateSolarPosition(
      entry.dayNumber,
      entry.localHour,
      entry.latitudeDeg,
      entry.longitudeDeg,
      entry.timeZone,
    );
    const zenithError = Math.abs(position.zenithDeg - entry.pvlib.zenithDeg);
    const rawAzimuthError = Math.abs(
      position.azimuthDeg - entry.pvlib.azimuthDeg,
    );
    const azimuthError = Math.min(rawAzimuthError, 360 - rawAzimuthError);

    worstZenith = Math.max(worstZenith, zenithError);
    worstZenithByDay.set(
      entry.dayNumber,
      Math.max(worstZenithByDay.get(entry.dayNumber) ?? 0, zenithError),
    );
    // O azimute é mal-condicionado com o sol a pino: um erro angular pequeno
    // gira muito o azimute, e isso quase não afeta a incidência. Fora dessa
    // vizinhança ele precisa ser bem comportado.
    if (entry.pvlib.zenithDeg > 20) {
      worstAzimuthAwayFromZenith = Math.max(
        worstAzimuthAwayFromZenith,
        azimuthError,
      );
    }
  }

  assert.ok(worstZenith < 0.5, `zênite: ${worstZenith}`);
  assert.ok(
    worstAzimuthAwayFromZenith < 1,
    `azimute longe do zênite: ${worstAzimuthAwayFromZenith}`,
  );
  // Assinatura do modelo de ano médio: o erro é máximo perto dos equinócios,
  // onde a declinação varia mais rápido, e mínimo perto dos solstícios.
  assert.ok(worstZenithByDay.get(80) > worstZenithByDay.get(355) * 3);
  assert.ok(worstZenithByDay.get(264) > worstZenithByDay.get(355) * 3);
});

test("núcleo do balanço térmico reproduz o Faiman do pvlib", () => {
  // O PVBR estende Faiman com o fator de absorção e a subtração da energia
  // elétrica extraída, como o PVsyst. Zerando as duas extensões, o que sobra
  // tem de ser exatamente Ta + G/U.
  const bareModule = {
    ...findModule("pvbr-topcon-580"),
    id: "faiman-puro",
    absorptionFactor: 1,
    pmaxW: 0,
  };
  let worst = 0;
  for (const entry of reference.cellTemperature) {
    const ours = calculateCellTemperatureC(
      bareModule,
      entry.poaWm2,
      entry.ambientTemperatureC,
      entry.windSpeedMs,
      entry.thermalU0Wm2K,
      entry.thermalU1Wm2KPerMs,
    );
    worst = Math.max(worst, Math.abs(ours - entry.pvlib.cellTemperatureC));
  }
  assert.ok(worst < 1e-9, `desvio do núcleo: ${worst}`);
});

test("as extensões do PVsyst esfriam a célula, e sempre nesse sentido", () => {
  // Absorção < 1 e energia elétrica retirada do balanço só podem reduzir a
  // temperatura. Um caso mais quente que o Faiman puro indicaria erro de sinal.
  const referenceModule = findModule("pvbr-topcon-580");
  let largestDrop = 0;
  for (const entry of reference.cellTemperature) {
    const ours = calculateCellTemperatureC(
      referenceModule,
      entry.poaWm2,
      entry.ambientTemperatureC,
      entry.windSpeedMs,
      entry.thermalU0Wm2K,
      entry.thermalU1Wm2KPerMs,
    );
    assert.ok(
      ours <= entry.pvlib.cellTemperatureC + 1e-9,
      `mais quente que o Faiman puro em G=${entry.poaWm2}`,
    );
    largestDrop = Math.max(largestDrop, entry.pvlib.cellTemperatureC - ours);
  }
  // A diferença é grande o bastante para importar no rendimento: registrá-la
  // impede que alguém troque um modelo pelo outro achando que dá na mesma.
  assert.ok(largestDrop > 5, `queda máxima: ${largestDrop}`);
});

test("tracker de eixo único reproduz pvlib.tracking.singleaxis", () => {
  // O módulo declara ser porta escalar desse algoritmo. A afirmação vale para
  // eixo inclinado, azimute girado, inclinação transversal, limites mecânicos
  // e backtracking ligado ou desligado — não só para o eixo N-S horizontal.
  const worst = { theta: 0, tilt: 0, azimuth: 0, aoi: 0 };
  const thetaByBacktracking = new Map();

  for (const entry of reference.singleAxis) {
    const ours = calculateSingleAxisOrientation(
      entry.solarZenithDeg,
      entry.solarAzimuthDeg,
      {
        kind: "single-axis",
        axisTiltDeg: entry.axisTiltDeg,
        axisAzimuthDeg: entry.axisAzimuthDeg,
        minRotationDeg: -entry.maxRotationDeg,
        maxRotationDeg: entry.maxRotationDeg,
        backtracking: entry.backtracking,
        crossAxisTiltDeg: entry.crossAxisTiltDeg,
        rows: {
          collectorWidthM: entry.collectorWidthM,
          pitchM: entry.pitchM,
          centerHeightM: 1.5,
          rowCount: 10,
        },
      },
    );

    // "Sem posição válida" precisa coincidir: o pvlib marca com NaN, nós com
    // null. Divergir aqui esconderia horas inteiras do cálculo.
    assert.equal(
      ours === null,
      entry.pvlib.trackerThetaDeg === null,
      `presença de solução divergiu em z=${entry.solarZenithDeg}`,
    );
    if (!ours) continue;

    const deltaAzimuth = Math.abs(
      ours.surfaceAzimuthDeg - entry.pvlib.surfaceAzimuthDeg,
    );
    worst.theta = Math.max(
      worst.theta,
      Math.abs(ours.trackerThetaDeg - entry.pvlib.trackerThetaDeg),
    );
    worst.tilt = Math.max(
      worst.tilt,
      Math.abs(ours.surfaceTiltDeg - entry.pvlib.surfaceTiltDeg),
    );
    worst.azimuth = Math.max(
      worst.azimuth,
      Math.min(deltaAzimuth, 360 - deltaAzimuth),
    );
    worst.aoi = Math.max(worst.aoi, Math.abs(ours.aoiDeg - entry.pvlib.aoiDeg));

    const key = `${entry.label}|${entry.solarZenithDeg}|${entry.solarAzimuthDeg}|${entry.collectorWidthM}`;
    const seen = thetaByBacktracking.get(key) ?? {};
    seen[entry.backtracking ? "on" : "off"] = ours.trackerThetaDeg;
    thetaByBacktracking.set(key, seen);
  }

  for (const [key, value] of Object.entries(worst)) {
    assert.ok(value < 1e-9, `${key}: ${value}`);
  }

  // Discriminação: se o backtracking não mudasse nada, a comparação acima
  // estaria validando o mesmo cálculo duas vezes.
  const changed = [...thetaByBacktracking.values()].filter(
    (pair) =>
      pair.on !== undefined &&
      pair.off !== undefined &&
      Math.abs(pair.on - pair.off) > 1e-6,
  );
  assert.ok(changed.length > 20, `backtracking mudou apenas ${changed.length} casos`);
});

test("infinite-sheds reproduz o pvlib nas duas faces", () => {
  let worstFront = 0;
  let worstRearRelative = 0;
  let shadedFractionDivergences = 0;
  let sunBehindCases = 0;
  const rearByGeometry = new Set();

  for (const entry of reference.infiniteSheds) {
    const ours = calculateInfiniteShedsIrradiance({
      surfaceTiltDeg: entry.surfaceTiltDeg,
      surfaceAzimuthDeg: entry.surfaceAzimuthDeg,
      solarZenithDeg: entry.solarZenithDeg,
      solarAzimuthDeg: entry.solarAzimuthDeg,
      ghiWm2: entry.ghiWm2,
      dhiWm2: entry.dhiWm2,
      dniWm2: entry.dniWm2,
      rows: entry.rows,
      albedo: entry.albedo,
    });

    worstFront = Math.max(
      worstFront,
      Math.abs(ours.front.globalWm2 - entry.pvlib.frontGlobalWm2),
    );
    worstRearRelative = Math.max(
      worstRearRelative,
      Math.abs(ours.rear.globalWm2 - entry.pvlib.rearGlobalWm2) /
        entry.pvlib.rearGlobalWm2,
    );
    rearByGeometry.add(entry.pvlib.rearGlobalWm2.toFixed(4));

    const sunBehind =
      surfaceCosine(
        entry.surfaceTiltDeg,
        entry.surfaceAzimuthDeg,
        entry.solarZenithDeg,
        entry.solarAzimuthDeg,
      ) <= 0;
    if (sunBehind) sunBehindCases += 1;
    const shadedDiffers =
      Math.abs(ours.front.shadedFraction - entry.pvlib.frontShadedFraction) >
      1e-6;
    if (shadedDiffers) {
      shadedFractionDivergences += 1;
      // Convenção divergente só é aceitável onde não há feixe direto na face
      // frontal. Em qualquer outro regime seria erro de geometria.
      assert.ok(
        sunBehind,
        `fração sombreada divergiu com o sol à frente: tilt ${entry.surfaceTiltDeg}, z ${entry.solarZenithDeg}`,
      );
    }
  }

  assert.ok(worstFront < 1e-9, `frontal: ${worstFront}`);
  // A face traseira integra numericamente o solo; a malha do PVBR e a do pvlib
  // não coincidem ponto a ponto, então a concordância é da ordem da quadratura.
  assert.ok(worstRearRelative < 1e-3, `traseira: ${worstRearRelative}`);

  // Com o sol atrás do plano, o PVBR relata a face como totalmente sombreada e
  // o pvlib relata zero. Como a frontal continua exata, a diferença não
  // propaga; fixá-la aqui impede que ela cresça para outro regime sem aviso.
  assert.equal(shadedFractionDivergences, sunBehindCases);
  assert.ok(sunBehindCases > 0);

  // Discriminação: a traseira precisa responder à geometria, senão a
  // comparação estaria validando um valor praticamente constante.
  assert.ok(rearByGeometry.size > 40);
});

test("IAM físico reproduz pvlib.iam.physical", () => {
  // Os parâmetros do vidro são os mesmos nos dois lados, então a comparação
  // isola a equação de Fresnel mais a absorção de Bouguer.
  let worst = 0;
  const values = new Set();
  for (const entry of reference.iamPhysical) {
    const ours = calculateIam(
      {
        kind: "physical",
        refractiveIndex: entry.refractiveIndex,
        extinctionCoefficientPerM: entry.extinctionCoefficientPerM,
        thicknessM: entry.thicknessM,
      },
      Math.cos((entry.angleDeg * Math.PI) / 180),
    );
    worst = Math.max(worst, Math.abs(ours - entry.pvlib.iam));
    values.add(entry.pvlib.iam.toFixed(6));
  }

  assert.ok(worst < 1e-9, `desvio máximo ${worst}`);
  // Discriminação: a referência precisa variar ao longo do ângulo.
  assert.ok(values.size >= reference.iamPhysical.length - 1);
});
