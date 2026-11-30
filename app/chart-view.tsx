"use client";

import type { ChartData, ChartSeries } from "./chart-library";

/**
 * Desenho dos gráficos do catálogo.
 *
 * A divisão de responsabilidade é a mesma do resto do programa: `chart-library`
 * decide o que o gráfico É — séries, eixos, unidades — e este arquivo só o
 * desenha. Nenhum número é calculado aqui. Se um valor parece errado na tela,
 * ele está errado no catálogo ou no motor, nunca no traçado.
 *
 * O SVG é inline e usa as variáveis de cor da folha de estilo, então o gráfico
 * acompanha o tema sem duplicar paleta.
 */

const SERIES_COLORS = [
  "var(--teal)",
  "var(--blue)",
  "var(--amber)",
  "var(--red)",
  "var(--ink-600)",
];

const PLOT_WIDTH = 720;
const PLOT_HEIGHT = 300;
const MARGIN = { top: 14, right: 18, bottom: 44, left: 66 };
const INNER_WIDTH = PLOT_WIDTH - MARGIN.left - MARGIN.right;
const INNER_HEIGHT = PLOT_HEIGHT - MARGIN.top - MARGIN.bottom;

/** Altura de cada linha do diagrama de perdas, que cresce com o nº de etapas. */
const WATERFALL_ROW_HEIGHT = 26;
const WATERFALL_LABEL_WIDTH = 230;

function formatValue(value: number) {
  const magnitude = Math.abs(value);
  const digits = magnitude >= 1000 ? 0 : magnitude >= 10 ? 1 : 2;
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

/** Passos redondos: 1, 2 ou 5 vezes uma potência de dez. */
function niceTicks(minimum: number, maximum: number, target = 5) {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) return [];
  if (minimum === maximum) return [minimum];
  const rawStep = (maximum - minimum) / target;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const step =
    (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) *
    magnitude;
  const ticks: number[] = [];
  const first = Math.ceil(minimum / step) * step;
  for (let value = first; value <= maximum + step * 1e-9; value += step) {
    // Zeros com resíduo de ponto flutuante virariam "-0" no eixo.
    ticks.push(Math.abs(value) < step * 1e-9 ? 0 : value);
  }
  return ticks;
}

function axisTitle(label: string, unit: string) {
  return unit ? `${label} (${unit})` : label;
}

type Domain = { minimum: number; maximum: number };

function valueDomain(series: ChartSeries[], includeZero: boolean): Domain {
  const values = series.flatMap((entry) => entry.points.map((point) => point.y));
  if (values.length === 0) return { minimum: 0, maximum: 1 };
  let minimum = Math.min(...values);
  let maximum = Math.max(...values);
  if (includeZero) {
    minimum = Math.min(0, minimum);
    maximum = Math.max(0, maximum);
  }
  if (minimum === maximum) {
    // Série constante: sem folga o traço encostaria na borda e sumiria.
    const padding = Math.abs(maximum) > 0 ? Math.abs(maximum) * 0.1 : 1;
    return { minimum: minimum - padding, maximum: maximum + padding };
  }
  const padding = (maximum - minimum) * 0.06;
  return {
    minimum: includeZero && minimum === 0 ? 0 : minimum - padding,
    maximum: maximum + padding,
  };
}

function horizontalDomain(series: ChartSeries[]): Domain {
  const values = series.flatMap((entry) => entry.points.map((point) => point.x));
  if (values.length === 0) return { minimum: 0, maximum: 1 };
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  if (minimum === maximum) return { minimum: minimum - 1, maximum: maximum + 1 };
  const padding = (maximum - minimum) * 0.04;
  return { minimum: minimum - padding, maximum: maximum + padding };
}

const scaler = (domain: Domain, size: number, invert: boolean) => (value: number) => {
  const span = domain.maximum - domain.minimum || 1;
  const ratio = (value - domain.minimum) / span;
  return invert ? size - ratio * size : ratio * size;
};

function Grid({
  ticks,
  toY,
  unit,
}: {
  ticks: number[];
  toY: (value: number) => number;
  unit: string;
}) {
  return (
    <g>
      {ticks.map((tick) => {
        const y = MARGIN.top + toY(tick);
        return (
          <g key={tick}>
            <line
              x1={MARGIN.left}
              x2={MARGIN.left + INNER_WIDTH}
              y1={y}
              y2={y}
              stroke={tick === 0 ? "var(--ink-300)" : "var(--ink-200)"}
              strokeWidth={tick === 0 ? 1.2 : 1}
            />
            <text
              x={MARGIN.left - 8}
              y={y + 3.5}
              textAnchor="end"
              fontSize="10.5"
              fill="var(--ink-600)"
            >
              {formatValue(tick)}
            </text>
          </g>
        );
      })}
      <text
        transform={`translate(13 ${MARGIN.top + INNER_HEIGHT / 2}) rotate(-90)`}
        textAnchor="middle"
        fontSize="11"
        fill="var(--ink-700)"
      >
        {unit}
      </text>
    </g>
  );
}

function CategoryAxis({ labels }: { labels: string[] }) {
  const band = INNER_WIDTH / Math.max(1, labels.length);
  return (
    <g>
      {labels.map((label, index) => (
        <text
          key={`${label}-${index}`}
          x={MARGIN.left + band * (index + 0.5)}
          y={MARGIN.top + INNER_HEIGHT + 16}
          textAnchor="middle"
          fontSize="10.5"
          fill="var(--ink-600)"
        >
          {label}
        </text>
      ))}
    </g>
  );
}

function NumericAxis({
  ticks,
  toX,
  title,
}: {
  ticks: number[];
  toX: (value: number) => number;
  title: string;
}) {
  return (
    <g>
      {ticks.map((tick) => (
        <text
          key={tick}
          x={MARGIN.left + toX(tick)}
          y={MARGIN.top + INNER_HEIGHT + 16}
          textAnchor="middle"
          fontSize="10.5"
          fill="var(--ink-600)"
        >
          {formatValue(tick)}
        </text>
      ))}
      <text
        x={MARGIN.left + INNER_WIDTH / 2}
        y={MARGIN.top + INNER_HEIGHT + 34}
        textAnchor="middle"
        fontSize="11"
        fill="var(--ink-700)"
      >
        {title}
      </text>
    </g>
  );
}

function CategoricalBars({
  series,
  grouped,
}: {
  series: ChartSeries[];
  grouped: boolean;
}) {
  const labels = series[0].points.map(
    (point, index) => point.label ?? String(point.x ?? index),
  );
  const domain = valueDomain(series, true);
  const toY = scaler(domain, INNER_HEIGHT, true);
  const band = INNER_WIDTH / Math.max(1, labels.length);
  const lane = grouped ? (band * 0.78) / series.length : band * 0.6;
  const zeroY = MARGIN.top + toY(0);

  return (
    <>
      <Grid ticks={niceTicks(domain.minimum, domain.maximum)} toY={toY} unit="" />
      {series.map((entry, seriesIndex) => (
        <g key={entry.id}>
          {entry.points.map((point, index) => {
            const y = MARGIN.top + toY(point.y);
            const left = grouped
              ? MARGIN.left + band * index + band * 0.11 + lane * seriesIndex
              : MARGIN.left + band * index + (band - lane) / 2;
            return (
              <rect
                key={`${entry.id}-${index}`}
                x={left}
                y={Math.min(y, zeroY)}
                width={Math.max(1, lane - (grouped ? 1.5 : 0))}
                height={Math.max(0.5, Math.abs(zeroY - y))}
                fill={SERIES_COLORS[seriesIndex % SERIES_COLORS.length]}
                rx="1.5"
              >
                <title>{`${entry.label} · ${labels[index]}: ${formatValue(point.y)}`}</title>
              </rect>
            );
          })}
        </g>
      ))}
      <CategoryAxis labels={labels} />
    </>
  );
}

function Lines({ series, xTitle }: { series: ChartSeries[]; xTitle: string }) {
  const yDomain = valueDomain(series, false);
  const xDomain = horizontalDomain(series);
  const toY = scaler(yDomain, INNER_HEIGHT, true);
  const toX = scaler(xDomain, INNER_WIDTH, false);

  return (
    <>
      <Grid ticks={niceTicks(yDomain.minimum, yDomain.maximum)} toY={toY} unit="" />
      {series.map((entry, index) => (
        <polyline
          key={entry.id}
          fill="none"
          stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={entry.points
            .map(
              (point) =>
                `${MARGIN.left + toX(point.x)},${MARGIN.top + toY(point.y)}`,
            )
            .join(" ")}
        />
      ))}
      <NumericAxis
        ticks={niceTicks(xDomain.minimum, xDomain.maximum)}
        toX={toX}
        title={xTitle}
      />
    </>
  );
}

function Scatter({ series, xTitle }: { series: ChartSeries[]; xTitle: string }) {
  const yDomain = valueDomain(series, true);
  const xDomain = horizontalDomain(series);
  const toY = scaler(yDomain, INNER_HEIGHT, true);
  const toX = scaler(xDomain, INNER_WIDTH, false);

  return (
    <>
      <Grid ticks={niceTicks(yDomain.minimum, yDomain.maximum)} toY={toY} unit="" />
      {series.map((entry, index) => (
        // Uma nuvem horária passa de quatro mil pontos. Cada ponto como <circle>
        // seriam milhares de nós no DOM; um segmento de comprimento zero com
        // ponta redonda desenha o mesmo disco e cabe tudo num único caminho.
        <path
          key={entry.id}
          stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeOpacity={entry.points.length > 800 ? 0.28 : 0.7}
          fill="none"
          d={entry.points
            .map(
              (point) =>
                `M${(MARGIN.left + toX(point.x)).toFixed(2)} ${(
                  MARGIN.top + toY(point.y)
                ).toFixed(2)}l0 0`,
            )
            .join("")}
        />
      ))}
      <NumericAxis
        ticks={niceTicks(xDomain.minimum, xDomain.maximum)}
        toX={toX}
        title={xTitle}
      />
    </>
  );
}

function Histogram({ series, xTitle }: { series: ChartSeries[]; xTitle: string }) {
  const points = series[0].points;
  const yDomain = valueDomain(series, true);
  const xDomain = horizontalDomain(series);
  const toY = scaler(yDomain, INNER_HEIGHT, true);
  const toX = scaler(xDomain, INNER_WIDTH, false);
  const barWidth =
    points.length > 1
      ? Math.max(1, (INNER_WIDTH / points.length) * 0.9)
      : INNER_WIDTH * 0.5;
  const zeroY = MARGIN.top + toY(0);

  return (
    <>
      <Grid ticks={niceTicks(yDomain.minimum, yDomain.maximum)} toY={toY} unit="" />
      {points.map((point, index) => {
        const y = MARGIN.top + toY(point.y);
        return (
          <rect
            key={index}
            x={MARGIN.left + toX(point.x) - barWidth / 2}
            y={y}
            width={barWidth}
            height={Math.max(0.5, zeroY - y)}
            fill={SERIES_COLORS[0]}
          >
            <title>{`${formatValue(point.x)}: ${formatValue(point.y)}`}</title>
          </rect>
        );
      })}
      <NumericAxis
        ticks={niceTicks(xDomain.minimum, xDomain.maximum)}
        toX={toX}
        title={xTitle}
      />
    </>
  );
}

/**
 * Diagrama de perdas em cascata.
 *
 * As etapas do motor são contíguas — a saída de uma é a entrada da seguinte — e
 * todas são medidas contra a MESMA referência. Só por isso a cascata é honesta:
 * cada barra é o degrau daquela etapa e o que sobra à direita é a energia que
 * seguiu adiante. Ganhos (bifacial, por exemplo) sobem em vez de descer.
 *
 * O desenho é deitado porque os rótulos das etapas são frases, e vinte e tantas
 * frases não cabem lado a lado num eixo horizontal.
 */
type WaterfallRow = {
  label: string;
  isGain: boolean;
  magnitude: number;
  from: number;
  to: number;
  remaining: number;
};

/**
 * Acumula os degraus. Fica fora do componente por ser transformação pura — e
 * porque acumular dentro do render é justamente o que o compilador do React
 * proíbe, com razão.
 */
function buildWaterfallRows(points: ChartSeries["points"]): WaterfallRow[] {
  const rows: WaterfallRow[] = [];
  let remaining = 100;
  for (const point of points) {
    const isGain = point.y < 0;
    const magnitude = Math.abs(point.y);
    const start = remaining;
    const end = isGain ? start + magnitude : start - magnitude;
    remaining = end;
    rows.push({
      label: point.label ?? "",
      isGain,
      magnitude,
      from: Math.min(start, end),
      to: Math.max(start, end),
      remaining: end,
    });
  }
  return rows;
}

function Waterfall({ series }: { series: ChartSeries[] }) {
  const points = series[0].points;
  const height = MARGIN.top + points.length * WATERFALL_ROW_HEIGHT + 34;
  const trackWidth = PLOT_WIDTH - WATERFALL_LABEL_WIDTH - MARGIN.right;
  const toX = (percent: number) => (percent / 100) * trackWidth;
  const rows = buildWaterfallRows(points);

  return (
    <svg
      role="img"
      viewBox={`0 0 ${PLOT_WIDTH} ${height}`}
      width="100%"
      style={{ display: "block", maxWidth: "100%", height: "auto" }}
    >
      {rows.map((row, index) => {
        const y = MARGIN.top + index * WATERFALL_ROW_HEIGHT;
        return (
          <g key={`${row.label}-${index}`}>
            <text
              x={WATERFALL_LABEL_WIDTH - 10}
              y={y + WATERFALL_ROW_HEIGHT / 2 + 3.5}
              textAnchor="end"
              fontSize="11"
              fill="var(--ink-700)"
            >
              {row.label}
            </text>
            {/* Trilho: a energia que ainda estava disponível antes da etapa. */}
            <rect
              x={WATERFALL_LABEL_WIDTH}
              y={y + 5}
              width={Math.max(0, toX(row.to))}
              height={WATERFALL_ROW_HEIGHT - 12}
              fill="var(--ink-100)"
            />
            <rect
              x={WATERFALL_LABEL_WIDTH + toX(row.from)}
              y={y + 5}
              width={Math.max(1, toX(row.to - row.from))}
              height={WATERFALL_ROW_HEIGHT - 12}
              fill={row.isGain ? "var(--teal)" : "var(--red)"}
            >
              <title>
                {`${row.label}: ${row.isGain ? "+" : "−"}${formatValue(
                  row.magnitude,
                )} % da referência · restam ${formatValue(row.remaining)} %`}
              </title>
            </rect>
            <text
              x={WATERFALL_LABEL_WIDTH + toX(row.to) + 6}
              y={y + WATERFALL_ROW_HEIGHT / 2 + 3.5}
              fontSize="10.5"
              fill="var(--ink-600)"
            >
              {`${row.isGain ? "+" : "−"}${formatValue(row.magnitude)} %`}
            </text>
          </g>
        );
      })}
      <text
        x={WATERFALL_LABEL_WIDTH}
        y={height - 12}
        fontSize="11"
        fill="var(--ink-700)"
      >
        {`Energia restante ao final: ${formatValue(
          rows[rows.length - 1]?.remaining ?? 100,
        )} % da referência`}
      </text>
    </svg>
  );
}

function Legend({ series }: { series: ChartSeries[] }) {
  if (series.length < 2) return null;
  return (
    <ul
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "6px 18px",
        listStyle: "none",
        margin: "8px 0 0",
        padding: 0,
        fontSize: 12,
        color: "var(--ink-700)",
      }}
    >
      {series.map((entry, index) => (
        <li
          key={entry.id}
          style={{ display: "flex", alignItems: "center", gap: 7 }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 11,
              height: 11,
              borderRadius: 2,
              background: SERIES_COLORS[index % SERIES_COLORS.length],
            }}
          />
          {entry.label}
        </li>
      ))}
    </ul>
  );
}

export function ChartView({ chart }: { chart: ChartData }) {
  const xTitle = axisTitle(chart.x.label, chart.x.unit);
  const yTitle = axisTitle(chart.y.label, chart.y.unit);
  const drawable = chart.series.filter((entry) => entry.points.length > 0);

  if (drawable.length === 0) {
    return (
      <p style={{ fontSize: 13, color: "var(--ink-600)" }}>
        Este gráfico não encontrou dados neste resultado.
      </p>
    );
  }

  const body =
    chart.kind === "waterfall" ? (
      <Waterfall series={drawable} />
    ) : (
      <svg
        role="img"
        viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
        width="100%"
        style={{ display: "block", maxWidth: "100%", height: "auto" }}
      >
        <title>{`${chart.title} — ${yTitle} por ${xTitle}`}</title>
        {chart.kind === "bars" || chart.kind === "grouped-bars" ? (
          <CategoricalBars
            series={drawable}
            grouped={chart.kind === "grouped-bars"}
          />
        ) : chart.kind === "line" ? (
          <Lines series={drawable} xTitle={xTitle} />
        ) : chart.kind === "scatter" ? (
          <Scatter series={drawable} xTitle={xTitle} />
        ) : (
          <Histogram series={drawable} xTitle={xTitle} />
        )}
        <line
          x1={MARGIN.left}
          x2={MARGIN.left}
          y1={MARGIN.top}
          y2={MARGIN.top + INNER_HEIGHT}
          stroke="var(--ink-300)"
        />
      </svg>
    );

  return (
    <figure style={{ margin: 0 }}>
      {chart.kind !== "waterfall" ? (
        <p
          style={{
            margin: "0 0 2px",
            fontSize: 11.5,
            color: "var(--ink-600)",
          }}
        >
          {yTitle}
        </p>
      ) : null}
      <div style={{ overflowX: "auto" }}>{body}</div>
      <Legend series={drawable} />
      <figcaption
        style={{
          marginTop: 10,
          fontSize: 11.5,
          lineHeight: 1.5,
          color: "var(--ink-600)",
        }}
      >
        {chart.notes.map((note) => (
          <span key={note} style={{ display: "block" }}>
            {note}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export default ChartView;
