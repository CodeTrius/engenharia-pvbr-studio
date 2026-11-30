"use client";

import { useMemo, useState } from "react";
import {
  ORIENTATION_OPTIMIZER_LIMITATIONS,
  optimizeOrientation,
  type OrientationGridPoint,
  type OrientationObjective,
} from "./orientation-optimizer";
import type { ClimateDataset, SimulationConfiguration } from "./simulation";

/**
 * Busca da melhor orientação sobre uma grade de inclinação e azimute.
 *
 * A escolha de objetivo é o ponto desta tela. O ótimo anual maximiza energia
 * no ano, que só é o melhor critério quando toda a energia vale o mesmo — o
 * que sob compensação nem sempre é verdade. Priorizar meses secos, ou casar
 * com o perfil de consumo do próprio projeto, muda a resposta e muda o
 * faturamento. Por isso os três objetivos ficam lado a lado, e a tela sempre
 * mostra quanto se perde mantendo a orientação atual.
 */

const MONTH_LABELS = [
  "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
];

const CELL = 26;
const LABEL_LEFT = 44;
const LABEL_TOP = 26;

type ObjectiveKind = "annual" | "months" | "consumption";

/** Verde no ótimo, âmbar na perda média, vermelho no ruim. */
function heatColor(relative: number) {
  const clamped = Math.min(1, Math.max(0, relative));
  // A faixa útil fica entre 70% e 100% do ótimo: abaixo disso a orientação já
  // está descartada, e espalhar cor ali só desperdiça contraste.
  const normalized = Math.min(1, Math.max(0, (clamped - 0.7) / 0.3));
  const hue = normalized * 130;
  return `hsl(${hue.toFixed(0)} 62% ${(88 - normalized * 26).toFixed(0)}%)`;
}

export type OrientationOptimizerPanelProps = {
  dataset: ClimateDataset;
  configuration: SimulationConfiguration;
  /**
   * Ação oferecida junto ao ótimo. Nem toda tela que mostra este painel é a
   * tela que edita a orientação — a de simulação, por exemplo, só executa —,
   * então quem monta o painel decide se o botão aplica ou apenas leva até lá.
   */
  onUseOptimum?: (orientation: { tiltDeg: number; azimuthDeg: number }) => void;
  useOptimumLabel?: string;
};

export function OrientationOptimizerPanel({
  dataset,
  configuration,
  onUseOptimum,
  useOptimumLabel = "Usar esta orientação",
}: OrientationOptimizerPanelProps) {
  const [objectiveKind, setObjectiveKind] = useState<ObjectiveKind>("annual");
  const [selectedMonths, setSelectedMonths] = useState<number[]>([6, 7, 8]);

  const consumptionMonthly =
    configuration.consumptionProfile.kind === "zero"
      ? null
      : configuration.consumptionProfile.monthlyKwh;

  const objective: OrientationObjective = useMemo(() => {
    if (objectiveKind === "months") {
      return { kind: "months", months: selectedMonths };
    }
    if (objectiveKind === "consumption" && consumptionMonthly) {
      return { kind: "monthly-weights", weights: consumptionMonthly };
    }
    return { kind: "annual" };
  }, [objectiveKind, selectedMonths, consumptionMonthly]);

  // A grade são 169 transposições de um ano inteiro: perto de 0,8 s de thread
  // principal bloqueada. Rodar na abertura da tela travaria a aba sem que
  // ninguém tivesse pedido, então o cálculo só acontece quando é solicitado.
  const [requested, setRequested] = useState(false);
  const { result, errors } = useMemo(
    () =>
      requested
        ? optimizeOrientation(dataset, configuration, {
            objective,
            current: {
              tiltDeg: configuration.tiltDeg,
              azimuthDeg: configuration.azimuthDeg,
            },
          })
        : { result: null, errors: [] },
    [requested, dataset, configuration, objective],
  );

  if (!requested) {
    return (
      <div className="orientation-idle">
        <p>
          Varre 169 combinações de inclinação e azimute sobre a série carregada,
          e mostra quanto a orientação atual perde contra a melhor. Leva cerca
          de um segundo.
        </p>
        <button
          className="button button-secondary"
          type="button"
          onClick={() => setRequested(true)}
        >
          Calcular grade de orientação
        </button>
      </div>
    );
  }

  if (!result) {
    return (
      <p className="orientation-error">
        {errors[0]?.message ?? "A otimização não pôde ser executada."}
      </p>
    );
  }

  const tilts = [...new Set(result.grid.map((point) => point.tiltDeg))].sort(
    (left, right) => left - right,
  );
  const azimuths = [
    ...new Set(result.grid.map((point) => point.azimuthDeg)),
  ].sort((left, right) => left - right);
  const cellAt = (tiltDeg: number, azimuthDeg: number) =>
    result.grid.find(
      (point) => point.tiltDeg === tiltDeg && point.azimuthDeg === azimuthDeg,
    );

  const width = LABEL_LEFT + azimuths.length * CELL + 8;
  const height = LABEL_TOP + tilts.length * CELL + 22;

  const isOptimum = (point: OrientationGridPoint) =>
    point.tiltDeg === result.optimum.tiltDeg &&
    point.azimuthDeg === result.optimum.azimuthDeg;

  const nearestCurrent = result.current;

  return (
    <div className="orientation-optimizer">
      <div className="orientation-objective">
        <div className="losses-segmented-control">
          {(
            [
              ["annual", "Máximo anual"],
              ["months", "Meses escolhidos"],
              ["consumption", "Casar com o consumo"],
            ] as const
          ).map(([kind, label]) => (
            <label key={kind}>
              <input
                checked={objectiveKind === kind}
                disabled={kind === "consumption" && !consumptionMonthly}
                name="orientation-objective"
                onChange={() => setObjectiveKind(kind)}
                type="radio"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        {objectiveKind === "consumption" && !consumptionMonthly ? (
          <p className="orientation-hint">
            Este projeto não tem perfil de consumo. Defina um em Consumo para
            otimizar a orientação contra ele.
          </p>
        ) : null}
        {objectiveKind === "months" ? (
          <div className="orientation-months">
            {MONTH_LABELS.map((label, index) => {
              const month = index + 1;
              const active = selectedMonths.includes(month);
              return (
                <label key={label} className={active ? "is-active" : ""}>
                  <input
                    checked={active}
                    onChange={() =>
                      setSelectedMonths((current) =>
                        current.includes(month)
                          ? current.filter((entry) => entry !== month)
                          : [...current, month].sort((a, b) => a - b),
                      )
                    }
                    type="checkbox"
                  />
                  <span>{label}</span>
                </label>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className="orientation-heatmap">
        <svg
          role="img"
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          style={{ display: "block", maxWidth: "100%", height: "auto" }}
        >
          <title>
            Irradiação relativa ao ótimo por inclinação e azimute
          </title>
          {azimuths.map((azimuthDeg, column) => (
            <text
              key={azimuthDeg}
              x={LABEL_LEFT + column * CELL + CELL / 2}
              y={LABEL_TOP - 8}
              textAnchor="middle"
              fontSize="9.5"
              fill="var(--ink-600)"
            >
              {Math.round(azimuthDeg)}
            </text>
          ))}
          {tilts.map((tiltDeg, row) => (
            <text
              key={tiltDeg}
              x={LABEL_LEFT - 7}
              y={LABEL_TOP + row * CELL + CELL / 2 + 3.5}
              textAnchor="end"
              fontSize="9.5"
              fill="var(--ink-600)"
            >
              {Math.round(tiltDeg)}°
            </text>
          ))}
          {tilts.map((tiltDeg, row) =>
            azimuths.map((azimuthDeg, column) => {
              const point = cellAt(tiltDeg, azimuthDeg);
              if (!point) return null;
              const optimum = isOptimum(point);
              const current =
                nearestCurrent &&
                point.tiltDeg === nearestCurrent.tiltDeg &&
                point.azimuthDeg === nearestCurrent.azimuthDeg;
              return (
                <rect
                  key={`${tiltDeg}-${azimuthDeg}`}
                  x={LABEL_LEFT + column * CELL}
                  y={LABEL_TOP + row * CELL}
                  width={CELL - 1.5}
                  height={CELL - 1.5}
                  fill={heatColor(point.relativeToOptimum)}
                  stroke={
                    optimum
                      ? "var(--ink-950)"
                      : current
                        ? "var(--blue)"
                        : "transparent"
                  }
                  strokeWidth={optimum || current ? 2 : 0}
                >
                  <title>
                    {`Inclinação ${Math.round(tiltDeg)}° · azimute ${Math.round(azimuthDeg)}° · ${(point.relativeToOptimum * 100).toFixed(1)} % do ótimo`}
                  </title>
                </rect>
              );
            }),
          )}
          <text
            x={LABEL_LEFT}
            y={height - 6}
            fontSize="10"
            fill="var(--ink-600)"
          >
            Azimute (°, 0 = norte) na horizontal · inclinação na vertical
          </text>
        </svg>
      </div>

      <div className="orientation-outcome">
        <div className="orientation-card">
          <span className="eyebrow">ÓTIMO</span>
          <strong>
            {Math.round(result.optimum.tiltDeg)}° · azimute{" "}
            {Math.round(result.optimum.azimuthDeg)}°
          </strong>
          <small>
            {result.optimum.annualPoaKwhM2.toLocaleString("pt-BR", {
              maximumFractionDigits: 0,
            })}{" "}
            kWh/m² no ano
          </small>
          {onUseOptimum ? (
            <button
              className="button button-secondary"
              type="button"
              onClick={() =>
                onUseOptimum({
                  tiltDeg: result.optimum.tiltDeg,
                  azimuthDeg: result.optimum.azimuthDeg,
                })
              }
            >
              {useOptimumLabel}
            </button>
          ) : null}
        </div>
        {nearestCurrent ? (
          <div className="orientation-card">
            <span className="eyebrow">ORIENTAÇÃO ATUAL</span>
            <strong>
              {Math.round(nearestCurrent.tiltDeg)}° · azimute{" "}
              {Math.round(nearestCurrent.azimuthDeg)}°
            </strong>
            <small>
              {nearestCurrent.lossVsOptimumPercent < 0.05
                ? "Praticamente no ótimo."
                : `Perde ${nearestCurrent.lossVsOptimumPercent.toFixed(2)} % contra o ótimo deste objetivo.`}
            </small>
          </div>
        ) : null}
      </div>

      <ul className="orientation-notes">
        {result.warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
        {ORIENTATION_OPTIMIZER_LIMITATIONS.map((limitation) => (
          <li key={limitation}>{limitation}</li>
        ))}
      </ul>
    </div>
  );
}

export default OrientationOptimizerPanel;
