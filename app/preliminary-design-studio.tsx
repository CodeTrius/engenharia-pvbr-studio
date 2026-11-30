"use client";

import { useMemo, useState } from "react";
import {
  DEFAULT_PERFORMANCE_RATIO,
  PRELIMINARY_DESIGN_LIMITATIONS,
  PRELIMINARY_DESIGN_VERSION,
  runPreliminaryDesign,
  type PreliminaryTarget,
} from "./preliminary-design";
import {
  CLIMATE_SITES,
  generateDemonstrationClimate,
  type ClimateSite,
} from "./simulation";

/**
 * Pré-dimensionamento rápido.
 *
 * Existe para a primeira conversa com o cliente, antes de haver projeto: entra
 * local, doze médias mensais e um alvo, sai ordem de grandeza em segundos. Não
 * substitui a simulação horária e a tela diz isso o tempo todo, porque o risco
 * desta ferramenta não é errar — é ser levada a sério demais.
 *
 * As médias mensais são o dado que manda no resultado. As pré-carregadas vêm
 * da mesma série de demonstração que o resto do programa usa, e por isso são
 * DEMONSTRATIVAS. Quem for propor alguma coisa substitui pelos valores do
 * Atlas Brasileiro ou do INMET para o município.
 */

const MONTH_LABELS = [
  "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
];

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Médias mensais a partir da série gerada para o sítio.
 *
 * Agregar a própria série, em vez de deduzir dos fatores de céu, evita um
 * segundo modelo de irradiação capaz de discordar do primeiro.
 */
function monthlyDailyGhiFor(site: ClimateSite) {
  const dataset = generateDemonstrationClimate(site);
  const totals = new Array(12).fill(0);
  for (const record of dataset.records) {
    totals[record.month - 1] += record.ghiWm2 / 1000;
  }
  return totals.map((total, index) =>
    Number((total / DAYS_IN_MONTH[index]).toFixed(2)),
  );
}

const formatNumber = (value: number, digits = 1) =>
  value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

export type PreliminaryDesignStudioProps = {
  onBack: () => void;
};

export function PreliminaryDesignStudio({
  onBack,
}: PreliminaryDesignStudioProps) {
  const [siteId, setSiteId] = useState(CLIMATE_SITES[0].id);
  const site =
    CLIMATE_SITES.find((entry) => entry.id === siteId) ?? CLIMATE_SITES[0];

  const [monthly, setMonthly] = useState(() => monthlyDailyGhiFor(site));
  const [monthlyTouched, setMonthlyTouched] = useState(false);
  const [tiltDeg, setTiltDeg] = useState(Math.round(Math.abs(site.latitude)));
  const [azimuthDeg, setAzimuthDeg] = useState(site.latitude < 0 ? 0 : 180);
  const [targetKind, setTargetKind] =
    useState<PreliminaryTarget["kind"]>("annual-consumption");
  const [capacityKwp, setCapacityKwp] = useState(75);
  const [annualKwh, setAnnualKwh] = useState(120000);
  const [areaM2, setAreaM2] = useState(400);
  const [performanceRatio, setPerformanceRatio] = useState(
    DEFAULT_PERFORMANCE_RATIO,
  );
  const [moduleEfficiencyPercent, setModuleEfficiencyPercent] = useState(21.5);

  const selectSite = (nextId: string) => {
    const nextSite =
      CLIMATE_SITES.find((entry) => entry.id === nextId) ?? CLIMATE_SITES[0];
    setSiteId(nextId);
    setTiltDeg(Math.round(Math.abs(nextSite.latitude)));
    setAzimuthDeg(nextSite.latitude < 0 ? 0 : 180);
    // Valores digitados à mão não são sobrescritos por troca de cidade: quem
    // trouxe dados do Atlas não pode perdê-los por um clique no seletor.
    if (!monthlyTouched) setMonthly(monthlyDailyGhiFor(nextSite));
  };

  const target: PreliminaryTarget = useMemo(() => {
    if (targetKind === "capacity") return { kind: "capacity", capacityKwp };
    if (targetKind === "available-area")
      return { kind: "available-area", areaM2 };
    return { kind: "annual-consumption", annualKwh };
  }, [targetKind, capacityKwp, annualKwh, areaM2]);

  const { result, errors } = useMemo(
    () =>
      runPreliminaryDesign({
        latitude: site.latitude,
        longitude: site.longitude,
        timeZone: site.timeZone,
        monthlyDailyGhiKwhM2: monthly,
        tiltDeg,
        azimuthDeg,
        target,
        performanceRatio,
        moduleEfficiencyPercent,
      }),
    [
      site,
      monthly,
      tiltDeg,
      azimuthDeg,
      target,
      performanceRatio,
      moduleEfficiencyPercent,
    ],
  );

  const peakMonthly = Math.max(
    ...(result?.months.map((month) => month.monthlyEnergyKwh) ?? [1]),
    1,
  );

  return (
    <>
      <header className="topbar">
        <div className="page-title">
          <span className="eyebrow">FERRAMENTA · SEM PROJETO</span>
          <h1>Pré-dimensionamento rápido</h1>
        </div>
        <div className="topbar-actions">
          <button className="button button-secondary" type="button" onClick={onBack}>
            Voltar
          </button>
        </div>
      </header>

      <div className="dashboard-content preliminary-studio">
        <section className="panel preliminary-panel">
          <header className="results-section-heading">
            <div>
              <span className="eyebrow">01 · RECURSO</span>
              <h2>Local e irradiação mensal</h2>
            </div>
            <small>{PRELIMINARY_DESIGN_VERSION}</small>
          </header>

          <div className="preliminary-grid">
            <label>
              <span>Cidade de referência</span>
              <select
                className="year-select"
                onChange={(event) => selectSite(event.target.value)}
                value={siteId}
              >
                {CLIMATE_SITES.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.city} · {entry.state}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Inclinação (°)</span>
              <input
                className="year-select"
                max={90}
                min={0}
                onChange={(event) => setTiltDeg(Number(event.target.value))}
                step={1}
                type="number"
                value={tiltDeg}
              />
            </label>
            <label>
              <span>Azimute (°, 0 = norte)</span>
              <input
                className="year-select"
                max={360}
                min={0}
                onChange={(event) => setAzimuthDeg(Number(event.target.value))}
                step={5}
                type="number"
                value={azimuthDeg}
              />
            </label>
          </div>

          <p className="preliminary-source-note">
            {monthlyTouched
              ? "Valores informados por você."
              : "Valores demonstrativos, gerados pelo próprio programa. Substitua pelos do Atlas Brasileiro ou do INMET antes de propor qualquer coisa."}
          </p>

          <div className="preliminary-months">
            {monthly.map((value, index) => (
              <label key={MONTH_LABELS[index]}>
                <span>{MONTH_LABELS[index]}</span>
                <input
                  className="year-select"
                  max={12}
                  min={0}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    setMonthlyTouched(true);
                    setMonthly((current) =>
                      current.map((entry, currentIndex) =>
                        currentIndex === index ? next : entry,
                      ),
                    );
                  }}
                  step={0.1}
                  type="number"
                  value={value}
                />
              </label>
            ))}
          </div>
          <p className="preliminary-hint">
            Irradiação global horizontal média diária, em kWh/m²/dia.
          </p>
        </section>

        <section className="panel preliminary-panel">
          <header className="results-section-heading">
            <div>
              <span className="eyebrow">02 · ALVO</span>
              <h2>O que você quer dimensionar</h2>
            </div>
          </header>

          <div className="losses-segmented-control">
            {(
              [
                ["annual-consumption", "Cobrir um consumo"],
                ["capacity", "Uma potência dada"],
                ["available-area", "Uma área disponível"],
              ] as const
            ).map(([kind, label]) => (
              <label key={kind}>
                <input
                  checked={targetKind === kind}
                  name="preliminary-target"
                  onChange={() => setTargetKind(kind)}
                  type="radio"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div className="preliminary-grid">
            {targetKind === "annual-consumption" ? (
              <label>
                <span>Consumo anual (kWh)</span>
                <input
                  className="year-select"
                  min={0}
                  onChange={(event) => setAnnualKwh(Number(event.target.value))}
                  step={100}
                  type="number"
                  value={annualKwh}
                />
              </label>
            ) : null}
            {targetKind === "capacity" ? (
              <label>
                <span>Potência CC (kWp)</span>
                <input
                  className="year-select"
                  min={0}
                  onChange={(event) => setCapacityKwp(Number(event.target.value))}
                  step={1}
                  type="number"
                  value={capacityKwp}
                />
              </label>
            ) : null}
            {targetKind === "available-area" ? (
              <label>
                <span>Área de módulos (m²)</span>
                <input
                  className="year-select"
                  min={0}
                  onChange={(event) => setAreaM2(Number(event.target.value))}
                  step={5}
                  type="number"
                  value={areaM2}
                />
              </label>
            ) : null}
            <label>
              <span>Desempenho global</span>
              <input
                className="year-select"
                max={0.95}
                min={0.4}
                onChange={(event) =>
                  setPerformanceRatio(Number(event.target.value))
                }
                step={0.01}
                type="number"
                value={performanceRatio}
              />
            </label>
            <label>
              <span>Rendimento do módulo (%)</span>
              <input
                className="year-select"
                max={30}
                min={5}
                onChange={(event) =>
                  setModuleEfficiencyPercent(Number(event.target.value))
                }
                step={0.1}
                type="number"
                value={moduleEfficiencyPercent}
              />
            </label>
          </div>
        </section>

        {result ? (
          <section className="panel preliminary-panel">
            <header className="results-section-heading">
              <div>
                <span className="eyebrow">03 · ORDEM DE GRANDEZA</span>
                <h2>Resultado preliminar</h2>
              </div>
              <small>Dias representativos de Klein · um por mês</small>
            </header>

            <div className="preliminary-metrics">
              <article>
                <span>Potência CC</span>
                <strong>{formatNumber(result.capacityKwp, 2)} kWp</strong>
              </article>
              <article>
                <span>Energia anual</span>
                <strong>{formatNumber(result.annualEnergyKwh, 0)} kWh</strong>
              </article>
              <article>
                <span>Produtividade</span>
                <strong>
                  {formatNumber(result.specificYieldKwhKwp, 0)} kWh/kWp
                </strong>
              </article>
              <article>
                <span>Área de módulos</span>
                <strong>{formatNumber(result.moduleAreaM2, 0)} m²</strong>
              </article>
              <article>
                <span>Irradiação no plano</span>
                <strong>
                  {formatNumber(result.annualPoaKwhM2, 0)} kWh/m²
                </strong>
              </article>
              {result.consumptionCoverage ? (
                <article>
                  <span>Cobertura do consumo</span>
                  <strong>
                    {formatNumber(
                      result.consumptionCoverage.coverageFraction * 100,
                      1,
                    )}{" "}
                    %
                  </strong>
                </article>
              ) : null}
            </div>

            <div className="preliminary-bars">
              {result.months.map((month) => (
                <div className="monthly-energy-column" key={month.month}>
                  <span
                    className="monthly-bar-track"
                    title={`${MONTH_LABELS[month.month - 1]}: ${formatNumber(month.monthlyEnergyKwh, 0)} kWh`}
                  >
                    <i
                      style={{
                        height: `${Math.max(2, (month.monthlyEnergyKwh / peakMonthly) * 100)}%`,
                      }}
                    />
                  </span>
                  <small>{MONTH_LABELS[month.month - 1]}</small>
                </div>
              ))}
            </div>

            <ul className="preliminary-limitations">
              {result.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
              {PRELIMINARY_DESIGN_LIMITATIONS.map((limitation) => (
                <li key={limitation}>{limitation}</li>
              ))}
            </ul>
          </section>
        ) : (
          <section className="panel preliminary-panel">
            <p className="preliminary-error">
              {errors[0]?.message ?? "Revise as entradas."}
            </p>
          </section>
        )}
      </div>
    </>
  );
}

export default PreliminaryDesignStudio;
