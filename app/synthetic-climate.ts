import {
  calculateSolarPosition,
  erbsDecomposition,
  type ClimateDataset,
  type WeatherRecord,
} from "./simulation.ts";

/**
 * Geração de uma série horária a partir de médias mensais.
 *
 * ATENÇÃO DE PRINCÍPIO: o resultado NÃO contém nenhuma hora medida. Ele
 * reproduz as médias mensais informadas e imita a estatística diária e horária
 * observada em séries reais, mas cada hora individual é fabricada. Serve para
 * pré-viabilidade quando só existem médias mensais — que é o caso das fontes
 * brasileiras de referência, LABREN/Atlas e CRESESB — e não substitui uma
 * série medida, nem sustenta afirmação bancável.
 *
 * A cadeia de modelos, toda em forma fechada publicada:
 *
 * 1. média mensal de irradiação diária → índice de claridade mensal Kt;
 * 2. Kt diário amostrado da distribuição acumulada de Bendt et al. (1981),
 *    cujo parâmetro γ é resolvido numericamente a partir do Kt mensal;
 * 3. persistência dia a dia por um processo autorregressivo de primeira ordem
 *    aplicado na escala normal, preservando a distribuição marginal;
 * 4. perfil horário por Collares-Pereira & Rabl (1979);
 * 5. decomposição em direta e difusa pela correlação de Erbs já usada no motor;
 * 6. temperatura por ciclo diário senoidal em torno da média mensal.
 */
export const SYNTHETIC_CLIMATE_MODEL_VERSION =
  "PVBR Synthetic Monthly 0.1 · Bendt/Collares-Pereira-Rabl/Erbs";

export const SYNTHETIC_CLIMATE_LIMITATIONS = [
  "Nenhuma hora desta série foi medida: as médias mensais são reproduzidas, o resto é gerado.",
  "A persistência dia a dia usa um processo autorregressivo de primeira ordem, não a biblioteca de matrizes de Markov de Aguiar et al.; sequências longas de dias encobertos são menos prováveis que na realidade.",
  "A distribuição de Bendt foi ajustada para climas temperados; em regiões tropicais úmidas ela subestima a frequência de dias muito encobertos.",
  "Vento e temperatura são reconstruídos de médias mensais, sem eventos, frentes ou rajadas.",
  "Uma série sintética não sustenta afirmação bancável nem análise de variabilidade interanual.",
] as const;

export type MonthlyClimateNormals = {
  /** Irradiação global horizontal média diária de cada mês, em kWh/m²/dia. */
  dailyGhiKwhM2: number[];
  /** Temperatura média do ar de cada mês, em °C. */
  meanTemperatureC: number[];
  /** Amplitude térmica diária de cada mês, em °C. */
  dailyTemperatureAmplitudeC?: number[];
  /** Velocidade média do vento de cada mês, em m/s. */
  meanWindSpeedMs?: number[];
};

export type SyntheticClimateProvenance = {
  modelVersion: typeof SYNTHETIC_CLIMATE_MODEL_VERSION;
  seed: number;
  /** Persistência lag-1 imposta ao Kt diário; premissa, não valor medido. */
  dailyPersistence: number;
  sourceLabel: string;
  normals: MonthlyClimateNormals;
  /** Kt mensal derivado das médias informadas. */
  monthlyClearnessIndex: number[];
};

export type SyntheticClimateResult = {
  dataset: ClimateDataset;
  provenance: SyntheticClimateProvenance;
};

export type SyntheticClimateError = {
  code:
    | "missing-monthly-series"
    | "irradiation-out-of-range"
    | "temperature-out-of-range"
    | "clearness-out-of-range";
  message: string;
};

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const SOLAR_CONSTANT_WM2 = 1367;
const KT_MIN = 0.05;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** PRNG determinístico: a mesma semente reproduz a série inteira. */
function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Inversa aproximada da normal padrão (Acklam), para o passo autorregressivo. */
function inverseStandardNormal(probability: number) {
  const p = clamp(probability, 1e-9, 1 - 1e-9);
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p > 1 - low) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return (
      -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

/** Distribuição normal acumulada, por função erro de Abramowitz-Stegun. */
function standardNormalCdf(value: number) {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

/** Declinação solar por Cooper (1969). */
function solarDeclinationRad(dayOfYear: number) {
  return toRadians(23.45) * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
}

function sunsetHourAngleRad(latitudeRad: number, declinationRad: number) {
  const cosOmega = clamp(
    -Math.tan(latitudeRad) * Math.tan(declinationRad),
    -1,
    1,
  );
  return Math.acos(cosOmega);
}

/** Irradiação extraterrestre diária no plano horizontal, em Wh/m²/dia. */
function extraterrestrialDailyWhM2(latitudeDeg: number, dayOfYear: number) {
  const latitudeRad = toRadians(latitudeDeg);
  const declinationRad = solarDeclinationRad(dayOfYear);
  const omegaS = sunsetHourAngleRad(latitudeRad, declinationRad);
  const eccentricity =
    1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365);
  return (
    ((24 / Math.PI) * SOLAR_CONSTANT_WM2 * eccentricity) *
    (Math.cos(latitudeRad) * Math.cos(declinationRad) * Math.sin(omegaS) +
      omegaS * Math.sin(latitudeRad) * Math.sin(declinationRad))
  );
}

/**
 * Limite superior do Kt diário segundo Hollands & Huget, usado por Bendt.
 */
function maximumDailyClearness(monthlyClearness: number) {
  return clamp(
    0.6313 +
      0.267 * monthlyClearness -
      11.9 * Math.pow(Math.max(0, monthlyClearness - 0.75), 8),
    KT_MIN + 0.05,
    0.85,
  );
}

/**
 * Média da distribuição de Bendt para um dado γ. Usada para resolver γ a
 * partir do Kt mensal por bisseção.
 */
function bendtMean(gamma: number, ktMax: number) {
  // Em γ → 0 a distribuição vira uniforme em [KT_MIN, ktMax].
  if (Math.abs(gamma) < 1e-6) return (KT_MIN + ktMax) / 2;
  const expMin = Math.exp(gamma * KT_MIN);
  const expMax = Math.exp(gamma * ktMax);
  // ∫Kt·f(Kt)dKt com f = -γe^(γKt)/(e^(γa)-e^(γb)) resulta em
  // (a·e^(γa) - b·e^(γb))/(e^(γa)-e^(γb)) - 1/γ. O termo 1/γ é subtraído.
  return (KT_MIN * expMin - ktMax * expMax) / (expMin - expMax) - 1 / gamma;
}

function solveBendtGamma(monthlyClearness: number, ktMax: number) {
  let low = -200;
  let high = 200;
  for (let iteration = 0; iteration < 200; iteration += 1) {
    const middle = (low + high) / 2;
    if (bendtMean(middle, ktMax) < monthlyClearness) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (low + high) / 2;
}

/** Inversa da acumulada de Bendt: converte um uniforme em Kt diário. */
function bendtQuantile(probability: number, gamma: number, ktMax: number) {
  if (Math.abs(gamma) < 1e-6) {
    return KT_MIN + probability * (ktMax - KT_MIN);
  }
  const expMin = Math.exp(gamma * KT_MIN);
  const expMax = Math.exp(gamma * ktMax);
  const value = expMin - probability * (expMin - expMax);
  if (value <= 0) return ktMax;
  return clamp(Math.log(value) / gamma, KT_MIN, ktMax);
}

/**
 * Razão entre irradiação horária e diária, por Collares-Pereira & Rabl (1979).
 *
 * Recebe `cos ω` em vez de `ω` porque a fórmula só depende do cosseno — ela é
 * simétrica em torno do meio-dia solar. Isso permite derivar o ângulo horário
 * da própria posição solar calculada pelo motor, em vez do relógio: as duas
 * convenções divergem pela equação do tempo e pelo desvio de longitude em
 * relação ao meridiano do fuso, e usar o relógio deslocaria o perfil,
 * concentrando irradiância em horas de sol baixo.
 */
function hourlyToDailyRatio(cosOmega: number, omegaS: number) {
  const omegaSDeg = (omegaS * 180) / Math.PI;
  const a = 0.409 + 0.5016 * Math.sin(toRadians(omegaSDeg - 60));
  const b = 0.6609 - 0.4767 * Math.sin(toRadians(omegaSDeg - 60));
  const denominator = Math.sin(omegaS) - omegaS * Math.cos(omegaS);
  if (denominator <= 1e-9) return 0;
  return Math.max(
    0,
    ((Math.PI / 24) * (a + b * cosOmega) * (cosOmega - Math.cos(omegaS))) /
      denominator,
  );
}

/** Ângulo horário coerente com o zênite devolvido pelo motor. */
function cosHourAngleFromZenith(
  cosZenith: number,
  latitudeRad: number,
  declinationRad: number,
) {
  const denominator = Math.cos(latitudeRad) * Math.cos(declinationRad);
  if (Math.abs(denominator) < 1e-9) return -1;
  return clamp(
    (cosZenith - Math.sin(latitudeRad) * Math.sin(declinationRad)) /
      denominator,
    -1,
    1,
  );
}

function monthOfDayOfYear(dayOfYear: number) {
  let remaining = dayOfYear;
  for (let month = 0; month < 12; month += 1) {
    if (remaining <= DAYS_IN_MONTH[month]) {
      return { month: month + 1, dayOfMonth: remaining };
    }
    remaining -= DAYS_IN_MONTH[month];
  }
  return { month: 12, dayOfMonth: 31 };
}

export function validateMonthlyNormals(
  normals: MonthlyClimateNormals,
): SyntheticClimateError[] {
  const errors: SyntheticClimateError[] = [];
  const series: [string, number[] | undefined][] = [
    ["irradiação diária", normals.dailyGhiKwhM2],
    ["temperatura média", normals.meanTemperatureC],
  ];
  for (const [label, values] of series) {
    if (!Array.isArray(values) || values.length !== 12) {
      errors.push({
        code: "missing-monthly-series",
        message: `A série mensal de ${label} precisa ter exatamente 12 valores.`,
      });
    }
  }
  if (errors.length > 0) return errors;
  for (const [index, value] of normals.dailyGhiKwhM2.entries()) {
    if (!Number.isFinite(value) || value <= 0 || value > 12) {
      errors.push({
        code: "irradiation-out-of-range",
        message: `A irradiação diária do mês ${index + 1} (${value}) está fora da faixa física de 0 a 12 kWh/m²/dia.`,
      });
    }
  }
  for (const [index, value] of normals.meanTemperatureC.entries()) {
    if (!Number.isFinite(value) || value < -40 || value > 55) {
      errors.push({
        code: "temperature-out-of-range",
        message: `A temperatura média do mês ${index + 1} (${value}) está fora da faixa de -40 a 55 °C.`,
      });
    }
  }
  return errors;
}

export function synthesizeHourlyClimate(options: {
  label: string;
  latitude: number;
  longitude: number;
  timeZone: number;
  normals: MonthlyClimateNormals;
  seed?: number;
  /** Correlação lag-1 imposta ao Kt diário. Premissa, não medida. */
  dailyPersistence?: number;
}): { result: SyntheticClimateResult | null; errors: SyntheticClimateError[] } {
  const errors = validateMonthlyNormals(options.normals);
  if (errors.length > 0) return { result: null, errors };

  const seed = options.seed ?? 20240101;
  const persistence = clamp(options.dailyPersistence ?? 0.3, 0, 0.95);
  const random = mulberry32(seed);
  const latitudeRad = toRadians(options.latitude);

  // Kt mensal a partir da média diária informada e da extraterrestre do mês.
  const monthlyClearnessIndex: number[] = [];
  const monthlyGamma: number[] = [];
  const monthlyKtMax: number[] = [];
  let dayCursor = 0;
  for (let month = 0; month < 12; month += 1) {
    let extraterrestrialSum = 0;
    for (let day = 1; day <= DAYS_IN_MONTH[month]; day += 1) {
      extraterrestrialSum += extraterrestrialDailyWhM2(
        options.latitude,
        dayCursor + day,
      );
    }
    const meanExtraterrestrialWhM2 = extraterrestrialSum / DAYS_IN_MONTH[month];
    const clearness =
      (options.normals.dailyGhiKwhM2[month] * 1000) / meanExtraterrestrialWhM2;
    if (!Number.isFinite(clearness) || clearness <= 0.02 || clearness >= 0.85) {
      return {
        result: null,
        errors: [
          {
            code: "clearness-out-of-range",
            message: `O mês ${month + 1} implica índice de claridade ${clearness.toFixed(3)}, fora da faixa física de 0,02 a 0,85 para esta latitude. Verifique a irradiação informada.`,
          },
        ],
      };
    }
    monthlyClearnessIndex.push(clearness);
    const ktMax = maximumDailyClearness(clearness);
    monthlyKtMax.push(ktMax);
    monthlyGamma.push(solveBendtGamma(clearness, ktMax));
    dayCursor += DAYS_IN_MONTH[month];
  }

  // Kt diário: normal autorregressiva mapeada pela inversa de Bendt. O passo
  // AR(1) cria persistência sem deformar a distribuição marginal.
  const dailyClearness: number[] = [];
  let previousNormal = inverseStandardNormal(random());
  for (let dayOfYear = 1; dayOfYear <= 365; dayOfYear += 1) {
    const { month } = monthOfDayOfYear(dayOfYear);
    const innovation = inverseStandardNormal(random());
    const currentNormal =
      persistence * previousNormal +
      Math.sqrt(1 - persistence * persistence) * innovation;
    previousNormal = currentNormal;
    dailyClearness.push(
      bendtQuantile(
        standardNormalCdf(currentNormal),
        monthlyGamma[month - 1],
        monthlyKtMax[month - 1],
      ),
    );
  }

  // Reescala por mês até a média mensal REALIZADA bater com a informada.
  // Escalar a média do Kt não basta: a irradiação diária é Kt × H0, e H0 varia
  // dentro do mês, além de o teto físico de Kt cortar parte do ajuste. A
  // iteração resolve os dois efeitos de uma vez e é determinística.
  const extraterrestrialByDay = Array.from({ length: 365 }, (_, index) =>
    extraterrestrialDailyWhM2(options.latitude, index + 1),
  );
  const daysOfMonth: number[][] = Array.from({ length: 12 }, () => []);
  for (let dayOfYear = 1; dayOfYear <= 365; dayOfYear += 1) {
    daysOfMonth[monthOfDayOfYear(dayOfYear).month - 1].push(dayOfYear);
  }
  const monthlyScale = new Array(12).fill(1);
  for (let month = 0; month < 12; month += 1) {
    const targetWhM2 = options.normals.dailyGhiKwhM2[month] * 1000;
    const days = daysOfMonth[month];
    for (let iteration = 0; iteration < 12; iteration += 1) {
      let realized = 0;
      for (const dayOfYear of days) {
        const clearness = clamp(
          dailyClearness[dayOfYear - 1] * monthlyScale[month],
          KT_MIN,
          monthlyKtMax[month],
        );
        realized += clearness * extraterrestrialByDay[dayOfYear - 1];
      }
      realized /= days.length;
      if (realized <= 0) break;
      const correction = targetWhM2 / realized;
      if (Math.abs(correction - 1) < 1e-6) break;
      monthlyScale[month] *= correction;
    }
  }

  const records: WeatherRecord[] = [];
  let annualGhiWhM2 = 0;
  let temperatureSum = 0;
  for (let dayOfYear = 1; dayOfYear <= 365; dayOfYear += 1) {
    const { month, dayOfMonth } = monthOfDayOfYear(dayOfYear);
    const declinationRad = solarDeclinationRad(dayOfYear);
    const omegaS = sunsetHourAngleRad(latitudeRad, declinationRad);
    const clearness = clamp(
      dailyClearness[dayOfYear - 1] * monthlyScale[month - 1],
      KT_MIN,
      monthlyKtMax[month - 1],
    );
    const dailyGhiWhM2 =
      clearness * extraterrestrialDailyWhM2(options.latitude, dayOfYear);

    const amplitude =
      options.normals.dailyTemperatureAmplitudeC?.[month - 1] ?? 10;
    const windSpeed = options.normals.meanWindSpeedMs?.[month - 1] ?? 2;

    // As razões brutas são normalizadas para somar exatamente um, de modo que
    // a irradiação diária seja entregue inteira apesar da discretização horária.
    const solarByHour = Array.from({ length: 24 }, (_, hour) =>
      calculateSolarPosition(
        dayOfYear,
        hour + 0.5,
        options.latitude,
        options.longitude,
        options.timeZone,
      ),
    );
    const rawRatios = solarByHour.map((solar) =>
      solar.cosZenith > 0
        ? hourlyToDailyRatio(
            cosHourAngleFromZenith(
              solar.cosZenith,
              latitudeRad,
              declinationRad,
            ),
            omegaS,
          )
        : 0,
    );
    const ratioSum = rawRatios.reduce((total, value) => total + value, 0);
    const ratios =
      ratioSum > 1e-9 ? rawRatios.map((value) => value / ratioSum) : rawRatios;

    for (let hour = 0; hour < 24; hour += 1) {
      const solar = solarByHour[hour];
      const ghiWm2 = Math.max(0, dailyGhiWhM2 * ratios[hour]);
      const { dniWm2, dhiWm2 } = erbsDecomposition(
        ghiWm2,
        dayOfYear,
        solar.zenithDeg,
        solar.cosZenith,
      );
      // Mínima próxima ao nascer do sol, máxima cerca de duas horas após o
      // meio-dia solar: forma usual do ciclo diário.
      const tempPhase = ((hour + 0.5 - 9) / 24) * 2 * Math.PI;
      const tempAirC =
        options.normals.meanTemperatureC[month - 1] +
        (amplitude / 2) * Math.sin(tempPhase);
      records.push({
        month,
        dayOfMonth,
        dayOfYear,
        hour,
        ghiWm2,
        dniWm2,
        dhiWm2,
        tempAirC,
        windSpeedMs: windSpeed,
      });
      annualGhiWhM2 += ghiWm2;
      temperatureSum += tempAirC;
    }
  }

  const provenance: SyntheticClimateProvenance = {
    modelVersion: SYNTHETIC_CLIMATE_MODEL_VERSION,
    seed,
    dailyPersistence: persistence,
    sourceLabel: options.label,
    normals: options.normals,
    monthlyClearnessIndex,
  };

  const dataset: ClimateDataset = {
    source: "synthetic-monthly",
    label: `Série sintética · ${options.label}`,
    checksum: `synthetic-${seed.toString(16)}-${Math.round(annualGhiWhM2)}`,
    latitude: options.latitude,
    longitude: options.longitude,
    timeZone: options.timeZone,
    records,
    annualGhiKwhM2: annualGhiWhM2 / 1000,
    meanTemperatureC: temperatureSum / records.length,
    timeStandard: "civil",
    warnings: [
      "Série SINTÉTICA gerada a partir de médias mensais: nenhuma hora foi medida.",
      `Modelo ${SYNTHETIC_CLIMATE_MODEL_VERSION}, semente ${seed}, persistência diária ${persistence}.`,
      ...SYNTHETIC_CLIMATE_LIMITATIONS,
    ],
  };

  return { result: { dataset, provenance }, errors: [] };
}

/**
 * Distribui uma irradiação diária nas 24 horas do dia, pela forma de
 * Collares-Pereira & Rabl, já decomposta em direta e difusa por Erbs.
 *
 * Extraída para que o pré-dimensionamento use exatamente a mesma distribuição
 * da síntese horária: dois modelos diferentes para a mesma coisa acabariam
 * divergindo sem que ninguém percebesse.
 */
export function distributeDailyIrradiation(
  site: { latitude: number; longitude: number; timeZone: number },
  dayOfYear: number,
  dailyGhiWhM2: number,
) {
  const latitudeRad = toRadians(site.latitude);
  const declinationRad = solarDeclinationRad(dayOfYear);
  const omegaS = sunsetHourAngleRad(latitudeRad, declinationRad);
  const solarByHour = Array.from({ length: 24 }, (_, hour) =>
    calculateSolarPosition(
      dayOfYear,
      hour + 0.5,
      site.latitude,
      site.longitude,
      site.timeZone,
    ),
  );
  const rawRatios = solarByHour.map((solar) =>
    solar.cosZenith > 0
      ? hourlyToDailyRatio(
          cosHourAngleFromZenith(solar.cosZenith, latitudeRad, declinationRad),
          omegaS,
        )
      : 0,
  );
  const ratioSum = rawRatios.reduce((total, value) => total + value, 0);
  const ratios =
    ratioSum > 1e-9 ? rawRatios.map((value) => value / ratioSum) : rawRatios;

  return solarByHour.map((solar, hour) => {
    const ghiWm2 = Math.max(0, dailyGhiWhM2 * ratios[hour]);
    const { dniWm2, dhiWm2 } = erbsDecomposition(
      ghiWm2,
      dayOfYear,
      solar.zenithDeg,
      solar.cosZenith,
    );
    return { hour, solar, ghiWm2, dniWm2, dhiWm2 };
  });
}
