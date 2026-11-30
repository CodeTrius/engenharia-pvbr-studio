import {
  buildTerrainFromPoints,
  type TerrainParseResult,
  type TerrainVertex,
} from "./terrain.ts";

export const SCENE_LIDAR_PARSER_VERSION = "PVBR LiDAR 0.2";

/**
 * Leitura de nuvem de pontos XYZ sem cabeçalho.
 *
 * A lacuna que este módulo preenche é estreita e vale nomear: `parseTerrainCsv`
 * já lê terreno tabular, mas EXIGE um cabeçalho East/North/Elevation. Um
 * arquivo XYZ de levantamento vem sem cabeçalho nenhum, três números por linha
 * separados por espaço. É só isso que muda; a malha é a mesma.
 *
 * Por isso a triangulação é delegada a `buildTerrainFromPoints`, a mesma de
 * `parseTerrainCsv` e `parseTerrainKml`. A versão 0.1 montava um terreno
 * próprio com campos que `SceneTerrain` não tem — `id`, `perimeter`,
 * `elevationSamples`, `exclusions` — e o comentário dizia "no mundo real
 * rodaria uma Triangulação de Delaunay, aqui faremos um mock". Rodava-se de
 * fato nenhuma: o resultado não era um `SceneTerrain` válido.
 *
 * A 0.1 também não conseguia ler arquivo algum. As expressões regulares
 * estavam com escape duplo — `/\r?\n/` fora escrito como `/\\r?\\n/`, que casa
 * o TEXTO literal "\r\n" e não a quebra de linha. O `split` devolvia o arquivo
 * inteiro como uma linha só, e o separador `/[\\s,;]+/` procurava barra
 * invertida em vez de espaço. É o mesmo artefato de codemod que já apareceu em
 * `grid-access-studio.tsx` e no `simulation.ts`.
 */
export function parseXyzPointCloud(
  text: string,
  options: { label?: string } = {},
): TerrainParseResult {
  const errors: string[] = [];
  const label = options.label ?? "nuvem LiDAR";

  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const points: TerrainVertex[] = [];
  let ignoredLines = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;

    const parts = line.split(/[\s,;]+/);
    if (parts.length < 3) {
      ignoredLines += 1;
      continue;
    }
    const eastM = Number(parts[0]);
    const northM = Number(parts[1]);
    const elevationM = Number(parts[2]);
    if (
      !Number.isFinite(eastM) ||
      !Number.isFinite(northM) ||
      !Number.isFinite(elevationM)
    ) {
      // A primeira linha costuma ser cabeçalho num arquivo exportado por
      // engano; ignorá-la em silêncio esconderia um arquivo inteiro ilegível,
      // então cada linha recusada é contada e o total sai no aviso.
      ignoredLines += 1;
      continue;
    }
    points.push({ eastM, northM, elevationM });
  }

  if (points.length < 3) {
    errors.push(
      `A nuvem trouxe ${points.length} ponto(s) legível(is); a triangulação exige ao menos 3.` +
        (ignoredLines > 0
          ? ` ${ignoredLines} linha(s) foram ignoradas por não trazerem três números.`
          : ""),
    );
    return { terrain: null, errors, warnings: [] };
  }

  const result = buildTerrainFromPoints(points, label, text);
  if (ignoredLines > 0) {
    result.warnings.push(
      `${ignoredLines} linha(s) ignoradas por não trazerem três números.`,
    );
  }
  return result;
}
