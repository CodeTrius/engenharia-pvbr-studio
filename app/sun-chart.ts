import {
  interpolateHorizonElevation,
  type HorizonPoint,
} from "./horizon.ts";
import {
  calculateNearShadingDirectionalVisibility,
  type NearShadingSceneConfiguration,
} from "./shading.ts";
import { calculateSolarPosition } from "./simulation.ts";

/**
 * Dados para a carta solar e o teste pontual de sombreamento.
 *
 * Este módulo só produz números: trajetórias, laços horários, o perfil do
 * horizonte por azimute e a silhueta dos obstáculos sobre a abóbada. O desenho
 * — polar ou cartesiano — é responsabilidade da interface.
 *
 * A silhueta reaproveita a mesma função de visibilidade direcional que o motor
 * usa no cálculo horário. Uma carta desenhada por um segundo modelo de sombra
 * poderia discordar do resultado da simulação, que é justamente o que uma
 * ferramenta de conferência não pode fazer.
 */
export const SUN_CHART_VERSION = "PVBR Sun Chart 0.1";

/** Dia 21 de cada mês: cobre solstícios e equinócios com boa aproximação. */
export const REPRESENTATIVE_DAYS_OF_YEAR = [
  21, 52, 80, 111, 141, 172, 202, 233, 264, 294, 325, 355,
] as const;

export type SunChartPoint = {
  dayOfYear: number;
  /** Hora local decimal do relógio. */
  hour: number;
  azimuthDeg: number;
  elevationDeg: number;
};

export type SunPathCurve = {
  dayOfYear: number;
  month: number;
  points: SunChartPoint[];
};

export type HourLocus = {
  hour: number;
  points: SunChartPoint[];
};

export type HorizonSample = {
  azimuthDeg: number;
  elevationDeg: number;
};

export type SkyObstructionSample = {
  azimuthDeg: number;
  elevationDeg: number;
  /** Fração iluminada nessa direção, de 0 a 1. */
  visibleFraction: number;
};

export type SunChartData = {
  version: typeof SUN_CHART_VERSION;
  latitude: number;
  longitude: number;
  timeZone: number;
  paths: SunPathCurve[];
  hourLoci: HourLocus[];
  horizon: HorizonSample[];
  /** Vazio quando não há cena de sombreamento próximo. */
  obstruction: SkyObstructionSample[];
};

export type ShadingProbe = {
  dayOfYear: number;
  hour: number;
  azimuthDeg: number;
  elevationDeg: number;
  /** Sol abaixo do horizonte geométrico. */
  belowHorizon: boolean;
  /** Bloqueado pelo perfil de horizonte distante. */
  blockedByHorizon: boolean;
  horizonElevationDeg: number;
  /** Fração iluminada considerando a cena próxima. */
  nearShadingVisibleFraction: number;
  /** Resumo: iluminado, sombra distante, sombra próxima ou noite. */
  verdict: "daylight" | "horizon-shaded" | "near-shaded" | "night";
};

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function monthOfDayOfYear(dayOfYear: number) {
  let remaining = dayOfYear;
  for (let month = 0; month < 12; month += 1) {
    if (remaining <= DAYS_IN_MONTH[month]) return month + 1;
    remaining -= DAYS_IN_MONTH[month];
  }
  return 12;
}

export type SunChartSite = {
  latitude: number;
  longitude: number;
  timeZone: number;
};

export type SunChartOptions = {
  horizonProfile?: HorizonPoint[];
  scene?: NearShadingSceneConfiguration;
  /** Passo de tempo das trajetórias, em minutos. Padrão 10. */
  timeStepMinutes?: number;
  /** Passo do azimute na amostragem do céu, em graus. Padrão 5. */
  azimuthStepDeg?: number;
  /** Passo da elevação na amostragem do céu, em graus. Padrão 2. */
  elevationStepDeg?: number;
};

export function buildSunChart(
  site: SunChartSite,
  options: SunChartOptions = {},
): SunChartData {
  const timeStepMinutes = Math.max(1, options.timeStepMinutes ?? 10);
  const azimuthStepDeg = Math.max(1, options.azimuthStepDeg ?? 5);
  const elevationStepDeg = Math.max(0.5, options.elevationStepDeg ?? 2);

  const positionAt = (dayOfYear: number, hour: number) => {
    const solar = calculateSolarPosition(
      dayOfYear,
      hour,
      site.latitude,
      site.longitude,
      site.timeZone,
    );
    return {
      dayOfYear,
      hour,
      azimuthDeg: solar.azimuthDeg,
      elevationDeg: solar.elevationDeg,
    };
  };

  // Trajetórias: só o trecho acima do horizonte geométrico entra na carta.
  const paths: SunPathCurve[] = REPRESENTATIVE_DAYS_OF_YEAR.map((dayOfYear) => {
    const points: SunChartPoint[] = [];
    for (let minute = 0; minute < 24 * 60; minute += timeStepMinutes) {
      const point = positionAt(dayOfYear, minute / 60);
      if (point.elevationDeg > 0) points.push(point);
    }
    return { dayOfYear, month: monthOfDayOfYear(dayOfYear), points };
  });

  // Laços horários: a mesma hora do relógio ao longo do ano. É o que permite
  // ler, na carta, a que horas uma sombra chega em cada época.
  const hourLoci: HourLocus[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    const points: SunChartPoint[] = [];
    for (let dayOfYear = 1; dayOfYear <= 365; dayOfYear += 5) {
      const point = positionAt(dayOfYear, hour);
      if (point.elevationDeg > 0) points.push(point);
    }
    if (points.length > 0) hourLoci.push({ hour, points });
  }

  const horizon: HorizonSample[] = [];
  if (options.horizonProfile && options.horizonProfile.length > 0) {
    for (let azimuthDeg = 0; azimuthDeg < 360; azimuthDeg += azimuthStepDeg) {
      horizon.push({
        azimuthDeg,
        elevationDeg: interpolateHorizonElevation(
          options.horizonProfile,
          azimuthDeg,
        ),
      });
    }
  }

  // Silhueta dos obstáculos: amostragem da abóbada pela mesma visibilidade
  // direcional usada no cálculo horário. Só direções parcialmente obstruídas
  // entram, para não devolver uma grade cheia de pontos sem informação.
  const obstruction: SkyObstructionSample[] = [];
  if (options.scene) {
    for (let azimuthDeg = 0; azimuthDeg < 360; azimuthDeg += azimuthStepDeg) {
      for (
        let elevationDeg = elevationStepDeg;
        elevationDeg <= 90;
        elevationDeg += elevationStepDeg
      ) {
        const visibleFraction = calculateNearShadingDirectionalVisibility(
          options.scene,
          elevationDeg,
          azimuthDeg,
        );
        if (visibleFraction < 0.999) {
          obstruction.push({ azimuthDeg, elevationDeg, visibleFraction });
        }
      }
    }
  }

  return {
    version: SUN_CHART_VERSION,
    latitude: site.latitude,
    longitude: site.longitude,
    timeZone: site.timeZone,
    paths,
    hourLoci,
    horizon,
    obstruction,
  };
}

/**
 * Teste pontual: o que acontece com o sol num instante escolhido.
 *
 * A ordem das respostas segue o que é decisivo: noite antes de horizonte, e
 * horizonte antes de sombra próxima. Um ponto abaixo do horizonte distante já
 * não recebe feixe, então a cena próxima não muda o veredito.
 */
export function probeShading(options: {
  latitude: number;
  longitude: number;
  timeZone: number;
  dayOfYear: number;
  hour: number;
  horizonProfile?: HorizonPoint[];
  scene?: NearShadingSceneConfiguration;
}): ShadingProbe {
  const solar = calculateSolarPosition(
    options.dayOfYear,
    options.hour,
    options.latitude,
    options.longitude,
    options.timeZone,
  );
  const horizonElevationDeg = options.horizonProfile?.length
    ? interpolateHorizonElevation(options.horizonProfile, solar.azimuthDeg)
    : 0;
  const belowHorizon = solar.elevationDeg <= 0;
  const blockedByHorizon =
    !belowHorizon && solar.elevationDeg <= horizonElevationDeg;
  const nearShadingVisibleFraction =
    !belowHorizon && !blockedByHorizon && options.scene
      ? calculateNearShadingDirectionalVisibility(
          options.scene,
          solar.elevationDeg,
          solar.azimuthDeg,
        )
      : belowHorizon || blockedByHorizon
        ? 0
        : 1;

  const verdict: ShadingProbe["verdict"] = belowHorizon
    ? "night"
    : blockedByHorizon
      ? "horizon-shaded"
      : nearShadingVisibleFraction < 0.999
        ? "near-shaded"
        : "daylight";

  return {
    dayOfYear: options.dayOfYear,
    hour: options.hour,
    azimuthDeg: solar.azimuthDeg,
    elevationDeg: solar.elevationDeg,
    belowHorizon,
    blockedByHorizon,
    horizonElevationDeg,
    nearShadingVisibleFraction,
    verdict,
  };
}
