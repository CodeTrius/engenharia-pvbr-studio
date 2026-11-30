"use client";

import { useMemo, useState } from "react";
import {
  DC_GRID_LIMITATIONS,
  DC_GRID_MODEL_VERSION,
  runDcGridHourly,
  validateDcGrid,
  type DcGridConfiguration,
  type DcGridReceptivity,
  type DcGridStepInput,
} from "./dc-grid";
import type { SimulationResult } from "./simulation";

/**
 * Alimentação de rede CC de tração — trólebus, VLT, metrô — pelo gerador
 * fotovoltaico, através de um conversor CC-CC ligado ao barramento.
 *
 * A receptividade é o que decide o resultado. Subestação a diodo não aceita
 * retorno: o que a tração não consome no instante é cortado, por mais que haja
 * sol. Por isso o painel obriga a declarar o tipo de subestação em vez de
 * assumir a hipótese otimista.
 *
 * O limite honesto deste modelo está escrito na tela e não em nota de rodapé:
 * a carga de tração varia em segundos e aqui o passo é de uma hora. A média
 * horária esconde a alternância entre veículo acelerando e linha vazia, de modo
 * que o corte real é MAIOR que o calculado. Serve para ordem de grandeza e
 * comparação entre hipóteses, nunca para projeto executivo.
 */

const RECEPTIVITY_LABELS: Record<DcGridReceptivity, string> = {
  "non-receptive": "Não receptiva (subestação a diodo)",
  reversible: "Reversível (inversor de retorno)",
  "storage-backed": "Com armazenamento",
};

/** Perfil diário típico de tração urbana: picos na manhã e no fim da tarde. */
const DEFAULT_TRACTION_PROFILE = [
  120, 90, 70, 60, 60, 140, 380, 720, 900, 780, 620, 600, 640, 620, 640, 700,
  860, 950, 880, 700, 520, 380, 260, 170,
];

const formatNumber = (value: number, digits = 1) =>
  value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

export type DcGridPanelProps = {
  result: SimulationResult;
};

export function DcGridPanel({ result }: DcGridPanelProps) {
  const [requested, setRequested] = useState(false);
  const [nominalBusVoltageV, setNominalBusVoltageV] = useState(750);
  const [converterRatingKw, setConverterRatingKw] = useState(250);
  const [converterEfficiencyPercent, setConverterEfficiencyPercent] =
    useState(97.5);
  const [receptivity, setReceptivity] =
    useState<DcGridReceptivity>("non-receptive");
  const [storageAbsorptionKw, setStorageAbsorptionKw] = useState(150);
  const [standbyPowerKw, setStandbyPowerKw] = useState(0.4);
  const [traction, setTraction] = useState(DEFAULT_TRACTION_PROFILE);

  const configuration: DcGridConfiguration = useMemo(
    () => ({
      nominalBusVoltageV,
      // Faixa usual de tração: -30 % a +20 % da nominal.
      minimumBusVoltageV: Math.round(nominalBusVoltageV * 0.7),
      maximumBusVoltageV: Math.round(nominalBusVoltageV * 1.2),
      converterRatingKw,
      converterEfficiencyPercent,
      receptivity,
      storageAbsorptionKw:
        receptivity === "storage-backed" ? storageAbsorptionKw : undefined,
      standbyPowerKw,
    }),
    [
      nominalBusVoltageV,
      converterRatingKw,
      converterEfficiencyPercent,
      receptivity,
      storageAbsorptionKw,
      standbyPowerKw,
    ],
  );

  const validations = validateDcGrid(configuration);
  const blocking = validations.some(
    (validation) => validation.severity === "error",
  );

  const outcome = useMemo(() => {
    if (!requested || !result.hourlyTrace) return null;
    // A validação é refeita aqui, a partir da configuração memoizada, em vez de
    // depender de um booleano recalculado a cada render — que o compilador do
    // React não consegue provar estável.
    if (
      validateDcGrid(configuration).some(
        (validation) => validation.severity === "error",
      )
    ) {
      return null;
    }
    const steps: DcGridStepInput[] = result.hourlyTrace.map((record) => ({
      // A energia CC depois do cabeamento é o que um conversor CC-CC ligado ao
      // barramento enxergaria: antes do inversor, que aqui não existe.
      availableDcKw: record.afterDcWiringKwh,
      tractionDemandKw: traction[Math.floor(record.hourCenter) % 24],
      busVoltageV: nominalBusVoltageV,
    }));
    return runDcGridHourly(configuration, steps);
  }, [requested, result.hourlyTrace, traction, nominalBusVoltageV, configuration]);

  if (!result.hourlyTrace?.length) {
    return (
      <p className="dc-grid-note">
        A rede CC precisa da geração hora a hora. Rode a simulação nesta tela
        para gerar o traço horário.
      </p>
    );
  }

  return (
    <div className="dc-grid-panel">
      <div className="preliminary-grid">
        <label>
          <span>Tensão nominal do barramento (V)</span>
          <select
            className="year-select"
            onChange={(event) =>
              setNominalBusVoltageV(Number(event.target.value))
            }
            value={nominalBusVoltageV}
          >
            <option value={600}>600 V</option>
            <option value={750}>750 V</option>
            <option value={1500}>1500 V</option>
          </select>
        </label>
        <label>
          <span>Conversor CC-CC (kW)</span>
          <input
            className="year-select"
            min={0}
            onChange={(event) =>
              setConverterRatingKw(Number(event.target.value))
            }
            step={10}
            type="number"
            value={converterRatingKw}
          />
        </label>
        <label>
          <span>Rendimento do conversor (%)</span>
          <input
            className="year-select"
            max={100}
            min={0}
            onChange={(event) =>
              setConverterEfficiencyPercent(Number(event.target.value))
            }
            step={0.1}
            type="number"
            value={converterEfficiencyPercent}
          />
        </label>
        <label>
          <span>Consumo em espera (kW)</span>
          <input
            className="year-select"
            min={0}
            onChange={(event) => setStandbyPowerKw(Number(event.target.value))}
            step={0.1}
            type="number"
            value={standbyPowerKw}
          />
        </label>
        <label>
          <span>Receptividade da rede</span>
          <select
            className="year-select"
            onChange={(event) =>
              setReceptivity(event.target.value as DcGridReceptivity)
            }
            value={receptivity}
          >
            {(
              Object.keys(RECEPTIVITY_LABELS) as DcGridReceptivity[]
            ).map((kind) => (
              <option key={kind} value={kind}>
                {RECEPTIVITY_LABELS[kind]}
              </option>
            ))}
          </select>
        </label>
        {receptivity === "storage-backed" ? (
          <label>
            <span>Absorção do armazenamento (kW)</span>
            <input
              className="year-select"
              min={0}
              onChange={(event) =>
                setStorageAbsorptionKw(Number(event.target.value))
              }
              step={10}
              type="number"
              value={storageAbsorptionKw}
            />
          </label>
        ) : null}
      </div>

      <fieldset className="dc-grid-profile">
        <legend>Demanda de tração por hora do dia (kW)</legend>
        <p className="dc-grid-note">
          O mesmo perfil é aplicado a todos os dias do ano. Valores negativos
          representam frenagem regenerativa devolvendo energia ao barramento.
        </p>
        <div className="dc-grid-hours">
          {traction.map((value, hour) => (
            <label key={hour}>
              <span>{String(hour).padStart(2, "0")}h</span>
              <input
                className="year-select"
                onChange={(event) =>
                  setTraction((current) =>
                    current.map((entry, index) =>
                      index === hour ? Number(event.target.value) : entry,
                    ),
                  )
                }
                step={10}
                type="number"
                value={value}
              />
            </label>
          ))}
        </div>
      </fieldset>

      {validations.map((validation) => (
        <p
          className={`dc-grid-validation dc-grid-${validation.severity}`}
          key={validation.id}
        >
          {validation.message}
        </p>
      ))}

      {!requested ? (
        <button
          className="button button-secondary"
          disabled={blocking}
          onClick={() => setRequested(true)}
          type="button"
        >
          Calcular aproveitamento na rede CC
        </button>
      ) : null}

      {outcome ? (
        <>
          <div className="preliminary-metrics">
            <article>
              <span>Entregue ao barramento</span>
              <strong>{formatNumber(outcome.deliveredKwh / 1000, 1)} MWh</strong>
            </article>
            <article>
              <span>Cortado por falta de carga</span>
              <strong>{formatNumber(outcome.curtailedKwh / 1000, 1)} MWh</strong>
            </article>
            <article>
              <span>Aproveitamento</span>
              <strong>
                {formatNumber(outcome.utilisationFraction * 100, 1)} %
              </strong>
            </article>
            <article>
              <span>Perda no conversor</span>
              <strong>
                {formatNumber(outcome.converterLossKwh / 1000, 2)} MWh
              </strong>
            </article>
            <article>
              <span>Horas com corte</span>
              <strong>{outcome.curtailedHours} h</strong>
            </article>
            {outcome.storedKwh > 0 ? (
              <article>
                <span>Absorvido pelo armazenamento</span>
                <strong>{formatNumber(outcome.storedKwh / 1000, 1)} MWh</strong>
              </article>
            ) : null}
          </div>

          <ul className="preliminary-limitations">
            <li>
              {DC_GRID_MODEL_VERSION} ·{" "}
              {RECEPTIVITY_LABELS[outcome.receptivity]}
            </li>
            {outcome.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
            {DC_GRID_LIMITATIONS.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

export default DcGridPanel;
