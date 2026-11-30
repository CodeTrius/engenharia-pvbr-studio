export const TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION = 1 as const;

/**
 * Increment when an equation, coefficient set, numerical guard, or output
 * convention changes. Persisted simulations can use this value for audit.
 * The compact form exists so interface badges never restate the number and
 * drift away from the engine.
 */
export const TRANSPOSITION_MODEL_NUMBER = "0.2" as const;

export const TRANSPOSITION_MODEL_VERSION =
  `PVBR Transposition ${TRANSPOSITION_MODEL_NUMBER} · Isotropic/Hay-Davies/Perez-Ineichen 1990` as const;

/**
 * PVsyst suppresses the beam and circumsolar terms for solar heights below 2°.
 * Keeping the threshold public makes the convention explicit and lets the
 * hourly engine apply the same guard when it integrates six solar substeps.
 */
export const MIN_DIRECTIONAL_SOLAR_ELEVATION_DEG = 2 as const;

export type TranspositionModel =
  | "isotropic"
  | "hay-davies"
  | "perez-ineichen";

export type TranspositionConfiguration = {
  schemaVersion: typeof TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION;
  model: TranspositionModel;
};

export type TranspositionValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

export type TranspositionModelMetadata = {
  id: TranspositionModel;
  label: string;
  description: string;
  includesCircumsolar: boolean;
  includesHorizonBrightening: boolean;
  references: readonly string[];
  limitations: readonly string[];
};

export const TRANSPOSITION_MODEL_METADATA: Readonly<
  Record<TranspositionModel, TranspositionModelMetadata>
> = {
  isotropic: {
    id: "isotropic",
    label: "Difusa isotrópica",
    description:
      "Distribui a DHI uniformemente na abóbada celeste e usa fatores de vista para céu e solo.",
    includesCircumsolar: false,
    includesHorizonBrightening: false,
    references: [
      "https://pvpmc.sandia.gov/modeling-guide/1-weather-design-inputs/plane-of-array-poa-irradiance/",
      "https://www.nrel.gov/docs/fy16osti/66489.pdf",
    ],
    limitations: [
      "Não representa o brilho circumsolar nem a faixa de horizonte.",
      "Pode subestimar a irradiância no plano sob céu claro ou parcialmente nublado.",
    ],
  },
  "hay-davies": {
    id: "hay-davies",
    label: "Hay-Davies",
    description:
      "Separa a DHI em parcelas isotrópica e circumsolar usando DNI/irradiância extraterrestre.",
    includesCircumsolar: true,
    includesHorizonBrightening: false,
    references: [
      "https://pvpmc.sandia.gov/modeling-guide/1-weather-design-inputs/plane-of-array-poa-irradiance/calculating-poa-irradiance/poa-sky-diffuse/hay-and-davies-sky-diffuse-model/",
      "https://archive.org/details/proceedingsfirst00cana/mode/2up",
    ],
    limitations: [
      "Não representa brilho ou escurecimento da faixa de horizonte.",
      "A parcela circumsolar é sensível à consistência entre DNI, DHI e posição solar, sobretudo perto do horizonte.",
    ],
  },
  "perez-ineichen": {
    id: "perez-ineichen",
    label: "Perez-Ineichen",
    description:
      "Usa brilho e claridade do céu para estimar parcelas isotrópica, circumsolar e de horizonte.",
    includesCircumsolar: true,
    includesHorizonBrightening: true,
    references: [
      "https://doi.org/10.1016/S0038-092X(87)80031-2",
      "https://doi.org/10.1016/0038-092X(90)90055-H",
      "https://www.pvsyst.com/help-pvsyst7/models_meteo_transposition.htm",
      "https://www.pvsyst.com/help/physical-models-used/irradiation-models/perez-transposition-model.html",
    ],
    limitations: [
      "O motor usa os coeficientes públicos Perez 1990, ajustados a dados horários, em seis subpassos geométricos de 10 minutos. O PVsyst 8.1+ usa outro conjunto recalibrado para passos sub-horários; os resultados não são numericamente equivalentes e podem apresentar viés temporal.",
      "Usa o conjunto discreto de coeficientes all-sites composite 1990; há descontinuidades nos limites das oito classes de claridade.",
      "Requer DHI e DNI horários coerentes e medidos ou decompostos com boa qualidade.",
      "A parametrização empírica não descreve uma distribuição radiométrica completa do céu.",
    ],
  },
};

export const TRANSPOSITION_MODEL_LIMITATIONS = [
  "Os três modelos assumem horizonte geométrico livre; sombras distantes e próximas devem ser aplicadas em uma etapa posterior.",
  "A reflexão do solo é isotrópica, com albedo uniforme e sem múltiplas reflexões.",
  "As fórmulas recebem irradiâncias instantâneas ou médias coerentes com a posição solar do mesmo intervalo.",
  "Para altura solar inferior a 2°, as parcelas de feixe e circumsolar são zeradas; difusa não direcional e albedo permanecem finitos.",
  "O modelo Perez-Ineichen é avaliado somente com o sol acima do horizonte; entradas crepusculares usam a parcela isotrópica como fallback determinístico.",
] as const;

export type TranspositionInput = {
  configuration?: Partial<TranspositionConfiguration> | TranspositionModel | null;
  /** Global horizontal irradiance. */
  ghiWm2: number;
  /** Diffuse horizontal irradiance. */
  dhiWm2: number;
  /** Direct normal irradiance. */
  dniWm2: number;
  /** Apparent solar zenith, 0° at zenith. */
  solarZenithDeg: number;
  /** Compass convention: north=0°, east=90°, south=180°. */
  solarAzimuthDeg: number;
  /** Collector tilt from horizontal. */
  surfaceTiltDeg: number;
  /** Compass convention: north=0°, east=90°, south=180°. */
  surfaceAzimuthDeg: number;
  groundAlbedo: number;
  dayOfYear: number;
};

/**
 * Perez's horizon term is a signed empirical correction. A negative value is
 * horizon darkening rather than negative physical radiance. The sum of the
 * three sky terms is clamped at zero, following the reference implementation.
 */
export type TranspositionComponents = {
  beamWm2: number;
  isotropicSkyDiffuseWm2: number;
  circumsolarDiffuseWm2: number;
  horizonBrighteningDiffuseWm2: number;
  groundReflectedWm2: number;
};

export type TranspositionDiagnostics = {
  cosAoi: number;
  aoiDeg: number;
  skyViewFactor: number;
  groundViewFactor: number;
  extraterrestrialDniWm2: number;
  relativeAirMass: number | null;
  anisotropyIndex: number | null;
  projectionRatio: number | null;
  perezClearness: number | null;
  perezBrightness: number | null;
  perezClearnessBin: number | null;
  perezF1: number | null;
  perezF2: number | null;
  usedNightIsotropicFallback: boolean;
  directionalCutoffApplied: boolean;
};

export type TranspositionResult = {
  schemaVersion: typeof TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION;
  model: TranspositionModel;
  modelVersion: typeof TRANSPOSITION_MODEL_VERSION;
  metadata: TranspositionModelMetadata;
  components: TranspositionComponents;
  /** Sum of isotropic, circumsolar, and horizon terms, never negative. */
  poaSkyDiffuseWm2: number;
  /** Sky diffuse plus ground-reflected irradiance. */
  poaDiffuseWm2: number;
  /** Beam plus all diffuse components. */
  poaGlobalWm2: number;
  transpositionFactor: number | null;
  diagnostics: TranspositionDiagnostics;
  validations: TranspositionValidation[];
};

type PerezCoefficients = readonly [
  f11: number,
  f12: number,
  f13: number,
  f21: number,
  f22: number,
  f23: number,
];

/** Perez et al. all-sites composite coefficient set published in 1990. */
const PEREZ_ALL_SITES_COMPOSITE_1990: readonly PerezCoefficients[] = [
  [-0.008, 0.588, -0.062, -0.06, 0.072, -0.022],
  [0.13, 0.683, -0.151, -0.019, 0.066, -0.029],
  [0.33, 0.487, -0.221, 0.055, -0.064, -0.026],
  [0.568, 0.187, -0.295, 0.109, -0.152, -0.014],
  [0.873, -0.392, -0.362, 0.226, -0.462, 0.001],
  [1.132, -1.237, -0.412, 0.288, -0.823, 0.056],
  [1.06, -1.6, -0.359, 0.264, -1.127, 0.131],
  [0.678, -0.327, -0.25, 0.156, -1.377, 0.251],
] as const;

const PEREZ_CLEARNESS_UPPER_BOUNDS = [1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2] as const;
const SOLAR_CONSTANT_WM2 = 1366.1;
const PEREZ_KAPPA = 1.041;
const MIN_HAY_COS_ZENITH = 0.01745;

const MODEL_ALIASES: Readonly<Record<string, TranspositionModel>> = {
  isotropic: "isotropic",
  isotropica: "isotropic",
  "difusa-isotropica": "isotropic",
  hay: "hay-davies",
  "hay-davies": "hay-davies",
  haydavies: "hay-davies",
  perez: "perez-ineichen",
  "perez-ineichen": "perez-ineichen",
  perezineichen: "perez-ineichen",
};

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function toDegrees(value: number) {
  return (value * 180) / Math.PI;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalModel(value: unknown): TranspositionModel | null {
  if (typeof value !== "string") return null;
  return MODEL_ALIASES[value.trim().toLowerCase()] ?? null;
}

export function normalizeTranspositionConfiguration(
  input?: Partial<TranspositionConfiguration> | TranspositionModel | null,
): TranspositionConfiguration {
  const requestedModel = typeof input === "string" ? input : input?.model;
  return {
    schemaVersion: TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION,
    // Isotropic preserves the behavior of projects created before this module.
    model: canonicalModel(requestedModel) ?? "isotropic",
  };
}

export function validateTranspositionConfiguration(
  input: unknown,
): TranspositionValidation[] {
  if (typeof input === "string") {
    return canonicalModel(input)
      ? []
      : [
          {
            id: "transposition-model",
            severity: "error",
            message: `Modelo de transposição não suportado: ${input}.`,
          },
        ];
  }
  if (input == null) return [];
  if (!isRecord(input)) {
    return [
      {
        id: "transposition-configuration",
        severity: "error",
        message: "A configuração de transposição deve ser um objeto válido.",
      },
    ];
  }

  const validations: TranspositionValidation[] = [];
  if (input.model !== undefined && canonicalModel(input.model) === null) {
    validations.push({
      id: "transposition-model",
      severity: "error",
      message: `Modelo de transposição não suportado: ${String(input.model)}.`,
    });
  }
  if (
    input.schemaVersion !== undefined &&
    input.schemaVersion !== TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION
  ) {
    validations.push({
      id: "transposition-schema",
      severity: "warning",
      message: `A configuração será migrada para o schema ${TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION}.`,
    });
  }
  return validations;
}

function finiteValidation(
  validations: TranspositionValidation[],
  id: string,
  label: string,
  value: number,
) {
  if (!Number.isFinite(value)) {
    validations.push({
      id,
      severity: "error",
      message: `${label} deve ser um número finito.`,
    });
    return false;
  }
  return true;
}

export function validateTranspositionInput(
  input: TranspositionInput,
): TranspositionValidation[] {
  const validations = validateTranspositionConfiguration(input.configuration);
  const irradiances = [
    ["ghi", "GHI", input.ghiWm2],
    ["dhi", "DHI", input.dhiWm2],
    ["dni", "DNI", input.dniWm2],
  ] as const;
  for (const [id, label, value] of irradiances) {
    if (
      finiteValidation(validations, id, label, value) &&
      value < 0
    ) {
      validations.push({
        id,
        severity: "error",
        message: `${label} não pode ser negativo.`,
      });
    }
  }

  const angularRanges = [
    ["solar-zenith", "Zênite solar", input.solarZenithDeg, 0, 180, true],
    ["solar-azimuth", "Azimute solar", input.solarAzimuthDeg, 0, 360, false],
    ["surface-tilt", "Inclinação do plano", input.surfaceTiltDeg, 0, 180, true],
    ["surface-azimuth", "Azimute do plano", input.surfaceAzimuthDeg, 0, 360, false],
  ] as const;
  for (const [id, label, value, minimum, maximum, inclusiveMaximum] of angularRanges) {
    if (
      finiteValidation(validations, id, label, value) &&
      (value < minimum ||
        (inclusiveMaximum ? value > maximum : value >= maximum))
    ) {
      validations.push({
        id,
        severity: "error",
        message: `${label} deve estar no intervalo [${minimum}, ${maximum}${inclusiveMaximum ? "]" : ")"}.`,
      });
    }
  }

  if (
    finiteValidation(
      validations,
      "ground-albedo",
      "Albedo do solo",
      input.groundAlbedo,
    ) &&
    (input.groundAlbedo < 0 || input.groundAlbedo > 1)
  ) {
    validations.push({
      id: "ground-albedo",
      severity: "error",
      message: "O albedo do solo deve estar entre 0 e 1.",
    });
  }
  if (
    finiteValidation(
      validations,
      "day-of-year",
      "Dia do ano",
      input.dayOfYear,
    ) &&
    (!Number.isInteger(input.dayOfYear) || input.dayOfYear < 1 || input.dayOfYear > 366)
  ) {
    validations.push({
      id: "day-of-year",
      severity: "error",
      message: "O dia do ano deve ser um inteiro entre 1 e 366.",
    });
  }

  if (
    irradiances.every(([, , value]) => Number.isFinite(value) && value >= 0) &&
    Number.isFinite(input.solarZenithDeg) &&
    input.solarZenithDeg >= 0 &&
    input.solarZenithDeg < 90
  ) {
    const reconstructedGhi =
      input.dhiWm2 + input.dniWm2 * Math.cos(toRadians(input.solarZenithDeg));
    const tolerance = Math.max(50, 0.15 * Math.max(input.ghiWm2, reconstructedGhi));
    if (Math.abs(input.ghiWm2 - reconstructedGhi) > tolerance) {
      validations.push({
        id: "irradiance-closure",
        severity: "warning",
        message:
          "GHI difere de DHI + DNI·cos(zênite); confirme sincronismo, unidades e decomposição da fonte meteorológica.",
      });
    }
  }

  return validations;
}

/** Spencer (1971) Fourier series, using the pvlib default solar constant. */
export function calculateExtraterrestrialDni(dayOfYear: number) {
  const dayAngle = (2 * Math.PI * (dayOfYear - 1)) / 365;
  const distanceFactor =
    1.00011 +
    0.034221 * Math.cos(dayAngle) +
    0.00128 * Math.sin(dayAngle) +
    0.000719 * Math.cos(2 * dayAngle) +
    0.000077 * Math.sin(2 * dayAngle);
  return SOLAR_CONSTANT_WM2 * distanceFactor;
}

/** Kasten-Young (1989) apparent relative air mass. */
export function calculateRelativeAirMass(solarZenithDeg: number) {
  if (solarZenithDeg < 0 || solarZenithDeg >= 90) return null;
  return (
    1 /
    (Math.cos(toRadians(solarZenithDeg)) +
      0.50572 * Math.pow(96.07995 - solarZenithDeg, -1.6364))
  );
}

export function calculateAoiProjection(
  surfaceTiltDeg: number,
  surfaceAzimuthDeg: number,
  solarZenithDeg: number,
  solarAzimuthDeg: number,
) {
  const tilt = toRadians(surfaceTiltDeg);
  const zenith = toRadians(solarZenithDeg);
  const relativeAzimuth = toRadians(solarAzimuthDeg - surfaceAzimuthDeg);
  return clamp(
    Math.cos(tilt) * Math.cos(zenith) +
      Math.sin(tilt) * Math.sin(zenith) * Math.cos(relativeAzimuth),
    -1,
    1,
  );
}

function perezClearnessBin(clearness: number) {
  const index = PEREZ_CLEARNESS_UPPER_BOUNDS.findIndex(
    (upperBound) => clearness < upperBound,
  );
  return index === -1 ? 8 : index + 1;
}

type SkyCalculation = {
  isotropicWm2: number;
  circumsolarWm2: number;
  horizonWm2: number;
  anisotropyIndex: number | null;
  projectionRatio: number | null;
  perezClearness: number | null;
  perezBrightness: number | null;
  perezClearnessBin: number | null;
  perezF1: number | null;
  perezF2: number | null;
  usedNightIsotropicFallback: boolean;
};

function isotropicSky(dhiWm2: number, skyViewFactor: number): SkyCalculation {
  return {
    isotropicWm2: dhiWm2 * skyViewFactor,
    circumsolarWm2: 0,
    horizonWm2: 0,
    anisotropyIndex: null,
    projectionRatio: null,
    perezClearness: null,
    perezBrightness: null,
    perezClearnessBin: null,
    perezF1: null,
    perezF2: null,
    usedNightIsotropicFallback: false,
  };
}

function hayDaviesSky(
  input: TranspositionInput,
  extraterrestrialDniWm2: number,
  cosAoi: number,
  cosZenith: number,
  skyViewFactor: number,
  directionalSolarEligible: boolean,
): SkyCalculation {
  if (cosZenith <= 0 || input.dhiWm2 <= 0) {
    return {
      ...isotropicSky(input.dhiWm2, skyViewFactor),
      usedNightIsotropicFallback: cosZenith <= 0 && input.dhiWm2 > 0,
    };
  }
  const anisotropyIndex = input.dniWm2 / extraterrestrialDniWm2;
  // The 0.01745 guard is the reference pvlib treatment near 90° zenith.
  const projectionRatio = Math.max(cosAoi, 0) / Math.max(cosZenith, MIN_HAY_COS_ZENITH);
  return {
    isotropicWm2: Math.max(
      0,
      input.dhiWm2 * (1 - anisotropyIndex) * skyViewFactor,
    ),
    circumsolarWm2: Math.max(
      0,
      directionalSolarEligible
        ? input.dhiWm2 * anisotropyIndex * projectionRatio
        : 0,
    ),
    horizonWm2: 0,
    anisotropyIndex,
    projectionRatio,
    perezClearness: null,
    perezBrightness: null,
    perezClearnessBin: null,
    perezF1: null,
    perezF2: null,
    usedNightIsotropicFallback: false,
  };
}

function perezIneichenSky(
  input: TranspositionInput,
  extraterrestrialDniWm2: number,
  relativeAirMass: number | null,
  cosAoi: number,
  cosZenith: number,
  skyViewFactor: number,
  directionalSolarEligible: boolean,
): SkyCalculation {
  if (relativeAirMass === null || cosZenith <= 0 || input.dhiWm2 <= 0) {
    return {
      ...isotropicSky(input.dhiWm2, skyViewFactor),
      usedNightIsotropicFallback:
        (relativeAirMass === null || cosZenith <= 0) && input.dhiWm2 > 0,
    };
  }

  const zenithRad = toRadians(input.solarZenithDeg);
  const zenithTerm = PEREZ_KAPPA * Math.pow(zenithRad, 3);
  const brightness =
    (input.dhiWm2 * relativeAirMass) / extraterrestrialDniWm2;
  const clearness =
    ((input.dhiWm2 + input.dniWm2) / input.dhiWm2 + zenithTerm) /
    (1 + zenithTerm);
  const bin = perezClearnessBin(clearness);
  const coefficients = PEREZ_ALL_SITES_COMPOSITE_1990[bin - 1];
  const [f11, f12, f13, f21, f22, f23] = coefficients;
  const f1 = Math.max(0, f11 + f12 * brightness + f13 * zenithRad);
  const f2 = f21 + f22 * brightness + f23 * zenithRad;
  const projectionDenominator = Math.max(
    cosZenith,
    Math.cos(toRadians(85)),
  );
  const projectionRatio = Math.max(cosAoi, 0) / projectionDenominator;

  const isotropicWm2 =
    input.dhiWm2 * (1 - f1) * skyViewFactor;
  const circumsolarWm2 = directionalSolarEligible
    ? input.dhiWm2 * f1 * projectionRatio
    : 0;
  const horizonWm2 =
    input.dhiWm2 * f2 * Math.sin(toRadians(input.surfaceTiltDeg));
  const skyTotal = Math.max(
    0,
    isotropicWm2 + circumsolarWm2 + horizonWm2,
  );

  // Match the published/reference convention: when total sky diffuse clips to
  // zero, all reported Perez terms are zero. Otherwise the signed horizon term
  // remains visible so downstream optics can treat it independently.
  const skyIsZero = skyTotal === 0;
  return {
    isotropicWm2: skyIsZero ? 0 : isotropicWm2,
    circumsolarWm2: skyIsZero ? 0 : circumsolarWm2,
    horizonWm2: skyIsZero ? 0 : horizonWm2,
    anisotropyIndex: input.dniWm2 / extraterrestrialDniWm2,
    projectionRatio,
    perezClearness: clearness,
    perezBrightness: brightness,
    perezClearnessBin: bin,
    perezF1: f1,
    perezF2: f2,
    usedNightIsotropicFallback: false,
  };
}

export function calculateTransposition(
  input: TranspositionInput,
): TranspositionResult {
  const validations = validateTranspositionInput(input);
  const errors = validations.filter((validation) => validation.severity === "error");
  if (errors.length > 0) {
    throw new RangeError(errors.map((error) => error.message).join(" "));
  }

  const configuration = normalizeTranspositionConfiguration(input.configuration);
  const tiltRad = toRadians(input.surfaceTiltDeg);
  const cosZenith = Math.cos(toRadians(input.solarZenithDeg));
  const solarElevationDeg = 90 - input.solarZenithDeg;
  const directionalSolarEligible =
    solarElevationDeg >= MIN_DIRECTIONAL_SOLAR_ELEVATION_DEG;
  const cosAoi = calculateAoiProjection(
    input.surfaceTiltDeg,
    input.surfaceAzimuthDeg,
    input.solarZenithDeg,
    input.solarAzimuthDeg,
  );
  const skyViewFactor = (1 + Math.cos(tiltRad)) / 2;
  const groundViewFactor = (1 - Math.cos(tiltRad)) / 2;
  const extraterrestrialDniWm2 = calculateExtraterrestrialDni(input.dayOfYear);
  const relativeAirMass = calculateRelativeAirMass(input.solarZenithDeg);
  const beamWm2 = directionalSolarEligible
    ? input.dniWm2 * Math.max(cosAoi, 0)
    : 0;
  const groundReflectedWm2 =
    input.ghiWm2 * input.groundAlbedo * groundViewFactor;

  let sky: SkyCalculation;
  if (configuration.model === "hay-davies") {
    sky = hayDaviesSky(
      input,
      extraterrestrialDniWm2,
      cosAoi,
      cosZenith,
      skyViewFactor,
      directionalSolarEligible,
    );
  } else if (configuration.model === "perez-ineichen") {
    sky = perezIneichenSky(
      input,
      extraterrestrialDniWm2,
      relativeAirMass,
      cosAoi,
      cosZenith,
      skyViewFactor,
      directionalSolarEligible,
    );
  } else {
    sky = isotropicSky(input.dhiWm2, skyViewFactor);
  }

  const poaSkyDiffuseWm2 = Math.max(
    0,
    sky.isotropicWm2 + sky.circumsolarWm2 + sky.horizonWm2,
  );
  const poaDiffuseWm2 = poaSkyDiffuseWm2 + groundReflectedWm2;
  const poaGlobalWm2 = beamWm2 + poaDiffuseWm2;

  return {
    schemaVersion: TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION,
    model: configuration.model,
    modelVersion: TRANSPOSITION_MODEL_VERSION,
    metadata: TRANSPOSITION_MODEL_METADATA[configuration.model],
    components: {
      beamWm2,
      isotropicSkyDiffuseWm2: sky.isotropicWm2,
      circumsolarDiffuseWm2: sky.circumsolarWm2,
      horizonBrighteningDiffuseWm2: sky.horizonWm2,
      groundReflectedWm2,
    },
    poaSkyDiffuseWm2,
    poaDiffuseWm2,
    poaGlobalWm2,
    transpositionFactor: input.ghiWm2 > 0 ? poaGlobalWm2 / input.ghiWm2 : null,
    diagnostics: {
      cosAoi,
      aoiDeg: toDegrees(Math.acos(cosAoi)),
      skyViewFactor,
      groundViewFactor,
      extraterrestrialDniWm2,
      relativeAirMass,
      anisotropyIndex: sky.anisotropyIndex,
      projectionRatio: sky.projectionRatio,
      perezClearness: sky.perezClearness,
      perezBrightness: sky.perezBrightness,
      perezClearnessBin: sky.perezClearnessBin,
      perezF1: sky.perezF1,
      perezF2: sky.perezF2,
      usedNightIsotropicFallback: sky.usedNightIsotropicFallback,
      directionalCutoffApplied: !directionalSolarEligible,
    },
    validations,
  };
}
