export type BatteryTechnology = "lead-acid" | "lithium-ion";

/**
 * Calcula o dano de fadiga (como fração da vida útil perdida) para um ciclo com a profundidade (DoD) informada.
 * Utiliza o modelo exponencial derivado da Curva de Wöhler (LifeCycle = A * DoD^-k).
 * 
 * @param dod Depth of Discharge do ciclo (0.0 a 1.0)
 * @param technology Tecnologia eletroquímica
 * @param nominalCycleLife100 Vida útil nominal em ciclos completos a 100% de DoD
 * @returns Dano como fração (ex: 0.0005 significa que este ciclo consumiu 0.05% da vida da bateria)
 */
export function calculateElectrochemicalFatigue(
  dod: number,
  technology: BatteryTechnology | undefined,
  nominalCycleLife100: number
): number {
  if (dod <= 0) return 0;
  
  // k é o expoente de Wöhler. 
  // k > 1 significa que descargas parciais são muito menos prejudiciais que descargas profundas.
  let k = 1.0; // Linear genérico
  if (technology === "lithium-ion") {
    k = 1.6; // Ex: 100% DoD = 6000 ciclos; 50% DoD ~ 18000 ciclos (e não 12000 linear)
  } else if (technology === "lead-acid") {
    k = 2.5; // Chumbo sofre muito mais com descargas profundas. 50% DoD rende muito mais do que o dobro do que 100%.
  }

  // Número de ciclos esperados nessa profundidade de descarga
  const expectedCyclesAtDod = nominalCycleLife100 * Math.pow(dod, -k);
  
  // O dano desse ciclo é 1 sobre a quantidade de ciclos que ele aguentaria
  return 1 / expectedCyclesAtDod;
}
