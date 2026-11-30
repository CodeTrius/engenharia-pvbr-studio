"use client";

import { useMemo, useState } from "react";
import type { HorizonPoint } from "./horizon";
import type { NearShadingSceneConfiguration } from "./shading";
import {
  REPRESENTATIVE_DAYS_OF_YEAR,
  buildSunChart,
  probeShading,
  type SunChartData,
} from "./sun-chart";

/**
 * Carta solar e teste pontual de sombreamento.
 *
 * Os números vêm inteiros de `sun-chart.ts`, que por sua vez reaproveita a
 * mesma visibilidade direcional do cálculo horário. Uma carta desenhada por um
 * segundo modelo poderia discordar da simulação, e uma ferramenta de
 * conferência que discorda do que confere não serve para nada.
 *
 * Sobre o eixo horizontal na projeção cartesiana: a trajetória do Sol cruza o
 * norte no hemisfério sul e o sul no hemisfério norte. Um eixo fixo de 0° a
 * 360° partiria a curva em duas no ponto de cruzamento. Por isso o eixo é
 * CENTRADO no rumo que o Sol cruza, escolhido pela latitude — e assim a curva
 * sai inteira nos dois hemisférios.
 */

const MONTH_LABELS = [
  "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
];

const CARTESIAN = { width: 760, height: 380 };
const MARGIN = { top: 16, right: 18, bottom: 42, left: 52 };
const INNER_WIDTH = CARTESIAN.width - MARGIN.left - MARGIN.right;
const INNER_HEIGHT = CARTESIAN.height - MARGIN.top - MARGIN.bottom;
const POLAR_SIZE = 520;
const POLAR_RADIUS = 210;

/** Solstícios e equinócios recebem traço cheio; os demais meses, mais leve. */
const EMPHASIZED_DAYS = new Set([172, 355, 80, 264]);

const COMPASS = [
  { azimuthDeg: 0, label: "N" },
  { azimuthDeg: 45, label: "NE" },
  { azimuthDeg: 90, label: "L" },
  { azimuthDeg: 135, label: "SE" },
  { azimuthDeg: 180, label: "S" },
  { azimuthDeg: 225, label: "SO" },
  { azimuthDeg: 270, label: "O" },
  { azimuthDeg: 315, label: "NO" },
];

function dayOfYearFromDate(month: number, day: number) {
  const cumulative = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  return cumulative[month - 1] + day;
}

function formatHour(hour: number) {
  const hours = Math.floor(hour);
  const minutes = Math.round((hour - hours) * 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export type SunChartViewProps = {
  site: { latitude: number; longitude: number; timeZone: number };
  horizonProfile?: HorizonPoint[];
  scene?: NearShadingSceneConfiguration;
};

export function SunChartView({ site, horizonProfile, scene }: SunChartViewProps) {
  const [projection, setProjection] = useState<"cartesian" | "polar">(
    "cartesian",
  );
  const [probeMonth, setProbeMonth] = useState(6);
  const [probeDay, setProbeDay] = useState(21);
  const [probeHour, setProbeHour] = useState(9);

  const chart: SunChartData = useMemo(
    () =>
      buildSunChart(site, {
        horizonProfile,
        scene,
        timeStepMinutes: 10,
        azimuthStepDeg: 5,
        elevationStepDeg: 2.5,
      }),
    [site, horizonProfile, scene],
  );

  const probeDayOfYear = dayOfYearFromDate(probeMonth, probeDay);
  const probe = useMemo(
    () =>
      probeShading({
        ...site,
        dayOfYear: probeDayOfYear,
        hour: probeHour,
        horizonProfile,
        scene,
      }),
    [site, probeDayOfYear, probeHour, horizonProfile, scene],
  );

  // O Sol cruza o norte no hemisfério sul; o eixo acompanha, senão a curva
  // é partida em duas exatamente onde ela é mais alta.
  const centerAzimuth = site.latitude < 0 ? 0 : 180;
  const offsetOf = (azimuthDeg: number) =>
    ((azimuthDeg - centerAzimuth + 540) % 360) - 180;

  const toCartesian = (azimuthDeg: number, elevationDeg: number) => ({
    x: MARGIN.left + ((offsetOf(azimuthDeg) + 180) / 360) * INNER_WIDTH,
    y: MARGIN.top + (1 - Math.max(0, elevationDeg) / 90) * INNER_HEIGHT,
  });

  const toPolar = (azimuthDeg: number, elevationDeg: number) => {
    const radius = (1 - Math.max(0, elevationDeg) / 90) * POLAR_RADIUS;
    const radians = (azimuthDeg * Math.PI) / 180;
    return {
      x: POLAR_SIZE / 2 + radius * Math.sin(radians),
      y: POLAR_SIZE / 2 - radius * Math.cos(radians),
    };
  };

  const project = projection === "cartesian" ? toCartesian : toPolar;

  /**
   * Corta a linha onde ela salta a tela.
   *
   * Um laço horário atravessa a borda do eixo quando o azimute passa do
   * extremo. Ligado por cima, o traço cruzaria a carta inteira numa reta que
   * não existe no céu.
   */
  const polyline = (points: { azimuthDeg: number; elevationDeg: number }[]) => {
    const segments: string[][] = [[]];
    let previousX: number | null = null;
    for (const point of points) {
      const projected = project(point.azimuthDeg, point.elevationDeg);
      if (
        previousX !== null &&
        Math.abs(projected.x - previousX) > INNER_WIDTH * 0.5
      ) {
        segments.push([]);
      }
      segments[segments.length - 1].push(
        `${projected.x.toFixed(1)},${projected.y.toFixed(1)}`,
      );
      previousX = projected.x;
    }
    return segments.filter((segment) => segment.length > 1);
  };

  const horizonArea = () => {
    if (chart.horizon.length === 0) return null;
    if (projection === "polar") {
      // Em polar a máscara é um anel externo: fecha pela borda do horizonte.
      const inner = chart.horizon
        .map((sample) => {
          const point = toPolar(sample.azimuthDeg, sample.elevationDeg);
          return `${point.x.toFixed(1)},${point.y.toFixed(1)}`;
        })
        .join(" ");
      return `M ${inner} Z`;
    }
    const top = chart.horizon
      .slice()
      .sort((left, right) => offsetOf(left.azimuthDeg) - offsetOf(right.azimuthDeg))
      .map((sample) => {
        const point = toCartesian(sample.azimuthDeg, sample.elevationDeg);
        return `${point.x.toFixed(1)},${point.y.toFixed(1)}`;
      })
      .join(" L ");
    const baseline = MARGIN.top + INNER_HEIGHT;
    return `M ${MARGIN.left},${baseline} L ${top} L ${MARGIN.left + INNER_WIDTH},${baseline} Z`;
  };

  const verdictLabel = {
    daylight: "Sol livre",
    "horizon-shaded": "Bloqueado pelo horizonte distante",
    "near-shaded": "Sombra de obstáculo próximo",
    night: "Sol abaixo do horizonte",
  }[probe.verdict];

  const verdictColor = {
    daylight: "var(--teal)",
    "horizon-shaded": "var(--amber)",
    "near-shaded": "var(--red)",
    night: "var(--ink-600)",
  }[probe.verdict];

  const probePoint = project(probe.azimuthDeg, probe.elevationDeg);
  const showProbeMarker = probe.elevationDeg > 0;

  return (
    <div className="sun-chart">
      <div className="sun-chart-toolbar">
        <div className="sun-chart-projection" role="group" aria-label="Projeção">
          {(["cartesian", "polar"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={
                projection === option
                  ? "button button-secondary is-active"
                  : "button button-quiet"
              }
              aria-pressed={projection === option}
              onClick={() => setProjection(option)}
            >
              {option === "cartesian" ? "Cartesiana" : "Polar"}
            </button>
          ))}
        </div>
        <small>
          Latitude {site.latitude.toFixed(3)}° · eixo centrado no{" "}
          {centerAzimuth === 0 ? "norte" : "sul"}, por onde o Sol cruza nesta
          latitude
        </small>
      </div>

      <div className="sun-chart-canvas">
        <svg
          role="img"
          viewBox={
            projection === "cartesian"
              ? `0 0 ${CARTESIAN.width} ${CARTESIAN.height}`
              : `0 0 ${POLAR_SIZE} ${POLAR_SIZE}`
          }
          width="100%"
          style={{ display: "block", maxWidth: "100%", height: "auto" }}
        >
          <title>
            Trajetórias solares, laços horários e obstruções para a latitude{" "}
            {site.latitude.toFixed(2)}°
          </title>

          {projection === "cartesian" ? (
            <g>
              {[0, 15, 30, 45, 60, 75, 90].map((elevationDeg) => {
                const y = MARGIN.top + (1 - elevationDeg / 90) * INNER_HEIGHT;
                return (
                  <g key={elevationDeg}>
                    <line
                      x1={MARGIN.left}
                      x2={MARGIN.left + INNER_WIDTH}
                      y1={y}
                      y2={y}
                      stroke="var(--ink-200)"
                    />
                    <text
                      x={MARGIN.left - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="10.5"
                      fill="var(--ink-600)"
                    >
                      {elevationDeg}°
                    </text>
                  </g>
                );
              })}
              {COMPASS.map((point) => {
                const offset = offsetOf(point.azimuthDeg);
                if (Math.abs(offset) > 179) return null;
                const x =
                  MARGIN.left + ((offset + 180) / 360) * INNER_WIDTH;
                return (
                  <g key={point.label}>
                    <line
                      x1={x}
                      x2={x}
                      y1={MARGIN.top}
                      y2={MARGIN.top + INNER_HEIGHT}
                      stroke="var(--ink-200)"
                      strokeDasharray="3 4"
                    />
                    <text
                      x={x}
                      y={MARGIN.top + INNER_HEIGHT + 16}
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--ink-700)"
                    >
                      {point.label}
                    </text>
                  </g>
                );
              })}
            </g>
          ) : (
            <g>
              {[0, 30, 60, 90].map((elevationDeg) => (
                <circle
                  key={elevationDeg}
                  cx={POLAR_SIZE / 2}
                  cy={POLAR_SIZE / 2}
                  r={(1 - elevationDeg / 90) * POLAR_RADIUS}
                  fill="none"
                  stroke="var(--ink-200)"
                />
              ))}
              {COMPASS.map((point) => {
                const edge = toPolar(point.azimuthDeg, 0);
                const label = toPolar(point.azimuthDeg, -8);
                return (
                  <g key={point.label}>
                    <line
                      x1={POLAR_SIZE / 2}
                      y1={POLAR_SIZE / 2}
                      x2={edge.x}
                      y2={edge.y}
                      stroke="var(--ink-200)"
                      strokeDasharray="3 4"
                    />
                    <text
                      x={label.x}
                      y={label.y + 4}
                      textAnchor="middle"
                      fontSize="11"
                      fill="var(--ink-700)"
                    >
                      {point.label}
                    </text>
                  </g>
                );
              })}
            </g>
          )}

          {/* Obstáculos próximos: quanto mais escuro, menos céu naquela direção. */}
          {chart.obstruction.map((sample, index) => {
            const point = project(sample.azimuthDeg, sample.elevationDeg);
            return (
              <rect
                key={index}
                x={point.x - 2.5}
                y={point.y - 2.5}
                width={5}
                height={5}
                fill="var(--ink-800)"
                fillOpacity={(1 - sample.visibleFraction) * 0.55}
              />
            );
          })}

          {/* Horizonte distante: a área abaixo do perfil não recebe feixe. */}
          {horizonArea() ? (
            <path
              d={horizonArea() ?? undefined}
              fill="var(--ink-700)"
              fillOpacity="0.22"
              stroke="var(--ink-700)"
              strokeWidth="1.2"
            />
          ) : null}

          {chart.hourLoci.map((locus) =>
            polyline(locus.points).map((segment, index) => (
              <polyline
                key={`${locus.hour}-${index}`}
                points={segment.join(" ")}
                fill="none"
                stroke="var(--blue)"
                strokeWidth="0.9"
                strokeOpacity="0.5"
              />
            )),
          )}

          {chart.paths.map((path) =>
            polyline(path.points).map((segment, index) => (
              <polyline
                key={`${path.dayOfYear}-${index}`}
                points={segment.join(" ")}
                fill="none"
                stroke="var(--amber)"
                strokeWidth={EMPHASIZED_DAYS.has(path.dayOfYear) ? 2 : 1.1}
                strokeOpacity={EMPHASIZED_DAYS.has(path.dayOfYear) ? 0.95 : 0.5}
              >
                <title>{`21 de ${MONTH_LABELS[path.month - 1]}`}</title>
              </polyline>
            )),
          )}

          {showProbeMarker ? (
            <g>
              <circle
                cx={probePoint.x}
                cy={probePoint.y}
                r="6.5"
                fill={verdictColor}
                stroke="var(--surface)"
                strokeWidth="2"
              />
              <title>
                {`${formatHour(probeHour)} · azimute ${probe.azimuthDeg.toFixed(1)}° · elevação ${probe.elevationDeg.toFixed(1)}°`}
              </title>
            </g>
          ) : null}
        </svg>
      </div>

      <ul className="sun-chart-legend">
        <li>
          <span style={{ background: "var(--amber)" }} aria-hidden="true" />
          Trajetória do dia 21 de cada mês
        </li>
        <li>
          <span style={{ background: "var(--blue)" }} aria-hidden="true" />
          Laços horários (mesma hora ao longo do ano)
        </li>
        {chart.horizon.length > 0 ? (
          <li>
            <span
              style={{ background: "var(--ink-700)", opacity: 0.35 }}
              aria-hidden="true"
            />
            Horizonte distante
          </li>
        ) : null}
        {chart.obstruction.length > 0 ? (
          <li>
            <span style={{ background: "var(--ink-800)" }} aria-hidden="true" />
            Obstáculos próximos ({chart.obstruction.length} direções)
          </li>
        ) : null}
      </ul>

      <div className="sun-chart-probe">
        <div className="sun-chart-probe-inputs">
          <label>
            <span>Mês</span>
            <select
              className="year-select"
              value={probeMonth}
              onChange={(event) => setProbeMonth(Number(event.target.value))}
            >
              {MONTH_LABELS.map((label, index) => (
                <option key={label} value={index + 1}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Dia</span>
            <input
              className="year-select"
              type="number"
              min={1}
              max={31}
              value={probeDay}
              onChange={(event) =>
                setProbeDay(
                  Math.min(31, Math.max(1, Number(event.target.value) || 1)),
                )
              }
            />
          </label>
          <label className="sun-chart-hour">
            <span>Hora local · {formatHour(probeHour)}</span>
            <input
              type="range"
              min={0}
              max={23.75}
              step={0.25}
              value={probeHour}
              onChange={(event) => setProbeHour(Number(event.target.value))}
            />
          </label>
        </div>
        <div className="sun-chart-verdict" style={{ borderColor: verdictColor }}>
          <strong style={{ color: verdictColor }}>{verdictLabel}</strong>
          <dl>
            <div>
              <dt>Azimute</dt>
              <dd>{probe.azimuthDeg.toFixed(1)}°</dd>
            </div>
            <div>
              <dt>Elevação</dt>
              <dd>{probe.elevationDeg.toFixed(1)}°</dd>
            </div>
            <div>
              <dt>Horizonte nessa direção</dt>
              <dd>{probe.horizonElevationDeg.toFixed(1)}°</dd>
            </div>
            <div>
              <dt>Fração iluminada</dt>
              <dd>
                {(probe.nearShadingVisibleFraction * 100).toFixed(0)} %
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <p className="sun-chart-note">
        As trajetórias usam o dia 21 de cada mês, que cobre solstícios e
        equinócios com boa aproximação ({REPRESENTATIVE_DAYS_OF_YEAR.length}{" "}
        curvas). A silhueta dos obstáculos vem da mesma função de visibilidade
        que o motor usa no cálculo horário, para que a carta não possa discordar
        da simulação.
      </p>
    </div>
  );
}

export default SunChartView;
