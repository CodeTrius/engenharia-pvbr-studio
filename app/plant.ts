import type { ElectricalConfiguration } from "./electrical.ts";

export const PLANT_CONFIGURATION_SCHEMA_VERSION = 4 as const;
export const TRACKER_MODEL_VERSION =
  "PVBR Tracker 0.3 · single-axis pvlib/NREL + dual-axis + stow dinâmico";
export const BIFACIAL_MODEL_VERSION =
  "PVBR Infinite Sheds 0.1 · isotropic 2D";

export const PLANT_MODEL_LIMITATIONS = [
  "Trackers de eixo único usam backtracking pvlib/NREL; trackers de dois eixos apontam a normal ao Sol e ambos respeitam curso mecânico, descanso noturno e wind stow. Não há otimização por irradiância nem controle por zonas.",
  "O bifacial usa fileiras infinitas 2D para a irradiância traseira; a cena 3D resolve a sombra frontal e o Module Layout por campo, mas a distribuição traseira por célula permanece uniforme.",
  "A irradiância difusa é isotrópica e o IAM informado atua somente sobre a componente direta.",
  "O resolvedor de MPPT compartilhado (sharedMpptOperatingPoint) já calcula orientações distintas numa mesma entrada, com tensão comum e custo de mistura separado; a configuração da planta ainda não permite montar essa ligação pela interface.",
  "Na migração legada, a quantidade de fileiras é inferida das strings e deve ser revisada pelo projetista.",
] as const;

export type RegularRowGeometry = {
  /** Comprimento inclinado do coletor na seção transversal à fileira. */
  collectorWidthM: number;
  /** Distância horizontal entre centros de fileiras adjacentes. */
  pitchM: number;
  /** Altura do centro do coletor acima do terreno horizontal. */
  centerHeightM: number;
  /** Metadado da planta finita; o infinite-sheds calcula uma fileira interior. */
  rowCount: number;
};

/**
 * Ajuste sazonal de inclinação: a estrutura é remontada duas vezes por ano.
 *
 * Não é rastreamento. São duas posições fixas, trocadas em datas escolhidas
 * pelo projetista, e a diferença é justamente essa: não há motor, controle nem
 * consumo — há uma equipe subindo no telhado duas vezes por ano. Por isso o
 * modelo guarda datas de troca, e não uma função contínua do dia.
 */
export type SeasonalTiltSchedule = {
  /** Inclinação vigente a partir de `summerStartDayOfYear`. */
  summerTiltDeg: number;
  /** Inclinação vigente a partir de `winterStartDayOfYear`. */
  winterTiltDeg: number;
  /** Dia do ano, de 1 a 365, em que a posição de verão passa a valer. */
  summerStartDayOfYear: number;
  /** Dia do ano, de 1 a 365, em que a posição de inverno passa a valer. */
  winterStartDayOfYear: number;
};

export type FixedOrientation = {
  kind: "fixed";
  tiltDeg: number;
  /** Azimute de bússola em graus a leste do norte: N=0, L=90, S=180. */
  azimuthDeg: number;
  rows: RegularRowGeometry;
  /**
   * Quando presente, `tiltDeg` continua sendo a inclinação de referência —
   * usada no dimensionamento das fileiras e na cena 3D — e a inclinação
   * efetiva de cada hora vem deste calendário.
   */
  seasonalTilt?: SeasonalTiltSchedule;
};

/**
 * Inclinação vigente num dia do ano.
 *
 * O ano é circular: a estação de verão pode começar em novembro e terminar em
 * fevereiro, atravessando a virada — que é exatamente o caso do hemisfério sul.
 * Comparar com `>=` e `<` diretamente daria a resposta errada nesse intervalo.
 */
export function seasonalTiltAt(
  schedule: SeasonalTiltSchedule,
  dayOfYear: number,
) {
  const day = ((Math.round(dayOfYear) - 1) % 365 + 365) % 365;
  const summerStart = ((Math.round(schedule.summerStartDayOfYear) - 1) % 365 + 365) % 365;
  const winterStart = ((Math.round(schedule.winterStartDayOfYear) - 1) % 365 + 365) % 365;
  // Distância percorrida desde cada troca, andando para a frente no círculo.
  const sinceSummer = (day - summerStart + 365) % 365;
  const sinceWinter = (day - winterStart + 365) % 365;
  // Vale a troca mais recente.
  return sinceSummer < sinceWinter
    ? schedule.summerTiltDeg
    : schedule.winterTiltDeg;
}

export type SingleAxisOrientation = {
  kind: "single-axis";
  axisTiltDeg: number;
  /** Azimute de bússola do eixo em graus a leste do norte. */
  axisAzimuthDeg: number;
  /** Limites da rotação destrógira em torno do vetor do eixo, como no pvlib. */
  minRotationDeg: number;
  maxRotationDeg: number;
  backtracking: boolean;
  /** Convenção pvlib/NREL; positivo desce à direita do eixo (oeste para eixo sul). */
  crossAxisTiltDeg: number;
  /** Ângulo de descanso noturno. Geralmente 0 para plano ou limite máximo. */
  nightStowAngleDeg: number;
  /** Ângulo de segurança para vento forte. */
  windStowAngleDeg: number;
  /** Velocidade do vento (m/s) que aciona o ângulo de segurança. */
  windStowSpeedMs: number;
  rows: RegularRowGeometry;
};

export type DualAxisOrientation = {
  kind: "dual-axis";
  minTiltDeg: number;
  maxTiltDeg: number;
  minAzimuthDeg: number;
  maxAzimuthDeg: number;
  nightStowTiltDeg: number;
  nightStowAzimuthDeg: number;
  windStowTiltDeg: number;
  windStowAzimuthDeg: number;
  windStowSpeedMs: number;
  rows: RegularRowGeometry;
};

export type PvOrientation = FixedOrientation | SingleAxisOrientation | DualAxisOrientation;

export type BifacialConfiguration = {
  enabled: boolean;
  bifacialityFactor: number;
  /** Albedo do terreno sob o campo, independente do albedo frontal distante. */
  groundAlbedoMonthly: number[];
  /** Fração da irradiância traseira incidente bloqueada antes da bifacialidade. */
  structureShadingPercent: number;
  /** Fração da área estrutural que transmite irradiância para a face traseira. */
  structureTransparencyPercent: number;
  /** Perda elétrica aplicada à contribuição traseira após bifacialidade. */
  rearMismatchPercent: number;
  /** Fator de perdas angulares (IAM b0) aplicado somente à face traseira. */
  rearIamB0: number;
  /** Perda por sujidade (%) constante na face traseira. */
  rearSoilingPercent: number;
  rearSoilingMonthlyPercent: number[];
};

/**
 * Orientação adicional ligada às MESMAS entradas MPPT do subarranjo.
 *
 * É o telhado de duas águas: dois planos, um inversor. Strings em paralelo
 * compartilham a tensão, então nenhuma das águas opera no seu próprio ponto de
 * máxima potência — e essa perda não existe em nenhum outro lugar do modelo.
 *
 * O comprimento da string é o do subarranjo, não desta orientação: tensões
 * incompatíveis na mesma entrada são erro de projeto, não algo a acomodar.
 */
export type SharedOrientationGroup = {
  id: string;
  label: string;
  orientation: FixedOrientation;
  /** Strings desta orientação, contadas dentro do total do subarranjo. */
  strings: number;
};

export type PvSubarrayConfiguration = {
  id: string;
  label: string;
  electrical: ElectricalConfiguration;
  orientation: PvOrientation;
  bifacial: BifacialConfiguration;
  /**
   * Quando presente, `orientation` é a orientação principal e estas dividem as
   * mesmas entradas MPPT. A soma das strings daqui é descontada do total do
   * subarranjo, que permanece a contagem única de strings.
   */
  sharedOrientations?: SharedOrientationGroup[];
};

export type PlantConfiguration = {
  schemaVersion: typeof PLANT_CONFIGURATION_SCHEMA_VERSION;
  subarrays: PvSubarrayConfiguration[];
};

export type PlantValidation = {
  id: string;
  subarrayId?: string;
  severity: "error" | "warning";
  message: string;
};

export type SingleAxisOrientationResult = {
  operatingMode: "tracking" | "night-stow" | "wind-stow";
  trackerThetaDeg: number;
  idealThetaDeg: number;
  backtrackedThetaDeg: number;
  backtrackingCorrectionDeg: number;
  mechanicalClippingDeg: number;
  surfaceTiltDeg: number;
  surfaceAzimuthDeg: number;
  cosAoi: number;
  aoiDeg: number;
};

export type DualAxisOrientationResult = {
  operatingMode: "tracking" | "night-stow" | "wind-stow";
  surfaceTiltDeg: number;
  surfaceAzimuthDeg: number;
  idealTiltDeg: number;
  idealAzimuthDeg: number;
  mechanicalClippingDeg: number;
  cosAoi: number;
  aoiDeg: number;
};

export type InfiniteShedsComponent = {
  directWm2: number;
  skyDiffuseWm2: number;
  groundDiffuseWm2: number;
  globalWm2: number;
  shadedFraction: number;
};

export type InfiniteShedsIrradiance = {
  modelVersion: typeof BIFACIAL_MODEL_VERSION;
  front: InfiniteShedsComponent;
  rear: InfiniteShedsComponent;
  groundUnshadedFraction: number;
  viewFactors: {
    frontSky: number;
    frontGround: number;
    rearSky: number;
    rearGround: number;
    groundSky: number;
  };
};

export type BifacialEffectiveIrradiance = {
  effectiveWm2: number;
  frontContributionWm2: number;
  rearIncidentWm2: number;
  rearBifacialContributionWm2: number;
  rearStructureLossWm2: number;
  rearStructureEquivalentLossWm2: number;
  rearSoilingLossWm2: number;
  rearMismatchLossWm2: number;
};

type PartialRows = Partial<RegularRowGeometry> | null | undefined;
type PartialOrientation =
  | (Partial<FixedOrientation> & { kind?: "fixed" })
  | (Partial<SingleAxisOrientation> & { kind: "single-axis" })
  | (Partial<DualAxisOrientation> & { kind: "dual-axis" })
  | null
  | undefined;
type PartialSubarray = Omit<Partial<PvSubarrayConfiguration>, "orientation" | "bifacial"> & {
  orientation?: PartialOrientation;
  bifacial?: Partial<BifacialConfiguration>;
};

const DEFAULT_COLLECTOR_WIDTH_M = 2.278;
const DEFAULT_GROUND_ALBEDO = 0.2;
const MAX_INFINITE_SHEDS_NEIGHBOR_ROWS = 1000;
const EPSILON = 1e-9;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function finiteOr(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function integerOr(value: unknown, fallback: number) {
  return Math.max(1, Math.round(finiteOr(value, fallback)));
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function toDegrees(value: number) {
  return (value * 180) / Math.PI;
}

function sind(value: number) {
  return Math.sin(toRadians(value));
}

function cosd(value: number) {
  return Math.cos(toRadians(value));
}

function acosd(value: number) {
  return toDegrees(Math.acos(clamp(value, -1, 1)));
}

function normalizedAzimuth(value: number) {
  return ((value % 360) + 360) % 360;
}

function booleanValue(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback;
}

function circularDifference(first: number, second: number) {
  return Math.abs(((first - second + 540) % 360) - 180);
}

function sanitizeId(value: unknown, fallback: string) {
  if (typeof value !== "string") return fallback;
  const normalized = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return normalized || fallback;
}

function defaultRows(
  electrical: ElectricalConfiguration,
  tiltDeg: number,
): RegularRowGeometry {
  const collectorWidthM =
    electrical.moduleSnapshot?.heightM ?? DEFAULT_COLLECTOR_WIDTH_M;
  const lowerEdgeHeightM = 0.8;
  return {
    collectorWidthM,
    pitchM: Math.max(collectorWidthM / 0.4, collectorWidthM + 0.1),
    centerHeightM:
      lowerEdgeHeightM + (collectorWidthM * Math.sin(toRadians(tiltDeg))) / 2,
    rowCount: Math.max(1, Math.round(electrical.totalStrings)),
  };
}

function normalizeRows(
  rows: PartialRows,
  electrical: ElectricalConfiguration,
  tiltDeg: number,
) {
  const defaults = defaultRows(electrical, tiltDeg);
  return {
    collectorWidthM: finiteOr(rows?.collectorWidthM, defaults.collectorWidthM),
    pitchM: finiteOr(rows?.pitchM, defaults.pitchM),
    centerHeightM: finiteOr(rows?.centerHeightM, defaults.centerHeightM),
    rowCount: integerOr(rows?.rowCount, defaults.rowCount),
  } satisfies RegularRowGeometry;
}

export function defaultBifacialConfiguration(
  albedo = DEFAULT_GROUND_ALBEDO,
): BifacialConfiguration {
  const normalizedAlbedo = clamp(
    finiteOr(albedo, DEFAULT_GROUND_ALBEDO),
    0,
    1,
  );
  return {
    enabled: false,
    bifacialityFactor: 0.7,
    groundAlbedoMonthly: Array.from({ length: 12 }, () => normalizedAlbedo),
    structureShadingPercent: 5.0,
    structureTransparencyPercent: 0,
    rearMismatchPercent: 5.0,
    rearIamB0: 0.05,
    rearSoilingPercent: 5.0,
    rearSoilingMonthlyPercent: Array.from({ length: 12 }, () => 5),
  };
}

export function createDefaultPlantConfiguration(
  electrical: ElectricalConfiguration,
  tiltDeg = 20,
  azimuthDeg = 0,
  albedo = DEFAULT_GROUND_ALBEDO,
): PlantConfiguration {
  return {
    schemaVersion: PLANT_CONFIGURATION_SCHEMA_VERSION,
    subarrays: [
      {
        id: "campo-1",
        label: "Campo 1",
        electrical: { ...electrical },
        orientation: {
          kind: "fixed",
          tiltDeg,
          azimuthDeg: normalizedAzimuth(azimuthDeg),
          rows: defaultRows(electrical, tiltDeg),
        },
        bifacial: defaultBifacialConfiguration(albedo),
      },
    ],
  };
}

function normalizeBifacial(
  input: Partial<BifacialConfiguration> | null | undefined,
  albedo: number,
) {
  const defaults = defaultBifacialConfiguration(albedo);
  const monthly = Array.isArray(input?.groundAlbedoMonthly)
    ? Array.from({ length: 12 }, (_, index) =>
        finiteOr(input.groundAlbedoMonthly?.[index], defaults.groundAlbedoMonthly[index]),
      )
    : defaults.groundAlbedoMonthly;
  return {
    enabled: input?.enabled === true,
    bifacialityFactor: finiteOr(
      input?.bifacialityFactor,
      defaults.bifacialityFactor,
    ),
    groundAlbedoMonthly: monthly,
    structureShadingPercent: finiteOr(
      input?.structureShadingPercent,
      defaults.structureShadingPercent,
    ),
    structureTransparencyPercent: finiteOr(
      input?.structureTransparencyPercent,
      defaults.structureTransparencyPercent,
    ),
    rearMismatchPercent: finiteOr(
      input?.rearMismatchPercent,
      defaults.rearMismatchPercent,
    ),
    rearIamB0: finiteOr(input?.rearIamB0, defaults.rearIamB0),
    rearSoilingPercent: finiteOr(
      input?.rearSoilingPercent,
      defaults.rearSoilingPercent,
    ),
    rearSoilingMonthlyPercent: Array.isArray(input?.rearSoilingMonthlyPercent)
      ? Array.from({ length: 12 }, (_, index) => finiteOr(input.rearSoilingMonthlyPercent?.[index], finiteOr(input.rearSoilingPercent, defaults.rearSoilingPercent)))
      : Array.from({ length: 12 }, () => finiteOr(input?.rearSoilingPercent, defaults.rearSoilingPercent)),
  } satisfies BifacialConfiguration;
}

function normalizeOrientation(
  input: PartialOrientation,
  electrical: ElectricalConfiguration,
  fallbackTiltDeg: number,
  fallbackAzimuthDeg: number,
): PvOrientation {
  if (input?.kind === "dual-axis") {
    const minTiltDeg = clamp(finiteOr(input.minTiltDeg, 0), 0, 89.9);
    const maxTiltDeg = clamp(finiteOr(input.maxTiltDeg, 85), minTiltDeg + 0.1, 90);
    const minAzimuthDeg = clamp(finiteOr(input.minAzimuthDeg, 0), 0, 359.8);
    const maxAzimuthDeg = clamp(finiteOr(input.maxAzimuthDeg, 359.9), minAzimuthDeg + 0.1, 359.9);
    return {
      kind: "dual-axis",
      minTiltDeg,
      maxTiltDeg,
      minAzimuthDeg,
      maxAzimuthDeg,
      nightStowTiltDeg: clamp(finiteOr(input.nightStowTiltDeg, minTiltDeg), minTiltDeg, maxTiltDeg),
      nightStowAzimuthDeg: clamp(finiteOr(input.nightStowAzimuthDeg, 180), minAzimuthDeg, maxAzimuthDeg),
      windStowTiltDeg: clamp(finiteOr(input.windStowTiltDeg, minTiltDeg), minTiltDeg, maxTiltDeg),
      windStowAzimuthDeg: clamp(finiteOr(input.windStowAzimuthDeg, 180), minAzimuthDeg, maxAzimuthDeg),
      windStowSpeedMs: Math.max(0, finiteOr(input.windStowSpeedMs, 12)),
      rows: normalizeRows(input.rows, electrical, maxTiltDeg),
    };
  }
  if (input?.kind === "single-axis") {
    const axisTiltDeg = finiteOr(input.axisTiltDeg, 0);
    const minRotationDeg = clamp(finiteOr(input.minRotationDeg, -60), -90, 89.9);
    const maxRotationDeg = clamp(finiteOr(input.maxRotationDeg, 60), -89.9, 90);
    const maximumSurfaceTiltDeg = Math.max(
      acosd(cosd(minRotationDeg) * cosd(axisTiltDeg)),
      acosd(cosd(maxRotationDeg) * cosd(axisTiltDeg)),
    );
    return {
      kind: "single-axis",
      axisTiltDeg,
      axisAzimuthDeg: normalizedAzimuth(finiteOr(input.axisAzimuthDeg, 0)),
      minRotationDeg,
      maxRotationDeg,
      backtracking: booleanValue(input.backtracking, true),
      crossAxisTiltDeg: clamp(finiteOr(input.crossAxisTiltDeg, 0), -45, 45),
      nightStowAngleDeg: clamp(finiteOr(input.nightStowAngleDeg, 0), -90, 90),
      windStowAngleDeg: clamp(finiteOr(input.windStowAngleDeg, 30), -90, 90),
      windStowSpeedMs: Math.max(0, finiteOr(input.windStowSpeedMs, 12)),
      rows: normalizeRows(input.rows, electrical, maximumSurfaceTiltDeg),
    };
  }
  const tiltDeg = finiteOr(input?.tiltDeg, fallbackTiltDeg);
  const seasonalTilt = normalizeSeasonalTilt(
    (input as Partial<FixedOrientation> | undefined)?.seasonalTilt,
    tiltDeg,
  );
  return {
    kind: "fixed",
    tiltDeg,
    azimuthDeg: normalizedAzimuth(
      finiteOr(input?.azimuthDeg, fallbackAzimuthDeg),
    ),
    // As fileiras são dimensionadas pela MAIOR das inclinações: é ela que
    // projeta a sombra mais longa, e um espaçamento calculado pela menor
    // sombrearia a estrutura durante metade do ano.
    rows: normalizeRows(
      input?.rows,
      electrical,
      seasonalTilt
        ? Math.max(seasonalTilt.summerTiltDeg, seasonalTilt.winterTiltDeg)
        : tiltDeg,
    ),
    ...(seasonalTilt ? { seasonalTilt } : {}),
  };
}

function normalizeSeasonalTilt(
  input: Partial<SeasonalTiltSchedule> | null | undefined,
  fallbackTiltDeg: number,
): SeasonalTiltSchedule | undefined {
  if (!input || typeof input !== "object") return undefined;
  const dayOf = (value: unknown, fallback: number) =>
    clamp(Math.round(finiteOr(value as number, fallback)), 1, 365);
  return {
    summerTiltDeg: clamp(finiteOr(input.summerTiltDeg, fallbackTiltDeg), 0, 90),
    winterTiltDeg: clamp(finiteOr(input.winterTiltDeg, fallbackTiltDeg), 0, 90),
    summerStartDayOfYear: dayOf(input.summerStartDayOfYear, 264),
    winterStartDayOfYear: dayOf(input.winterStartDayOfYear, 80),
  };
}

export function normalizePlantConfiguration(
  input: Partial<PlantConfiguration> | null | undefined,
  electrical: ElectricalConfiguration,
  fallbackTiltDeg = 20,
  fallbackAzimuthDeg = 0,
  albedo = DEFAULT_GROUND_ALBEDO,
): PlantConfiguration {
  const source = Array.isArray(input?.subarrays) && input.subarrays.length
    ? (input.subarrays as PartialSubarray[])
    : createDefaultPlantConfiguration(
        electrical,
        fallbackTiltDeg,
        fallbackAzimuthDeg,
        albedo,
      ).subarrays;
  return {
    schemaVersion: PLANT_CONFIGURATION_SCHEMA_VERSION,
    subarrays: source.map((raw, index) => {
      const subarrayElectrical = raw.electrical
        ? ({ ...raw.electrical } as ElectricalConfiguration)
        : ({ ...electrical } as ElectricalConfiguration);
      const fallbackId = `campo-${index + 1}`;
      const orientation = normalizeOrientation(
        raw.orientation,
        subarrayElectrical,
        fallbackTiltDeg,
        fallbackAzimuthDeg,
      );
      const sharedOrientations = normalizeSharedOrientations(
        raw.sharedOrientations,
        subarrayElectrical,
        orientation,
        fallbackId,
      );
      return {
        id: sanitizeId(raw.id, fallbackId),
        label:
          typeof raw.label === "string" && raw.label.trim()
            ? raw.label.trim().slice(0, 80)
            : `Campo ${index + 1}`,
        electrical: subarrayElectrical,
        orientation,
        bifacial: normalizeBifacial(raw.bifacial, albedo),
        ...(sharedOrientations.length ? { sharedOrientations } : {}),
      };
    }),
  };
}

/**
 * As strings das orientações compartilhadas saem do total do subarranjo, e não
 * se somam a ele. O total continua sendo a contagem única de strings do campo;
 * o que muda é como elas se repartem entre os planos. Somar por cima criaria
 * potência que não existe no telhado.
 */
function normalizeSharedOrientations(
  input: unknown,
  electrical: ElectricalConfiguration,
  primary: PvOrientation,
  fallbackId: string,
): SharedOrientationGroup[] {
  if (!Array.isArray(input) || input.length === 0) return [];
  const totalStrings = Math.max(0, Math.round(electrical.totalStrings));
  const groups: SharedOrientationGroup[] = [];
  let assigned = 0;
  for (const [index, raw] of input.entries()) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Partial<SharedOrientationGroup>;
    const requested = Math.max(0, Math.round(finiteOr(entry.strings, 0)));
    if (requested <= 0) continue;
    // Ao menos uma string tem que sobrar para a orientação principal.
    const available = Math.max(0, totalStrings - assigned - 1);
    const strings = Math.min(requested, available);
    if (strings <= 0) continue;
    assigned += strings;
    groups.push({
      id: sanitizeId(entry.id, `${fallbackId}-orientacao-${index + 2}`),
      label:
        typeof entry.label === "string" && entry.label.trim()
          ? entry.label.trim().slice(0, 80)
          : `Orientação ${index + 2}`,
      orientation: normalizeOrientation(
        entry.orientation ?? primary,
        electrical,
        primary.kind === "fixed" ? primary.tiltDeg : 20,
        primary.kind === "fixed" ? primary.azimuthDeg : 0,
      ) as FixedOrientation,
      strings,
    });
  }
  // Só orientações fixas: misturar um tracker com um plano fixo na mesma
  // entrada não é uma ligação que exista em campo.
  return groups.filter((group) => group.orientation.kind === "fixed");
}

/** Strings da orientação principal, depois de descontadas as compartilhadas. */
export function primaryOrientationStrings(subarray: PvSubarrayConfiguration) {
  const shared = (subarray.sharedOrientations ?? []).reduce(
    (total, group) => total + group.strings,
    0,
  );
  return Math.max(0, Math.round(subarray.electrical.totalStrings) - shared);
}

export function plantTotalStrings(configuration: PlantConfiguration) {
  return configuration.subarrays.reduce(
    (sum, subarray) => sum + Math.max(0, subarray.electrical.totalStrings),
    0,
  );
}

export function plantTotalInverters(configuration: PlantConfiguration) {
  return configuration.subarrays.reduce(
    (sum, subarray) => sum + Math.max(0, subarray.electrical.inverterCount),
    0,
  );
}

export function plantHasDynamicGeometry(configuration: PlantConfiguration) {
  return configuration.subarrays.some(
    (subarray) => subarray.orientation.kind !== "fixed",
  );
}

export function plantSupportsCurrentNearShadingScene(
  configuration: PlantConfiguration,
) {
  return configuration.subarrays.length > 0 && configuration.subarrays.length <= 12;
}

export function validatePlantConfiguration(
  configuration: PlantConfiguration,
  expectedElectrical?: ElectricalConfiguration,
): PlantValidation[] {
  const validations: PlantValidation[] = [];
  if (!configuration.subarrays.length) {
    return [
      {
        id: "subarrays-empty",
        severity: "error",
        message: "Adicione ao menos um campo fotovoltaico.",
      },
    ];
  }
  if (configuration.subarrays.length > 12) {
    validations.push({
      id: "subarrays-limit",
      severity: "error",
      message: "O modelo atual aceita no máximo 12 campos por planta.",
    });
  }
  const seenIds = new Set<string>();
  for (const subarray of configuration.subarrays) {
    if (seenIds.has(subarray.id)) {
      validations.push({
        id: "subarray-id-duplicate",
        subarrayId: subarray.id,
        severity: "error",
        message: `O identificador ${subarray.id} está repetido.`,
      });
    }
    seenIds.add(subarray.id);
    if (!subarray.label.trim()) {
      validations.push({
        id: "subarray-label",
        subarrayId: subarray.id,
        severity: "error",
        message: "Informe um nome para cada campo.",
      });
    }
    const strings = subarray.electrical.totalStrings;
    if (!Number.isInteger(strings) || strings < 1) {
      validations.push({
        id: "subarray-strings",
        subarrayId: subarray.id,
        severity: "error",
        message: `${subarray.label}: informe ao menos uma string inteira.`,
      });
    }
    const rows = subarray.orientation.rows;
    const gcr = rows.collectorWidthM / rows.pitchM;
    if (!Number.isFinite(rows.collectorWidthM) || rows.collectorWidthM <= 0) {
      validations.push({
        id: "collector-width",
        subarrayId: subarray.id,
        severity: "error",
        message: `${subarray.label}: a largura coletora deve ser positiva.`,
      });
    }
    if (
      !Number.isFinite(rows.pitchM) ||
      rows.pitchM <= 0 ||
      rows.pitchM + EPSILON < rows.collectorWidthM
    ) {
      validations.push({
        id: "row-pitch",
        subarrayId: subarray.id,
        severity: "error",
        message: `${subarray.label}: o pitch deve ser maior ou igual à largura coletora.`,
      });
    }
    if (!Number.isFinite(gcr) || gcr <= 0 || gcr > 1) {
      validations.push({
        id: "gcr",
        subarrayId: subarray.id,
        severity: "error",
        message: `${subarray.label}: o GCR deve ficar acima de 0 e até 1.`,
      });
    }
    if (!Number.isInteger(rows.rowCount) || rows.rowCount < 1) {
      validations.push({
        id: "row-count",
        subarrayId: subarray.id,
        severity: "error",
        message: `${subarray.label}: informe uma quantidade inteira de fileiras.`,
      });
    } else if (subarray.bifacial.enabled && rows.rowCount < 4) {
      validations.push({
        id: "bifacial-row-count",
        subarrayId: subarray.id,
        severity: "warning",
        message: `${subarray.label}: o modelo bifacial 2D é menos representativo com menos de quatro fileiras.`,
      });
    }
    if (subarray.orientation.kind === "fixed") {
      if (
        !Number.isFinite(subarray.orientation.tiltDeg) ||
        subarray.orientation.tiltDeg < 0 ||
        subarray.orientation.tiltDeg > 90
      ) {
        validations.push({
          id: "fixed-tilt",
          subarrayId: subarray.id,
          severity: "error",
          message: `${subarray.label}: a inclinação fixa deve ficar entre 0° e 90°.`,
        });
      }
      if (
        !Number.isFinite(subarray.orientation.azimuthDeg) ||
        subarray.orientation.azimuthDeg < 0 ||
        subarray.orientation.azimuthDeg >= 360
      ) {
        validations.push({
          id: "fixed-azimuth",
          subarrayId: subarray.id,
          severity: "error",
          message: `${subarray.label}: o azimute deve ficar entre 0° e menos de 360°.`,
        });
      }
    } else if (subarray.orientation.kind === "single-axis") {
      const orientation = subarray.orientation;
      if (
        !Number.isFinite(orientation.axisTiltDeg) ||
        !Number.isFinite(orientation.axisAzimuthDeg) ||
        orientation.axisTiltDeg < 0 ||
        orientation.axisTiltDeg > 90 ||
        orientation.axisAzimuthDeg < 0 ||
        orientation.axisAzimuthDeg >= 360
      ) {
        validations.push({
          id: "tracker-axis",
          subarrayId: subarray.id,
          severity: "error",
          message: `${subarray.label}: revise inclinação e azimute do eixo do tracker.`,
        });
      }
      if (
        !Number.isFinite(orientation.minRotationDeg) ||
        !Number.isFinite(orientation.maxRotationDeg) ||
        orientation.minRotationDeg < -90 ||
        orientation.maxRotationDeg > 90 ||
        orientation.minRotationDeg >= orientation.maxRotationDeg
      ) {
        validations.push({
          id: "tracker-rotation",
          subarrayId: subarray.id,
          severity: "error",
          message: `${subarray.label}: os limites do tracker devem ser crescentes e ficar entre -90° e 90°.`,
        });
      }
      if (
        !Number.isFinite(orientation.crossAxisTiltDeg) ||
        Math.abs(orientation.crossAxisTiltDeg) > 45
      ) {
        validations.push({
          id: "cross-axis-tilt",
          subarrayId: subarray.id,
          severity: "error",
          message: `${subarray.label}: a inclinação transversal deve ficar entre -45° e 45°.`,
        });
      }
      if (
        !Number.isFinite(orientation.nightStowAngleDeg) ||
        !Number.isFinite(orientation.windStowAngleDeg) ||
        !Number.isFinite(orientation.windStowSpeedMs) ||
        orientation.windStowSpeedMs < 0 ||
        orientation.nightStowAngleDeg < orientation.minRotationDeg ||
        orientation.nightStowAngleDeg > orientation.maxRotationDeg ||
        orientation.windStowAngleDeg < orientation.minRotationDeg ||
        orientation.windStowAngleDeg > orientation.maxRotationDeg
      ) {
        validations.push({
          id: "tracker-stow",
          subarrayId: subarray.id,
          severity: "error",
          message: `${subarray.label}: as posições de stow devem respeitar o curso mecânico e o limite de vento não pode ser negativo.`,
        });
      }
      if (!orientation.backtracking && gcr > 0.4) {
        validations.push({
          id: "tracker-without-backtracking",
          subarrayId: subarray.id,
          severity: "warning",
          message: `${subarray.label}: GCR alto sem backtracking pode elevar o sombreamento entre fileiras.`,
        });
      }
      if (
        subarray.bifacial.enabled &&
        (Math.abs(orientation.axisTiltDeg) > EPSILON ||
          Math.abs(orientation.crossAxisTiltDeg) > EPSILON)
      ) {
        validations.push({
          id: "bifacial-sloped-tracker",
          subarrayId: subarray.id,
          severity: "warning",
          message: `${subarray.label}: o infinite-sheds 2D bifacial assume terreno horizontal e fileiras sem varia\u00e7\u00e3o de altura ao longo do eixo.`,
        });
      }
    } else {
      const orientation = subarray.orientation;
      if (
        !Number.isFinite(orientation.minTiltDeg) ||
        !Number.isFinite(orientation.maxTiltDeg) ||
        orientation.minTiltDeg < 0 ||
        orientation.maxTiltDeg > 90 ||
        orientation.minTiltDeg >= orientation.maxTiltDeg
      ) {
        validations.push({ id: "dual-axis-tilt", subarrayId: subarray.id, severity: "error", message: `${subarray.label}: os limites de inclinação do tracker de dois eixos devem ser crescentes entre 0° e 90°.` });
      }
      if (
        !Number.isFinite(orientation.minAzimuthDeg) ||
        !Number.isFinite(orientation.maxAzimuthDeg) ||
        orientation.minAzimuthDeg < 0 ||
        orientation.maxAzimuthDeg >= 360 ||
        orientation.minAzimuthDeg >= orientation.maxAzimuthDeg
      ) {
        validations.push({ id: "dual-axis-azimuth", subarrayId: subarray.id, severity: "error", message: `${subarray.label}: os limites azimutais do tracker de dois eixos devem ser crescentes entre 0° e menos de 360°.` });
      }
      if (
        !Number.isFinite(orientation.windStowSpeedMs) || orientation.windStowSpeedMs < 0 ||
        orientation.nightStowTiltDeg < orientation.minTiltDeg || orientation.nightStowTiltDeg > orientation.maxTiltDeg ||
        orientation.windStowTiltDeg < orientation.minTiltDeg || orientation.windStowTiltDeg > orientation.maxTiltDeg ||
        orientation.nightStowAzimuthDeg < orientation.minAzimuthDeg || orientation.nightStowAzimuthDeg > orientation.maxAzimuthDeg ||
        orientation.windStowAzimuthDeg < orientation.minAzimuthDeg || orientation.windStowAzimuthDeg > orientation.maxAzimuthDeg
      ) {
        validations.push({ id: "dual-axis-stow", subarrayId: subarray.id, severity: "error", message: `${subarray.label}: as posições de descanso e segurança devem respeitar o curso mecânico dos dois eixos.` });
      }
      if (subarray.bifacial.enabled) {
        validations.push({ id: "dual-axis-bifacial", subarrayId: subarray.id, severity: "warning", message: `${subarray.label}: o bifacial infinite-sheds é uma aproximação conservadora para trackers de dois eixos e não representa bordas entre mesas.` });
      }
    }
    const maximumTilt =
      subarray.orientation.kind === "fixed"
        ? subarray.orientation.tiltDeg
        : subarray.orientation.kind === "single-axis"
          ? acosd(
            cosd(
              Math.max(
                Math.abs(subarray.orientation.minRotationDeg),
                Math.abs(subarray.orientation.maxRotationDeg),
              ),
            ) * cosd(subarray.orientation.axisTiltDeg),
          )
          : subarray.orientation.maxTiltDeg;
    const minimumEdgeHeight =
      rows.centerHeightM -
      (rows.collectorWidthM * Math.abs(Math.sin(toRadians(maximumTilt)))) / 2;
    if (!Number.isFinite(rows.centerHeightM) || minimumEdgeHeight <= 0) {
      validations.push({
        id: "row-clearance",
        subarrayId: subarray.id,
        severity: "error",
        message: `${subarray.label}: a altura não mantém o coletor acima do terreno em toda a rotação.`,
      });
    }
    const bifacial = subarray.bifacial;
    if (
      !Number.isFinite(bifacial.bifacialityFactor) ||
      bifacial.bifacialityFactor < 0 ||
      bifacial.bifacialityFactor > 1 ||
      bifacial.groundAlbedoMonthly.length !== 12 ||
      bifacial.groundAlbedoMonthly.some(
        (value) => !Number.isFinite(value) || value < 0 || value > 1,
      ) ||
      !Number.isFinite(bifacial.structureShadingPercent) ||
      bifacial.structureShadingPercent < 0 ||
      bifacial.structureShadingPercent > 100 ||
      !Number.isFinite(bifacial.structureTransparencyPercent) ||
      bifacial.structureTransparencyPercent < 0 ||
      bifacial.structureTransparencyPercent > 100 ||
      !Number.isFinite(bifacial.rearMismatchPercent) ||
      bifacial.rearMismatchPercent < 0 ||
      bifacial.rearMismatchPercent > 100 ||
      !Number.isFinite(bifacial.rearIamB0) ||
      bifacial.rearIamB0 < 0 ||
      bifacial.rearIamB0 > 1 ||
      !Number.isFinite(bifacial.rearSoilingPercent) ||
      bifacial.rearSoilingPercent < 0 ||
      bifacial.rearSoilingPercent > 100
      || bifacial.rearSoilingMonthlyPercent.length !== 12
      || bifacial.rearSoilingMonthlyPercent.some((value) => !Number.isFinite(value) || value < 0 || value > 100)
    ) {
      validations.push({
        id: "bifacial-parameters",
        subarrayId: subarray.id,
        severity: "error",
        message: `${subarray.label}: revise bifacialidade, albedo e perdas traseiras.`,
      });
    }
  }
  if (
    expectedElectrical &&
    plantTotalStrings(configuration) !== expectedElectrical.totalStrings
  ) {
    validations.push({
      id: "string-allocation",
      severity: "error",
      message: `Distribua exatamente ${expectedElectrical.totalStrings} strings entre os campos; ${plantTotalStrings(configuration)} estão atribuídas.`,
    });
  }
  if (
    expectedElectrical &&
    plantTotalInverters(configuration) !== expectedElectrical.inverterCount
  ) {
    validations.push({
      id: "inverter-allocation",
      severity: "error",
      message: `Distribua exatamente ${expectedElectrical.inverterCount} inversor(es) entre os campos; ${plantTotalInverters(configuration)} estão atribuídos.`,
    });
  }
  return validations;
}

function canonicalNumber(value: number) {
  return Number.isFinite(value) ? Number(value.toFixed(6)) : null;
}

function canonicalValue(value: unknown): unknown {
  if (typeof value === "number") return canonicalNumber(value);
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalValue(entry)]),
    );
  }
  return value;
}

function canonicalElectrical(configuration: ElectricalConfiguration) {
  return canonicalValue(configuration);
}

export function canonicalPlantConfiguration(configuration: PlantConfiguration) {
  return {
    schemaVersion: PLANT_CONFIGURATION_SCHEMA_VERSION,
    subarrays: [...configuration.subarrays]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((subarray) => ({
        id: subarray.id,
        electrical: canonicalElectrical(subarray.electrical),
        orientation:
          subarray.orientation.kind === "fixed"
            ? {
                kind: "fixed" as const,
                tiltDeg: canonicalNumber(subarray.orientation.tiltDeg),
                azimuthDeg: canonicalNumber(subarray.orientation.azimuthDeg),
                rows: canonicalValue(subarray.orientation.rows),
              }
            : subarray.orientation.kind === "single-axis"
              ? {
                kind: "single-axis" as const,
                axisTiltDeg: canonicalNumber(subarray.orientation.axisTiltDeg),
                axisAzimuthDeg: canonicalNumber(subarray.orientation.axisAzimuthDeg),
                minRotationDeg: canonicalNumber(
                  subarray.orientation.minRotationDeg,
                ),
                maxRotationDeg: canonicalNumber(
                  subarray.orientation.maxRotationDeg,
                ),
                backtracking: subarray.orientation.backtracking,
                crossAxisTiltDeg: canonicalNumber(
                  subarray.orientation.crossAxisTiltDeg,
                ),
                nightStowAngleDeg: canonicalNumber(
                  subarray.orientation.nightStowAngleDeg,
                ),
                windStowAngleDeg: canonicalNumber(
                  subarray.orientation.windStowAngleDeg,
                ),
                windStowSpeedMs: canonicalNumber(
                  subarray.orientation.windStowSpeedMs,
                ),
                rows: canonicalValue(subarray.orientation.rows),
              }
              : {
                  kind: "dual-axis" as const,
                  minTiltDeg: canonicalNumber(subarray.orientation.minTiltDeg),
                  maxTiltDeg: canonicalNumber(subarray.orientation.maxTiltDeg),
                  minAzimuthDeg: canonicalNumber(subarray.orientation.minAzimuthDeg),
                  maxAzimuthDeg: canonicalNumber(subarray.orientation.maxAzimuthDeg),
                  nightStowTiltDeg: canonicalNumber(subarray.orientation.nightStowTiltDeg),
                  nightStowAzimuthDeg: canonicalNumber(subarray.orientation.nightStowAzimuthDeg),
                  windStowTiltDeg: canonicalNumber(subarray.orientation.windStowTiltDeg),
                  windStowAzimuthDeg: canonicalNumber(subarray.orientation.windStowAzimuthDeg),
                  windStowSpeedMs: canonicalNumber(subarray.orientation.windStowSpeedMs),
                  rows: canonicalValue(subarray.orientation.rows),
                },
        bifacial: {
          enabled: subarray.bifacial.enabled,
          bifacialityFactor: canonicalNumber(
            subarray.bifacial.bifacialityFactor,
          ),
          groundAlbedoMonthly: subarray.bifacial.groundAlbedoMonthly.map(
            canonicalNumber,
          ),
          structureShadingPercent: canonicalNumber(
            subarray.bifacial.structureShadingPercent,
          ),
          structureTransparencyPercent: canonicalNumber(
            subarray.bifacial.structureTransparencyPercent,
          ),
          rearMismatchPercent: canonicalNumber(
            subarray.bifacial.rearMismatchPercent,
          ),
          rearIamB0: canonicalNumber(subarray.bifacial.rearIamB0),
          rearSoilingPercent: canonicalNumber(
            subarray.bifacial.rearSoilingPercent,
          ),
          rearSoilingMonthlyPercent:
            subarray.bifacial.rearSoilingMonthlyPercent.map(canonicalNumber),
        },
      })),
  };
}

export function plantConfigurationFingerprint(
  configuration: PlantConfiguration,
) {
  return JSON.stringify(canonicalPlantConfiguration(configuration));
}

/**
 * Cosseno de incidência com ângulos de bússola (N=0°, L=90°).
 * O primeiro argumento é zênite solar, não elevação.
 */
export function surfaceCosine(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  surfaceTiltDeg: number,
  surfaceAzimuthDeg: number,
) {
  const elevationDeg = 90 - solarZenithDeg;
  return Math.max(
    0,
    sind(elevationDeg) * cosd(surfaceTiltDeg) +
      cosd(elevationDeg) *
        sind(surfaceTiltDeg) *
        cosd(solarAzimuthDeg - surfaceAzimuthDeg),
  );
}

/**
 * Porta escalar do algoritmo `pvlib.tracking.singleaxis`, baseado no relatório
 * NREL/TP-5K00-76626. Azimutes usam bússola: 0° norte e 90° leste.
 */
export function calculateSingleAxisOrientation(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  configuration: SingleAxisOrientation,
): SingleAxisOrientationResult | null {
  const finiteInputs = [
    solarZenithDeg,
    solarAzimuthDeg,
    configuration.axisTiltDeg,
    configuration.axisAzimuthDeg,
    configuration.minRotationDeg,
    configuration.maxRotationDeg,
    configuration.crossAxisTiltDeg,
    configuration.rows.collectorWidthM,
    configuration.rows.pitchM,
  ].every((value) => Number.isFinite(value));
  if (
    !finiteInputs ||
    solarZenithDeg < 0 ||
    solarZenithDeg > 90 ||
    configuration.rows.collectorWidthM <= 0 ||
    configuration.rows.pitchM <= 0
  ) {
    return null;
  }
  const azimuth = normalizedAzimuth(solarAzimuthDeg);
  const x = sind(solarZenithDeg) * sind(azimuth);
  const y = sind(solarZenithDeg) * cosd(azimuth);
  const z = cosd(solarZenithDeg);
  const cosAxisAzimuth = cosd(configuration.axisAzimuthDeg);
  const sinAxisAzimuth = sind(configuration.axisAzimuthDeg);
  const cosAxisTilt = cosd(configuration.axisTiltDeg);
  const sinAxisTilt = sind(configuration.axisTiltDeg);
  const xp = x * cosAxisAzimuth - y * sinAxisAzimuth;
  const zp =
    x * sinAxisTilt * sinAxisAzimuth +
    y * sinAxisTilt * cosAxisAzimuth +
    z * cosAxisTilt;
  const idealThetaDeg = toDegrees(Math.atan2(xp, zp));
  let backtrackedThetaDeg = idealThetaDeg;
  if (configuration.backtracking) {
    const gcr =
      configuration.rows.collectorWidthM / configuration.rows.pitchM;
    const axesDistance =
      1 / (gcr * Math.max(EPSILON, cosd(configuration.crossAxisTiltDeg)));
    const temporary = Math.abs(
      axesDistance * cosd(idealThetaDeg - configuration.crossAxisTiltDeg),
    );
    if (temporary < 1) {
      const correction =
        -Math.sign(idealThetaDeg) * acosd(temporary);
      backtrackedThetaDeg += correction;
    }
  }
  const trackerThetaDeg = clamp(
    backtrackedThetaDeg,
    configuration.minRotationDeg,
    configuration.maxRotationDeg,
  );

  // Exact pvlib `calc_surface_orientation` reconstruction. The unit normal
  // is Rz(-axis_azimuth) Rx(-axis_tilt) Ry(theta) (0, 0, 1).
  const cA = cosd(-configuration.axisAzimuthDeg);
  const sA = sind(-configuration.axisAzimuthDeg);
  const cT = cosd(-configuration.axisTiltDeg);
  const sT = sind(-configuration.axisTiltDeg);
  const cTheta = cosd(trackerThetaDeg);
  const sTheta = sind(trackerThetaDeg);
  const normalEast = sA * sT * cTheta + cA * sTheta;
  const normalNorth = sA * sTheta - cA * sT * cTheta;
  const normalUp = cT * cTheta;
  const surfaceTiltDeg = acosd(normalUp);
  const surfaceAzimuthDeg = normalizedAzimuth(
    surfaceTiltDeg < EPSILON
      ? configuration.axisAzimuthDeg - 90
      : toDegrees(Math.atan2(normalEast, normalNorth)),
  );
  const signedCosAoi = clamp(
    normalEast * x + normalNorth * y + normalUp * z,
    -1,
    1,
  );
  return {
    operatingMode: "tracking",
    trackerThetaDeg,
    idealThetaDeg,
    backtrackedThetaDeg,
    backtrackingCorrectionDeg: backtrackedThetaDeg - idealThetaDeg,
    mechanicalClippingDeg: trackerThetaDeg - backtrackedThetaDeg,
    surfaceTiltDeg,
    surfaceAzimuthDeg,
    cosAoi: Math.max(0, signedCosAoi),
    aoiDeg: acosd(signedCosAoi),
  };
}

function forcedSingleAxisOrientation(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  configuration: SingleAxisOrientation,
  trackerThetaDeg: number,
  operatingMode: "night-stow" | "wind-stow",
): SingleAxisOrientationResult {
  const theta = clamp(
    trackerThetaDeg,
    configuration.minRotationDeg,
    configuration.maxRotationDeg,
  );
  const azimuth = normalizedAzimuth(solarAzimuthDeg);
  const sunEast = sind(solarZenithDeg) * sind(azimuth);
  const sunNorth = sind(solarZenithDeg) * cosd(azimuth);
  const sunUp = cosd(solarZenithDeg);
  const cA = cosd(-configuration.axisAzimuthDeg);
  const sA = sind(-configuration.axisAzimuthDeg);
  const cT = cosd(-configuration.axisTiltDeg);
  const sT = sind(-configuration.axisTiltDeg);
  const cTheta = cosd(theta);
  const sTheta = sind(theta);
  const normalEast = sA * sT * cTheta + cA * sTheta;
  const normalNorth = sA * sTheta - cA * sT * cTheta;
  const normalUp = cT * cTheta;
  const surfaceTiltDeg = acosd(normalUp);
  const surfaceAzimuthDeg = normalizedAzimuth(
    surfaceTiltDeg < EPSILON
      ? configuration.axisAzimuthDeg - 90
      : toDegrees(Math.atan2(normalEast, normalNorth)),
  );
  const signedCosAoi = clamp(
    normalEast * sunEast + normalNorth * sunNorth + normalUp * sunUp,
    -1,
    1,
  );
  return {
    operatingMode,
    trackerThetaDeg: theta,
    idealThetaDeg: theta,
    backtrackedThetaDeg: theta,
    backtrackingCorrectionDeg: 0,
    mechanicalClippingDeg: theta - trackerThetaDeg,
    surfaceTiltDeg,
    surfaceAzimuthDeg,
    cosAoi: Math.max(0, signedCosAoi),
    aoiDeg: acosd(signedCosAoi),
  };
}

/**
 * Resolve a estratégia operacional completa. Wind stow tem prioridade sobre
 * o descanso noturno porque representa a posição de segurança do equipamento.
 */
export function calculateSingleAxisOperatingOrientation(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  windSpeedMs: number,
  configuration: SingleAxisOrientation,
): SingleAxisOrientationResult | null {
  if (
    !Number.isFinite(solarZenithDeg) ||
    !Number.isFinite(solarAzimuthDeg) ||
    !Number.isFinite(windSpeedMs)
  ) {
    return null;
  }
  if (
    configuration.windStowSpeedMs > 0 &&
    windSpeedMs >= configuration.windStowSpeedMs
  ) {
    return forcedSingleAxisOrientation(
      solarZenithDeg,
      solarAzimuthDeg,
      configuration,
      configuration.windStowAngleDeg,
      "wind-stow",
    );
  }
  if (solarZenithDeg > 90) {
    return forcedSingleAxisOrientation(
      solarZenithDeg,
      solarAzimuthDeg,
      configuration,
      configuration.nightStowAngleDeg,
      "night-stow",
    );
  }
  return calculateSingleAxisOrientation(
    solarZenithDeg,
    solarAzimuthDeg,
    configuration,
  );
}

/** Tracker de dois eixos com rastreamento normal ao Sol e limites mecânicos explícitos. */
export function calculateDualAxisOperatingOrientation(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  windSpeedMs: number,
  configuration: DualAxisOrientation,
): DualAxisOrientationResult | null {
  if (![solarZenithDeg, solarAzimuthDeg, windSpeedMs].every(Number.isFinite)) return null;
  const idealTiltDeg = clamp(solarZenithDeg, 0, 90);
  const idealAzimuthDeg = normalizedAzimuth(solarAzimuthDeg);
  let operatingMode: DualAxisOrientationResult["operatingMode"] = "tracking";
  let surfaceTiltDeg = clamp(idealTiltDeg, configuration.minTiltDeg, configuration.maxTiltDeg);
  let surfaceAzimuthDeg = clamp(idealAzimuthDeg, configuration.minAzimuthDeg, configuration.maxAzimuthDeg);
  if (configuration.windStowSpeedMs > 0 && windSpeedMs >= configuration.windStowSpeedMs) {
    operatingMode = "wind-stow";
    surfaceTiltDeg = configuration.windStowTiltDeg;
    surfaceAzimuthDeg = configuration.windStowAzimuthDeg;
  } else if (solarZenithDeg > 90) {
    operatingMode = "night-stow";
    surfaceTiltDeg = configuration.nightStowTiltDeg;
    surfaceAzimuthDeg = configuration.nightStowAzimuthDeg;
  }
  const signedCosAoi = signedSurfaceCosine(
    solarZenithDeg,
    solarAzimuthDeg,
    surfaceTiltDeg,
    surfaceAzimuthDeg,
  );
  const azimuthClipping = circularDifference(idealAzimuthDeg, surfaceAzimuthDeg);
  return {
    operatingMode,
    surfaceTiltDeg,
    surfaceAzimuthDeg,
    idealTiltDeg,
    idealAzimuthDeg,
    mechanicalClippingDeg: Math.hypot(idealTiltDeg - surfaceTiltDeg, azimuthClipping),
    cosAoi: Math.max(0, signedCosAoi),
    aoiDeg: acosd(signedCosAoi),
  };
}

function tand(value: number) {
  return Math.tan(toRadians(value));
}

function signedSurfaceCosine(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  surfaceTiltDeg: number,
  surfaceAzimuthDeg: number,
) {
  return (
    cosd(solarZenithDeg) * cosd(surfaceTiltDeg) +
    sind(solarZenithDeg) *
      sind(surfaceTiltDeg) *
      cosd(solarAzimuthDeg - surfaceAzimuthDeg)
  );
}

function solarProjectionTangent(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  surfaceAzimuthDeg: number,
) {
  return (
    cosd(solarAzimuthDeg - surfaceAzimuthDeg) * tand(solarZenithDeg)
  );
}

/** pvlib `infinite_sheds._shaded_fraction`, Mikofski et al. Eq. 14. */
function rowShadedFraction(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  surfaceTiltDeg: number,
  surfaceAzimuthDeg: number,
  gcr: number,
) {
  const cosine = signedSurfaceCosine(
    solarZenithDeg,
    solarAzimuthDeg,
    surfaceTiltDeg,
    surfaceAzimuthDeg,
  );
  if (cosine <= 0) return 1;
  const tanPhi = solarProjectionTangent(
    solarZenithDeg,
    solarAzimuthDeg,
    surfaceAzimuthDeg,
  );
  const shadowLength =
    gcr * (sind(surfaceTiltDeg) * tanPhi + cosd(surfaceTiltDeg));
  return shadowLength > 1
    ? clamp(1 - 1 / shadowLength, 0, 1)
    : 0;
}

/** pvlib `bifacial.utils._unshaded_ground_fraction`, with its 87 degree cap. */
function groundUnshadedFraction(
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  surfaceTiltDeg: number,
  surfaceAzimuthDeg: number,
  gcr: number,
) {
  if (solarZenithDeg > 87) return 0;
  const tanPhi = solarProjectionTangent(
    solarZenithDeg,
    solarAzimuthDeg,
    surfaceAzimuthDeg,
  );
  return 1 - Math.min(
    1,
    gcr *
      Math.abs(
        cosd(surfaceTiltDeg) + sind(surfaceTiltDeg) * tanPhi,
      ),
  );
}

function rowSkyViewFactor(surfaceTiltDeg: number, gcr: number) {
  const inverseGcr = 1 / gcr;
  const lowerDistance = Math.sqrt(
    inverseGcr ** 2 -
      2 * inverseGcr * cosd(surfaceTiltDeg) +
      1,
  );
  const upperDistance = inverseGcr;
  return clamp(0.5 * (1 + upperDistance - lowerDistance), 0, 1);
}

function rowGroundViewFactor(surfaceTiltDeg: number, gcr: number) {
  const inverseGcr = 1 / gcr;
  const lowerDistance = inverseGcr;
  const upperDistance = Math.sqrt(
    inverseGcr ** 2 +
      2 * inverseGcr * cosd(surfaceTiltDeg) +
      1,
  );
  return clamp(0.5 * (1 - (upperDistance - lowerDistance)), 0, 1);
}

/** Scalar port of pvlib `vf_ground_sky_2d`. */
function groundSkyViewFactorAtPoint(
  rotationDeg: number,
  gcr: number,
  xFraction: number,
  pitchM: number,
  centerHeightM: number,
  maxRows: number,
) {
  const halfWidthM = (gcr * pitchM) / 2;
  const verticalOffsetM = halfWidthM * sind(rotationDeg);
  const horizontalOffsetM = halfWidthM * cosd(rotationDeg);
  const rowAngles: Array<{ lower: number; upper: number }> = [];
  for (let row = -maxRows; row <= maxRows; row += 1) {
    const distanceToCenterM = (row - xFraction) * pitchM;
    const first = Math.atan2(
      centerHeightM + verticalOffsetM,
      distanceToCenterM + horizontalOffsetM,
    );
    const second = Math.atan2(
      centerHeightM - verticalOffsetM,
      distanceToCenterM - horizontalOffsetM,
    );
    rowAngles.push({
      lower: Math.min(first, second),
      upper: Math.max(first, second),
    });
  }
  let viewFactor = 0;
  for (let index = 0; index < rowAngles.length - 1; index += 1) {
    const visibleInterval =
      Math.cos(rowAngles[index + 1].upper) -
      Math.cos(rowAngles[index].lower);
    viewFactor += Math.max(0, visibleInterval) / 2;
  }
  return clamp(viewFactor, 0, 1);
}

/** Scalar trapezoidal port of pvlib `vf_ground_sky_2d_integ`. */
function integratedGroundSkyViewFactor(
  surfaceTiltDeg: number,
  gcr: number,
  rows: RegularRowGeometry,
  samples: number,
) {
  const pointCount = Math.max(2, Math.min(1000, Math.round(samples)));
  const maxRows = Math.min(
    MAX_INFINITE_SHEDS_NEIGHBOR_ROWS,
    Math.max(
      1,
      Math.ceil(
        Math.max(0, rows.centerHeightM) /
          (rows.pitchM * tand(5)),
      ),
    ),
  );
  const step = 1 / (pointCount - 1);
  let previous = groundSkyViewFactorAtPoint(
    surfaceTiltDeg,
    gcr,
    0,
    rows.pitchM,
    rows.centerHeightM,
    maxRows,
  );
  let integral = 0;
  for (let index = 1; index < pointCount; index += 1) {
    const current = groundSkyViewFactorAtPoint(
      surfaceTiltDeg,
      gcr,
      index * step,
      rows.pitchM,
      rows.centerHeightM,
      maxRows,
    );
    integral += ((previous + current) * step) / 2;
    previous = current;
  }
  return clamp(integral, 0, 1);
}

export function calculateInfiniteShedsViewFactors(
  surfaceTiltDeg: number,
  rows: RegularRowGeometry,
  samples = 100,
) {
  const frontTiltDeg = clamp(finiteOr(surfaceTiltDeg, 0), 0, 180);
  const rearTiltDeg = 180 - frontTiltDeg;
  const rawGcr = rows.collectorWidthM / rows.pitchM;
  const gcr = clamp(finiteOr(rawGcr, EPSILON), EPSILON, 1);
  return {
    frontSky: rowSkyViewFactor(frontTiltDeg, gcr),
    frontGround: rowGroundViewFactor(frontTiltDeg, gcr),
    rearSky: rowSkyViewFactor(rearTiltDeg, gcr),
    rearGround: rowGroundViewFactor(rearTiltDeg, gcr),
    groundSky: integratedGroundSkyViewFactor(
      frontTiltDeg,
      gcr,
      rows,
      finiteOr(samples, 100),
    ),
  };
}

export function calculateInfiniteShedsIrradiance(input: {
  surfaceTiltDeg: number;
  surfaceAzimuthDeg: number;
  solarZenithDeg: number;
  solarAzimuthDeg: number;
  ghiWm2: number;
  dhiWm2: number;
  dniWm2: number;
  rows: RegularRowGeometry;
  albedo: number;
  frontIamFactor?: number;
  rearIamFactor?: number;
  samples?: number;
}): InfiniteShedsIrradiance {
  const surfaceTiltDeg = clamp(finiteOr(input.surfaceTiltDeg, 0), 0, 180);
  const surfaceAzimuthDeg = normalizedAzimuth(
    finiteOr(input.surfaceAzimuthDeg, 0),
  );
  const rearTiltDeg = 180 - surfaceTiltDeg;
  const rearAzimuthDeg = normalizedAzimuth(surfaceAzimuthDeg + 180);
  const rawGcr = input.rows.collectorWidthM / input.rows.pitchM;
  const gcr = clamp(finiteOr(rawGcr, EPSILON), EPSILON, 1);
  const viewFactors = calculateInfiniteShedsViewFactors(
    surfaceTiltDeg,
    input.rows,
    input.samples,
  );
  const unshadedGround = groundUnshadedFraction(
    input.solarZenithDeg,
    input.solarAzimuthDeg,
    surfaceTiltDeg,
    surfaceAzimuthDeg,
    gcr,
  );
  const frontShadedFraction = rowShadedFraction(
    input.solarZenithDeg,
    input.solarAzimuthDeg,
    surfaceTiltDeg,
    surfaceAzimuthDeg,
    gcr,
  );
  const rearShadedFraction = rowShadedFraction(
    input.solarZenithDeg,
    input.solarAzimuthDeg,
    rearTiltDeg,
    rearAzimuthDeg,
    gcr,
  );
  const frontCosine = Math.max(
    0,
    signedSurfaceCosine(
      input.solarZenithDeg,
      input.solarAzimuthDeg,
      surfaceTiltDeg,
      surfaceAzimuthDeg,
    ),
  );
  const rearCosine = Math.max(
    0,
    signedSurfaceCosine(
      input.solarZenithDeg,
      input.solarAzimuthDeg,
      rearTiltDeg,
      rearAzimuthDeg,
    ),
  );
  const frontIam = clamp(finiteOr(input.frontIamFactor, 1), 0, 1);
  const rearIam = clamp(finiteOr(input.rearIamFactor, 1), 0, 1);
  const ghiWm2 = Math.max(0, finiteOr(input.ghiWm2, 0));
  const dhiWm2 = Math.max(0, finiteOr(input.dhiWm2, 0));
  const dniWm2 = Math.max(0, finiteOr(input.dniWm2, 0));
  const groundIrradiance = clamp(finiteOr(input.albedo, 0), 0, 1) *
    (unshadedGround * Math.max(0, ghiWm2 - dhiWm2) +
      viewFactors.groundSky * dhiWm2);
  const front: InfiniteShedsComponent = {
    directWm2:
      dniWm2 *
      frontCosine *
      (1 - frontShadedFraction) *
      frontIam,
    skyDiffuseWm2: dhiWm2 * viewFactors.frontSky,
    groundDiffuseWm2: groundIrradiance * viewFactors.frontGround,
    globalWm2: 0,
    shadedFraction: frontShadedFraction,
  };
  front.globalWm2 =
    front.directWm2 + front.skyDiffuseWm2 + front.groundDiffuseWm2;
  const rear: InfiniteShedsComponent = {
    directWm2:
      dniWm2 *
      rearCosine *
      (1 - rearShadedFraction) *
      rearIam,
    skyDiffuseWm2: dhiWm2 * viewFactors.rearSky,
    groundDiffuseWm2: groundIrradiance * viewFactors.rearGround,
    globalWm2: 0,
    shadedFraction: rearShadedFraction,
  };
  rear.globalWm2 =
    rear.directWm2 + rear.skyDiffuseWm2 + rear.groundDiffuseWm2;
  return {
    modelVersion: BIFACIAL_MODEL_VERSION,
    front,
    rear,
    groundUnshadedFraction: unshadedGround,
    viewFactors,
  };
}

export function combineBifacialEffectiveIrradiance(
  frontEffectiveWm2: number,
  rearEffectiveWm2: number,
  configuration: BifacialConfiguration,
  month = 1,
): BifacialEffectiveIrradiance {
  const frontContributionWm2 = Math.max(0, finiteOr(frontEffectiveWm2, 0));
  const rearIncidentWm2 = configuration.enabled
    ? Math.max(0, finiteOr(rearEffectiveWm2, 0))
    : 0;
  const structureLossFraction =
    (clamp(finiteOr(configuration.structureShadingPercent, 0), 0, 100) / 100) *
    (1 - clamp(finiteOr(configuration.structureTransparencyPercent, 0), 0, 100) / 100);
  const bifacialityFactor = clamp(
    finiteOr(configuration.bifacialityFactor, 0),
    0,
    1,
  );
  const rearStructureLossWm2 = rearIncidentWm2 * structureLossFraction;
  const rearAfterStructureWm2 = rearIncidentWm2 - rearStructureLossWm2;
  const rearSoilingPercent = Array.isArray(configuration.rearSoilingMonthlyPercent)
    ? finiteOr(configuration.rearSoilingMonthlyPercent[clamp(Math.round(month), 1, 12) - 1], finiteOr(configuration.rearSoilingPercent, 0))
    : finiteOr(configuration.rearSoilingPercent, 0);
  const rearSoilingLossWm2 =
    rearAfterStructureWm2 * clamp(rearSoilingPercent, 0, 100) / 100;
  const rearAfterSoilingWm2 = rearAfterStructureWm2 - rearSoilingLossWm2;
  const rearStructureEquivalentLossWm2 =
    rearStructureLossWm2 * bifacialityFactor;
  const rearBifacialContributionBeforeMismatch =
    rearAfterSoilingWm2 * bifacialityFactor;
  const afterMismatch =
    rearBifacialContributionBeforeMismatch *
    (1 -
      clamp(finiteOr(configuration.rearMismatchPercent, 0), 0, 100) / 100);
  return {
    effectiveWm2: frontContributionWm2 + afterMismatch,
    frontContributionWm2,
    rearIncidentWm2,
    rearBifacialContributionWm2: afterMismatch,
    rearStructureLossWm2,
    rearStructureEquivalentLossWm2,
    rearSoilingLossWm2,
    rearMismatchLossWm2:
      rearBifacialContributionBeforeMismatch - afterMismatch,
  };
}

export function primaryFixedOrientation(
  configuration: PlantConfiguration,
) {
  const first = configuration.subarrays[0]?.orientation;
  return first?.kind === "fixed" ? first : null;
}

export function orientationsEquivalent(
  left: PvOrientation,
  right: PvOrientation,
) {
  if (left.kind !== right.kind) return false;
  if (left.kind === "fixed" && right.kind === "fixed") {
    return (
      Math.abs(left.tiltDeg - right.tiltDeg) < 0.001 &&
      circularDifference(left.azimuthDeg, right.azimuthDeg) < 0.001
    );
  }
  if (left.kind === "single-axis" && right.kind === "single-axis") {
    return (
      Math.abs(left.axisTiltDeg - right.axisTiltDeg) < 0.001 &&
      circularDifference(left.axisAzimuthDeg, right.axisAzimuthDeg) < 0.001 &&
      Math.abs(left.minRotationDeg - right.minRotationDeg) < 0.001 &&
      Math.abs(left.maxRotationDeg - right.maxRotationDeg) < 0.001 &&
      left.backtracking === right.backtracking &&
      Math.abs(left.crossAxisTiltDeg - right.crossAxisTiltDeg) < 0.001
    );
  }
  if (left.kind === "dual-axis" && right.kind === "dual-axis") {
    return (
      Math.abs(left.minTiltDeg - right.minTiltDeg) < 0.001 &&
      Math.abs(left.maxTiltDeg - right.maxTiltDeg) < 0.001 &&
      circularDifference(left.minAzimuthDeg, right.minAzimuthDeg) < 0.001 &&
      circularDifference(left.maxAzimuthDeg, right.maxAzimuthDeg) < 0.001 &&
      Math.abs(left.windStowSpeedMs - right.windStowSpeedMs) < 0.001
    );
  }
  return false;
}
