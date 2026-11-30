import type { NearShadingSceneConfiguration } from "./shading";
import { resolveModule } from "./electrical.ts";
import type { PlantConfiguration } from "./plant";

/** Resistividade do Cobre (Ohm * mm^2 / m) estimada para ~50°C. */
export const COPPER_RESISTIVITY_OHM_MM2_PER_M = 0.0196;

export type CableLayoutResult = {
  daisyChainMeters: number;
  trunkMeters: number;
  totalMeters: number;
  resistanceOhm: number;
  nominalPowerKw: number;
  ohmicLossStcKw: number;
  ohmicLossStcPercent: number;
};

function degToRad(degrees: number) {
  return degrees * (Math.PI / 180);
}

export function calculateDcWiringLosses(
  scene: NearShadingSceneConfiguration,
  plant: PlantConfiguration,
  crossSectionSqMm: number = 4,
): CableLayoutResult {
  if (!Number.isFinite(crossSectionSqMm) || crossSectionSqMm <= 0) {
    throw new RangeError("A seção do cabo CC deve ser um número maior que zero.");
  }

  const inverterEastM = scene.inverterPositionM?.eastM ?? 0;
  const inverterNorthM = scene.inverterPositionM?.northM ?? 0;
  let totalDaisyChainMeters = 0;
  let totalTrunkMeters = 0;
  let nominalPowerW = 0;
  let ohmicLossStcW = 0;

  for (const subarray of plant.subarrays) {
    const field = scene.pvFields.find(
      (candidate) => candidate.subarrayId === subarray.id,
    );
    if (!field) {
      throw new Error(
        `${subarray.label}: o campo não está vinculado à geometria de cabeamento CC.`,
      );
    }

    const rows = Math.max(1, Math.round(field.rows));
    const modulesPerRow = Math.max(1, Math.round(field.modulesPerRow));
    const moduleWidth = field.moduleWidthM;
    const moduleGap = field.moduleGapM;
    const totalWidth =
      modulesPerRow * moduleWidth +
      Math.max(0, modulesPerRow - 1) * moduleGap;
    const azimuthRad = degToRad(field.azimuthDeg);
    const facingDirX = Math.sin(azimuthRad);
    const facingDirY = Math.cos(azimuthRad);
    const baselineDirX = Math.cos(azimuthRad);
    const baselineDirY = -Math.sin(azimuthRad);
    let fieldDaisyChainMeters = 0;
    let fieldTrunkMeters = 0;

    for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
      // A origem ENU representa o centro do campo. Esta é a mesma convenção
      // usada pelo ray casting e pela visualização 3D.
      const rowOffset = ((rows - 1) / 2 - rowIndex) * field.rowPitchM;
      const rowCenterEnuX = field.originEastM + facingDirX * rowOffset;
      const rowCenterEnuY = field.originNorthM + facingDirY * rowOffset;

      fieldDaisyChainMeters +=
        Math.max(0, modulesPerRow - 1) * (moduleWidth + moduleGap);

      // Um condutor sai de cada extremo da string até o inversor.
      const firstModuleLocalX = -totalWidth / 2 + moduleWidth / 2;
      const lastModuleLocalX = totalWidth / 2 - moduleWidth / 2;
      const end1X = rowCenterEnuX + firstModuleLocalX * baselineDirX;
      const end1Y = rowCenterEnuY + firstModuleLocalX * baselineDirY;
      const end2X = rowCenterEnuX + lastModuleLocalX * baselineDirX;
      const end2Y = rowCenterEnuY + lastModuleLocalX * baselineDirY;

      fieldTrunkMeters +=
        Math.hypot(end1X - inverterEastM, end1Y - inverterNorthM) +
        Math.hypot(end2X - inverterEastM, end2Y - inverterNorthM);
    }

    const fieldTotalMeters = fieldDaisyChainMeters + fieldTrunkMeters;
    const fieldResistanceOhm =
      (COPPER_RESISTIVITY_OHM_MM2_PER_M * fieldTotalMeters) /
      crossSectionSqMm;
    const moduleSpec = resolveModule(subarray.electrical);

    totalDaisyChainMeters += fieldDaisyChainMeters;
    totalTrunkMeters += fieldTrunkMeters;
    nominalPowerW +=
      subarray.electrical.modulesPerString *
      subarray.electrical.totalStrings *
      moduleSpec.pmaxW;
    // Cada string conduz Imp. Somar I²R por campo permite combinar módulos
    // diferentes sem fabricar uma corrente equivalente para a planta inteira.
    ohmicLossStcW += moduleSpec.impA ** 2 * fieldResistanceOhm;
  }

  const totalMeters = totalDaisyChainMeters + totalTrunkMeters;
  const resistanceOhm =
    (COPPER_RESISTIVITY_OHM_MM2_PER_M * totalMeters) / crossSectionSqMm;
  const ohmicLossStcPercent =
    nominalPowerW > 0 ? (ohmicLossStcW / nominalPowerW) * 100 : 0;

  return {
    daisyChainMeters: totalDaisyChainMeters,
    trunkMeters: totalTrunkMeters,
    totalMeters,
    resistanceOhm,
    nominalPowerKw: nominalPowerW / 1000,
    ohmicLossStcKw: ohmicLossStcW / 1000,
    ohmicLossStcPercent,
  };
}
