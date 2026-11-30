// Módulo de Análise Estatística e Incertezas (P50, P75, P90)

/**
 * Retorna o fator Z da distribuição normal padrão para um dado percentil de excedência.
 * Excedência (Exceedance Probability) = Probabilidade de o valor real ser MAIOR que o valor calculado.
 * 
 * P50: 50% de chance de exceder (Z = 0)
 * P75: 75% de chance de exceder (Z = -0.67449)
 * P90: 90% de chance de exceder (Z = -1.28155)
 * P95: 95% de chance de exceder (Z = -1.64485)
 * P99: 99% de chance de exceder (Z = -2.32635)
 */
export function getExceedanceZScore(p: 50 | 75 | 90 | 95 | 99): number {
  switch (p) {
    case 50: return 0;
    case 75: return -0.67449;
    case 90: return -1.28155;
    case 95: return -1.64485;
    case 99: return -2.32635;
    default: return 0;
  }
}

/**
 * Calcula o valor de energia para um dado cenário P (Ex: P90),
 * considerando a energia média (P50) e a incerteza total (desvio padrão).
 * 
 * @param energyP50 Energia esperada (média)
 * @param uncertaintyPercent Incerteza total combinada (em % da média, e.g., 5.0 para 5%)
 * @param p Cenário desejado (50, 75, 90, 95, 99)
 */
export function calculateEnergyScenario(energyP50: number, uncertaintyPercent: number, p: 50 | 75 | 90 | 95 | 99): number {
  const z = getExceedanceZScore(p);
  const sigma = energyP50 * (uncertaintyPercent / 100);
  return energyP50 + z * sigma;
}
