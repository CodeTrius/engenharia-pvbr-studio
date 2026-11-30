import { useEffect, useRef, useState } from "react";
import type { SolarProject } from "./dashboard";
import {
  type EconomicConfiguration,
  type EnergyUncertaintyBudget,
  DEFAULT_ECONOMIC_CONFIGURATION,
  DEFAULT_UNCERTAINTY_BUDGET,
} from "./economic";
import {
  BRAZILIAN_CONTRACT_MODELS,
  BRAZILIAN_TAX_LIMITATIONS,
  DEFAULT_BRAZILIAN_TAX_CONFIGURATION,
  type BrazilianFinancingConfiguration,
  type BrazilianTaxConfiguration,
} from "./brazilian-tax";
import {
  BRAZILIAN_ICMS_LIMITATIONS,
  BRAZILIAN_ICMS_REFERENCE_DATE,
  BRAZILIAN_ICMS_REFERENCE_TABLE,
  defaultIcmsConfiguration,
  referenceRatePercent,
  type BrazilianIcmsConfiguration,
  type BrazilianState,
} from "./brazilian-icms";

/** Ponto de partida da linha, conferível — não é cotação de nenhum agente. */
const DEFAULT_FINANCING: BrazilianFinancingConfiguration = {
  line: "finame-baixo-carbono",
  baseRatePercent: 10,
  inflationIndexed: false,
  bndesSpreadPercent: 1.3,
  agentSpreadPercent: 3,
};
import {
  BRAZILIAN_DG_REGULATION_VERSION,
  DEFAULT_BRAZILIAN_SCEE_CONFIGURATION,
  validateBrazilianSceeConfiguration,
  type BrazilianSceeConfiguration,
  type BrazilianSceeConsumerUnit,
  type BrazilianGroupATariffProfile,
} from "./brazilian-regulation";
import {
  INVOICE_IMPORT_LIMITATIONS,
  checkInvoiceAgainstHomologated,
  parseInvoiceText,
  type InvoiceField,
  type ParsedInvoice,
} from "./invoice-import";
import {
  aneelTariffToSceeFields,
  findAneelTariff,
  listAneelDistributors,
  type AneelDistributor,
  type AneelTariffResult,
} from "./catalog/aneel-tariffs";

const MONTH_LABELS = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
];

function defaultGroupATariff(
  annualConsumptionKwh: number,
  energyTariffRskWh: number,
): BrazilianGroupATariffProfile {
  return {
    modality: "green",
    monthlyConsumptionPeakKwh: Array(12).fill(0),
    monthlyConsumptionOffPeakKwh: Array(12).fill(
      Number((Math.max(0, annualConsumptionKwh) / 12).toFixed(3)),
    ),
    teEnergyPeakRskWh: 0,
    teEnergyOffPeakRskWh: 0,
    energyTariffPeakRskWh: Math.max(0, energyTariffRskWh),
    energyTariffOffPeakRskWh: Math.max(0, energyTariffRskWh),
    monthlyMeasuredDemandPeakKw: Array(12).fill(0),
    monthlyMeasuredDemandOffPeakKw: Array(12).fill(0),
    contractedDemandOffPeakKw: 30,
    demandTariffOffPeakRskW: 0,
  };
}

export interface EconomicStudioProps {
  project: SolarProject;
  onSave: (configuration: EconomicConfiguration) => void;
  onBack: () => void;
}

function readNumber(value: string, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export default function EconomicStudio({
  project,
  onSave,
  onBack,
}: EconomicStudioProps) {
  const [config, setConfig] = useState<EconomicConfiguration>(() => ({
    ...DEFAULT_ECONOMIC_CONFIGURATION,
    ...(project.economic ?? {}),
    schemaVersion: 4,
    ...(project.economic?.scee
      ? {
          scee: {
            ...DEFAULT_BRAZILIAN_SCEE_CONFIGURATION,
            ...project.economic.scee,
            schemaVersion: 1,
            regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
            consumerUnits: project.economic.scee.consumerUnits.map((unit) => ({
              ...unit,
              monthlyConsumptionKwh: unit.monthlyConsumptionKwh
                ? [...unit.monthlyConsumptionKwh]
                : undefined,
              groupATariff: unit.groupATariff
                ? {
                    ...unit.groupATariff,
                    monthlyConsumptionPeakKwh: Array.isArray(
                      unit.groupATariff.monthlyConsumptionPeakKwh,
                    )
                      ? [...unit.groupATariff.monthlyConsumptionPeakKwh]
                      : Array(12).fill(0),
                    monthlyConsumptionOffPeakKwh: Array.isArray(
                      unit.groupATariff.monthlyConsumptionOffPeakKwh,
                    )
                      ? [...unit.groupATariff.monthlyConsumptionOffPeakKwh]
                      : Array(12).fill(0),
                    monthlyMeasuredDemandPeakKw: Array.isArray(
                      unit.groupATariff.monthlyMeasuredDemandPeakKw,
                    )
                      ? [...unit.groupATariff.monthlyMeasuredDemandPeakKw]
                      : Array(12).fill(0),
                    monthlyMeasuredDemandOffPeakKw: Array.isArray(
                      unit.groupATariff.monthlyMeasuredDemandOffPeakKw,
                    )
                      ? [...unit.groupATariff.monthlyMeasuredDemandOffPeakKw]
                      : Array(12).fill(0),
                  }
                : undefined,
            })),
          },
        }
      : {}),
    uncertaintyBudget: {
      ...DEFAULT_UNCERTAINTY_BUDGET,
      ...(project.economic?.uncertaintyBudget ?? {}),
    },
  }));
  const climatePxx = project.engineeringStudy?.lastClimatePxx;
  const climatePxxIsCurrent = Boolean(
    climatePxx &&
      project.simulation?.inputFingerprint &&
      climatePxx.referenceSimulationInputFingerprint ===
        project.simulation.inputFingerprint,
  );
  const empiricalPxxActive =
    (config.pxxMethod ?? "auto") === "auto" &&
    climatePxxIsCurrent &&
    (climatePxx?.sampleCount ?? 0) >= 2;

  const updateNumber = (field: keyof EconomicConfiguration, value: string) => {
    setConfig((prev) => ({
      ...prev,
      [field]: readNumber(value, prev[field] as number),
    }));
  };

  const updateString = (field: keyof EconomicConfiguration, value: string) => {
    setConfig((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  // O regime só passa a existir quando o projetista escolhe um. Enquanto não
  // escolhe, `brazilianTax` fica ausente e o cálculo antigo segue valendo.
  const updateTax = (
    field: keyof BrazilianTaxConfiguration,
    value: string | number | boolean,
  ) => {
    setConfig((prev) => {
      const current = prev.brazilianTax ?? DEFAULT_BRAZILIAN_TAX_CONFIGURATION;
      const next =
        typeof value === "string" && typeof current[field] === "number"
          ? readNumber(value, current[field] as number)
          : value;
      return { ...prev, brazilianTax: { ...current, [field]: next } };
    });
  };

  const updateFinancing = (
    field: keyof BrazilianFinancingConfiguration,
    value: string | number | boolean,
  ) => {
    setConfig((prev) => {
      const current = prev.brazilianFinancing ?? DEFAULT_FINANCING;
      const next =
        typeof value === "string" && typeof current[field] === "number"
          ? readNumber(value, current[field] as number)
          : value;
      return { ...prev, brazilianFinancing: { ...current, [field]: next } };
    });
  };

  const updateUncertainty = (
    field: keyof EnergyUncertaintyBudget,
    value: string,
  ) => {
    setConfig((prev) => ({
      ...prev,
      uncertaintyBudget: {
        ...DEFAULT_UNCERTAINTY_BUDGET,
        ...(prev.uncertaintyBudget ?? {}),
        [field]: readNumber(
          value,
          (prev.uncertaintyBudget?.[field] ?? DEFAULT_UNCERTAINTY_BUDGET[field]) as number,
        ),
      },
    }));
  };

  const setDetailedSceeEnabled = (enabled: boolean) => {
    setConfig((previous) => ({
      ...previous,
      scee: enabled
        ? {
            ...DEFAULT_BRAZILIAN_SCEE_CONFIGURATION,
            consumerUnits: DEFAULT_BRAZILIAN_SCEE_CONFIGURATION.consumerUnits.map(
              (unit) => ({ ...unit }),
            ),
          }
        : undefined,
    }));
  };

  const updateScee = <Key extends keyof BrazilianSceeConfiguration>(
    field: Key,
    value: BrazilianSceeConfiguration[Key],
  ) => {
    setConfig((previous) => {
      if (!previous.scee) return previous;
      const next = { ...previous.scee, [field]: value };
      if (field === "distributorId") {
        next.consumerUnits = next.consumerUnits.map((unit) => ({
          ...unit,
          distributorId: String(value),
        }));
      }
      return { ...previous, scee: next };
    });
  };

  // O ICMS mora no SCEE porque é ele que governa a energia compensada.
  // Trocar de UF reescreve a alíquota e volta a marcar a origem como
  // tabela: herdar o número da UF anterior seria pior que não ter número.
  const updateIcms = <Key extends keyof BrazilianIcmsConfiguration>(
    field: Key,
    value: BrazilianIcmsConfiguration[Key],
  ) => {
    setConfig((previous) => {
      if (!previous.scee) return previous;
      const current = previous.scee.icms ?? defaultIcmsConfiguration("SP");
      const next = { ...current, [field]: value };
      if (field === "state") {
        next.ratePercent = referenceRatePercent(value as BrazilianState);
        next.rateSource = "reference-table";
      }
      if (field === "ratePercent") {
        next.rateSource = "manual";
      }
      return { ...previous, scee: { ...previous.scee, icms: next } };
    });
  };

  const updateSceeUnit = (
    unitId: string,
    patch: Partial<BrazilianSceeConsumerUnit>,
  ) => {
    setConfig((previous) => previous.scee
      ? {
          ...previous,
          scee: {
            ...previous.scee,
            consumerUnits: previous.scee.consumerUnits.map((unit) =>
              unit.id === unitId ? { ...unit, ...patch } : unit,
            ),
          },
        }
      : previous);
  };

  /**
   * Preenchimento a partir das tarifas homologadas da ANEEL.
   *
   * O SCEE ja calculava certo; o que faltava era a origem dos numeros, que eram
   * digitados. A tarifa entra com a resolucao e a vigencia visiveis, porque
   * homologacao expira — e uma tarifa vencida usada em silencio produz um
   * faturamento errado com aparencia de calculo correto.
   */
  const [aneelDistributors, setAneelDistributors] = useState<AneelDistributor[]>([]);
  const [aneelApplied, setAneelApplied] = useState<Record<string, AneelTariffResult>>({});
  const [aneelBusy, setAneelBusy] = useState<string | null>(null);
  const [aneelMessage, setAneelMessage] = useState<string | null>(null);

  useEffect(() => {
    // A lista de distribuidoras e pequena; o arquivo grande so e lido quando
    // alguem abre esta tela.
    let cancelled = false;
    void listAneelDistributors().then((entries) => {
      if (!cancelled) setAneelDistributors(entries);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const applyAneelTariff = async (
    unit: BrazilianSceeConsumerUnit,
    distributorSigla: string,
  ) => {
    if (!distributorSigla) return;
    setAneelBusy(unit.id);
    setAneelMessage(null);
    // Grupo B residencial convencional, e Grupo A na modalidade escolhida.
    const query =
      unit.tariffGroup === "A"
        ? {
            distributorSigla,
            subgroup: "A4",
            modality:
              unit.groupATariff?.modality === "blue" ? "Azul" : "Verde",
          }
        : {
            distributorSigla,
            subgroup: "B1",
            modality: "Convencional",
            subclass: "Residencial",
          };
    const result = await findAneelTariff(query);
    setAneelBusy(null);
    if (!result) {
      setAneelMessage(
        `${distributorSigla} nao publica ${query.subgroup} ${query.modality} no recorte vigente.`,
      );
      return;
    }
    const fields = aneelTariffToSceeFields(result);
    if (unit.tariffGroup === "A") {
      updateGroupATariff(unit, {
        ...(fields.teEnergyPeakRskWh !== null
          ? { teEnergyPeakRskWh: fields.teEnergyPeakRskWh }
          : {}),
        ...(fields.teEnergyOffPeakRskWh !== null
          ? { teEnergyOffPeakRskWh: fields.teEnergyOffPeakRskWh }
          : {}),
        ...(fields.energyTariffPeakRskWh !== null
          ? { energyTariffPeakRskWh: fields.energyTariffPeakRskWh }
          : {}),
        ...(fields.energyTariffOffPeakRskWh !== null
          ? { energyTariffOffPeakRskWh: fields.energyTariffOffPeakRskWh }
          : {}),
        ...(fields.demandTariffPeakRskW !== null
          ? { demandTariffPeakRskW: fields.demandTariffPeakRskW }
          : {}),
        ...(fields.demandTariffOffPeakRskW !== null
          ? { demandTariffOffPeakRskW: fields.demandTariffOffPeakRskW }
          : {}),
      });
    } else if (fields.energyTariffRskWh !== null) {
      updateSceeUnit(unit.id, {
        distributorId: distributorSigla,
        energyTariffRskWh: Number(fields.energyTariffRskWh.toFixed(5)),
      });
    }
    setAneelApplied((current) => ({ ...current, [unit.id]: result }));
  };

  /**
   * Leitura de fatura. O extrator e heuristico, entao nada entra no projeto
   * sozinho: a tela mostra o que leu, de onde leu, e o projetista aplica.
   */
  const [invoiceText, setInvoiceText] = useState("");
  const [invoiceUnitId, setInvoiceUnitId] = useState<string | null>(null);
  const [invoiceParsed, setInvoiceParsed] = useState<ParsedInvoice | null>(null);
  const [invoiceCheck, setInvoiceCheck] = useState<string | null>(null);

  const [invoicePdfState, setInvoicePdfState] = useState<string | null>(null);
  const [invoicePdfBusy, setInvoicePdfBusy] = useState(false);
  const invoiceRequestIdRef = useRef(0);
  const invoiceAbortControllerRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      invoiceAbortControllerRef.current?.abort();
    },
    [],
  );

  const cancelInvoicePdf = () => {
    if (!invoiceAbortControllerRef.current) return;
    invoiceAbortControllerRef.current.abort();
    invoiceAbortControllerRef.current = null;
    invoiceRequestIdRef.current += 1;
    setInvoicePdfBusy(false);
    setInvoicePdfState("Leitura do PDF cancelada.");
  };

  /**
   * PDF: a extracao roda sob demanda, e a biblioteca so e baixada quando
   * alguem escolhe um arquivo. Fatura digitalizada nao tem camada de texto, e
   * o erro diz isso — "nenhum campo encontrado" faria parecer extrator ruim.
   */
  const doParseInvoice = async (
    unit: BrazilianSceeConsumerUnit,
    text: string,
    requestId: number,
  ) => {
    if (!text.trim() || requestId !== invoiceRequestIdRef.current) return;
    const siglas = aneelDistributors.map((entry) => entry.sigla);
    const parsed = parseInvoiceText(text, siglas);
    if (requestId !== invoiceRequestIdRef.current) return;
    setInvoiceParsed(parsed);
    setInvoiceUnitId(unit.id);
    setInvoiceCheck(null);

    // A fatura diz o que foi cobrado; a ANEEL diz o que foi homologado. A
    // divergencia entre os dois e informacao, venha de erro de leitura ou de
    // erro de conta.
    if (parsed.distributor.value && parsed.impliedTariffRsPerKwh) {
      const tariff = await findAneelTariff({
        distributorSigla: parsed.distributor.value,
        subgroup: "B1",
        modality: "Convencional",
        subclass: "Residencial",
      });
      if (requestId !== invoiceRequestIdRef.current) return;
      if (tariff) {
        const homologated = aneelTariffToSceeFields(tariff).energyTariffRskWh;
        if (homologated) {
          setInvoiceCheck(
            checkInvoiceAgainstHomologated(
              parsed.impliedTariffRsPerKwh,
              homologated,
            ).note,
          );
        }
      }
    }
  };

  const readInvoicePdf = async (
    unit: BrazilianSceeConsumerUnit,
    file: File | undefined,
  ) => {
    if (!file) return;

    invoiceAbortControllerRef.current?.abort();
    const controller = new AbortController();
    invoiceAbortControllerRef.current = controller;
    const requestId = ++invoiceRequestIdRef.current;

    setInvoiceUnitId(unit.id);
    setInvoiceParsed(null);
    setInvoiceCheck(null);
    setInvoiceText("");
    setInvoicePdfBusy(true);
    setInvoicePdfState("Abrindo " + file.name + ".");

    try {
      const { extractPdfText } = await import("./invoice-pdf");
      if (requestId !== invoiceRequestIdRef.current) return;

      const { result, errors } = await extractPdfText(file, file.name, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (
            requestId !== invoiceRequestIdRef.current ||
            controller.signal.aborted
          ) {
            return;
          }
          const percentage =
            typeof progress.progress === "number"
              ? " " + Math.round(progress.progress * 100) + "%"
              : "";
          setInvoicePdfState(progress.message + percentage);
        },
      });
      if (
        requestId !== invoiceRequestIdRef.current ||
        controller.signal.aborted
      ) {
        return;
      }
      if (!result) {
        setInvoicePdfState(
          errors[0]?.message ?? "O PDF não pôde ser lido.",
        );
        return;
      }

      setInvoicePdfState(result.warnings.join(" "));
      setInvoiceText(result.text);
      await doParseInvoice(unit, result.text, requestId);
    } catch (error) {
      if (
        requestId === invoiceRequestIdRef.current &&
        !controller.signal.aborted
      ) {
        setInvoicePdfState(
          "O PDF não pôde ser processado: " +
            (error instanceof Error ? error.message : "erro desconhecido"),
        );
      }
    } finally {
      if (requestId === invoiceRequestIdRef.current) {
        setInvoicePdfBusy(false);
        if (invoiceAbortControllerRef.current === controller) {
          invoiceAbortControllerRef.current = null;
        }
      }
    }
  };

  const readInvoice = async (unit: BrazilianSceeConsumerUnit) => {
    invoiceAbortControllerRef.current?.abort();
    invoiceAbortControllerRef.current = null;
    setInvoicePdfBusy(false);
    const requestId = ++invoiceRequestIdRef.current;
    setInvoiceUnitId(unit.id);
    setInvoiceParsed(null);
    setInvoiceCheck(null);
    setInvoicePdfState(null);
    await doParseInvoice(unit, invoiceText, requestId);
  };

  const applyInvoice = (unit: BrazilianSceeConsumerUnit) => {
    if (!invoiceParsed || invoiceUnitId !== unit.id) return;
    const parsed = invoiceParsed;
    const total =
      parsed.consumptionKwh.value ??
      (parsed.consumptionPeakKwh.value ?? 0) +
        (parsed.consumptionOffPeakKwh.value ?? 0);
    // So o que foi lido de fato: campo ausente nao sobrescreve o que ja existe.
    updateSceeUnit(unit.id, {
      ...(total ? { annualConsumptionKwh: Math.round(total * 12) } : {}),
      ...(parsed.distributor.value
        ? { distributorId: parsed.distributor.value }
        : {}),
      ...(parsed.tariffGroup.value ? { tariffGroup: parsed.tariffGroup.value } : {}),
    });
    if (parsed.tariffGroup.value === "A") {
      updateGroupATariff(unit, {
        ...(parsed.contractedDemandKw.value !== null
          ? { contractedDemandOffPeakKw: parsed.contractedDemandKw.value }
          : {}),
      });
    }
  };

  const updateGroupATariff = (
    unit: BrazilianSceeConsumerUnit,
    patch: Partial<BrazilianGroupATariffProfile>,
  ) => {
    updateSceeUnit(unit.id, {
      groupATariff: {
        ...(unit.groupATariff ?? defaultGroupATariff(
          unit.annualConsumptionKwh,
          unit.energyTariffRskWh,
        )),
        ...patch,
      },
    });
  };

  const updateGroupAMonth = (
    unit: BrazilianSceeConsumerUnit,
    field: keyof Pick<
      BrazilianGroupATariffProfile,
      | "monthlyConsumptionPeakKwh"
      | "monthlyConsumptionOffPeakKwh"
      | "monthlyMeasuredDemandPeakKw"
      | "monthlyMeasuredDemandOffPeakKw"
    >,
    monthIndex: number,
    value: string,
  ) => {
    const profile = unit.groupATariff ?? defaultGroupATariff(
      unit.annualConsumptionKwh,
      unit.energyTariffRskWh,
    );
    const values = [...profile[field]];
    values[monthIndex] = readNumber(value, values[monthIndex]);
    const next = { ...profile, [field]: values };
    const isConsumption =
      field === "monthlyConsumptionPeakKwh" ||
      field === "monthlyConsumptionOffPeakKwh";
    updateSceeUnit(unit.id, {
      groupATariff: next,
      ...(isConsumption
        ? {
            annualConsumptionKwh:
              next.monthlyConsumptionPeakKwh.reduce((sum, item) => sum + item, 0) +
              next.monthlyConsumptionOffPeakKwh.reduce((sum, item) => sum + item, 0),
          }
        : {}),
    });
  };

  const addSceeUnit = () => {
    setConfig((previous) => {
      if (!previous.scee) return previous;
      const usedIds = new Set(previous.scee.consumerUnits.map((unit) => unit.id));
      let index = previous.scee.consumerUnits.length + 1;
      while (usedIds.has(`uc-beneficiaria-${index}`)) index += 1;
      const id = `uc-beneficiaria-${index}`;
      return {
        ...previous,
        scee: {
          ...previous.scee,
          consumerUnits: [
            ...previous.scee.consumerUnits,
            {
              id,
              label: `UC beneficiária ${index}`,
              distributorId: previous.scee.distributorId,
              tariffGroup: "B",
              annualConsumptionKwh: 0,
              energyTariffRskWh: previous.energyTariff,
              minimumBillKwhPerMonth: 30,
              allocationPercent: 0,
              priority: index,
              otherNonCompensableRskWh: 0,
            },
          ],
        },
      };
    });
  };

  const removeSceeUnit = (unitId: string) => {
    setConfig((previous) => previous.scee && unitId !== previous.scee.generatorUnitId
      ? {
          ...previous,
          scee: {
            ...previous.scee,
            consumerUnits: previous.scee.consumerUnits.filter(
              (unit) => unit.id !== unitId,
            ),
          },
        }
      : previous);
  };

  const distributeAnnualConsumption = (unit: BrazilianSceeConsumerUnit) => {
    const monthly = Number((Math.max(0, unit.annualConsumptionKwh) / 12).toFixed(3));
    updateSceeUnit(unit.id, {
      monthlyConsumptionKwh: Array.from({ length: 12 }, () => monthly),
    });
  };

  const updateMonthlyConsumption = (
    unit: BrazilianSceeConsumerUnit,
    monthIndex: number,
    value: string,
  ) => {
    const current = unit.monthlyConsumptionKwh?.length === 12
      ? [...unit.monthlyConsumptionKwh]
      : Array.from({ length: 12 }, () => 0);
    current[monthIndex] = readNumber(value, current[monthIndex]);
    updateSceeUnit(unit.id, { monthlyConsumptionKwh: current });
  };

  const sceeIssues = config.scee
    ? validateBrazilianSceeConfiguration(config.scee)
    : [];
  const sceeHasErrors = sceeIssues.some((issue) => issue.severity === "error");

  const handleSave = () => {
    onSave(config);
  };

  return (
    <div className="workspace-panel">
      <header className="panel-header">
        <button type="button" className="button button-text" onClick={onBack}>
          ← Voltar
        </button>
        <h2>Análise Econômica</h2>
        <div className="panel-actions">
          {/* O motivo do bloqueio existia, mas no fim da seção do SCEE — longe
              daqui. Quem clicava via um botão morto e nenhuma explicação sem
              rolar a página inteira. Agora o primeiro erro vem junto do botão. */}
          {sceeHasErrors ? (
            <span className="save-block-reason" role="status">
              {sceeIssues.find((issue) => issue.severity === "error")?.message}
            </span>
          ) : null}
          <button type="button" className="button button-primary" disabled={sceeHasErrors} onClick={handleSave}>
            Salvar viabilidade
          </button>
        </div>
      </header>
      
      <div className="panel-content scrollable">
        <div className="system-designer-layout" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2rem", padding: "1rem" }}>
          <section className="panel system-section">
            <header className="system-section-heading">
              <span>01</span>
              <div>
                <h2>Custos (CAPEX e OPEX)</h2>
                <p>Estimativa de investimento inicial e manutenção.</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem" }}>
              <label className="field">
                <span>CAPEX (Investimento Total) R$</span>
                <input
                  type="number"
                  step="1000"
                  min="0"
                  value={config.capexTotal ?? 0}
                  onChange={(e) => updateNumber("capexTotal", e.target.value)}
                />
              </label>
              <label className="field">
                <span>OPEX Anual (Manutenção) R$</span>
                <input
                  type="number"
                  step="100"
                  min="0"
                  value={config.opexAnnual}
                  onChange={(e) => updateNumber("opexAnnual", e.target.value)}
                />
              </label>
              <label className="field">
                <span>Inflação OPEX (% ao ano)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={config.opexInflationPercent}
                  onChange={(e) => updateNumber("opexInflationPercent", e.target.value)}
                />
              </label>
            </div>
          </section>

          <section className="panel system-section">
            <header className="system-section-heading">
              <span>02</span>
              <div>
                <h2>Receitas e Premissas</h2>
                <p>Tarifa de energia, inflação e taxa de desconto.</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem" }}>
              <label className="field">
                <span>Tarifa de Energia (R$/kWh)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={config.energyTariff}
                  onChange={(e) => updateNumber("energyTariff", e.target.value)}
                />
              </label>
              <label className="field">
                <span>Inflação Energética (% a.a.)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={config.energyInflationPercent}
                  onChange={(e) => updateNumber("energyInflationPercent", e.target.value)}
                />
              </label>
              <label className="field">
                <span>Taxa de Desconto (TMA) %</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={config.discountRatePercent}
                  onChange={(e) => updateNumber("discountRatePercent", e.target.value)}
                />
              </label>
              <label className="field">
                <span>Degradação Anual (% a.a.)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="5"
                  value={config.annualDegradationPercent}
                  onChange={(e) => updateNumber("annualDegradationPercent", e.target.value)}
                />
              </label>
              <label className="field">
                <span>Degradação inicial do ano 1 (%)</span>
                <input type="number" step="0.1" min="0" max="10" value={config.firstYearDegradationPercent ?? 0} onChange={(e) => updateNumber("firstYearDegradationPercent", e.target.value)} />
              </label>
              <label className="field">
                <span>Crescimento anual do mismatch (%)</span>
                <input type="number" step="0.05" min="0" max="5" value={config.annualMismatchGrowthPercent ?? 0} onChange={(e) => updateNumber("annualMismatchGrowthPercent", e.target.value)} />
              </label>
              <label className="field">
                <span>Variação anual da disponibilidade (%)</span>
                <input type="number" step="0.05" min="-5" max="5" value={config.annualAvailabilityChangePercent ?? 0} onChange={(e) => updateNumber("annualAvailabilityChangePercent", e.target.value)} />
              </label>
              <label className="field" style={{ gridColumn: "1 / -1" }}>
                <span>Período de Análise (Anos)</span>
                <input
                  type="number"
                  step="1"
                  min="10"
                  max="35"
                  value={config.analysisPeriodYears}
                  onChange={(e) => updateNumber("analysisPeriodYears", e.target.value)}
                />
              </label>
            </div>
          </section>
          
          <section className="panel system-section">
            <header className="system-section-heading">
              <span>03</span>
              <div>
                <h2>Financiamento e Impostos</h2>
                <p>Alavancagem, juros e tributação corporativa.</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem" }}>
              <label className="field">
                <span>Percentual Financiado (%)</span>
                <input type="number" step="1" min="0" max="100" value={config.debtFractionPercent ?? 0} onChange={(e) => updateNumber("debtFractionPercent", e.target.value)} />
              </label>
              <label className="field">
                <span>Taxa de Juros Anual (%)</span>
                <input type="number" step="0.1" min="0" value={config.debtInterestRatePercent ?? 0} onChange={(e) => updateNumber("debtInterestRatePercent", e.target.value)} />
              </label>
              <label className="field">
                <span>Prazo de Pagamento (Anos)</span>
                <input type="number" step="1" min="0" max="30" value={config.debtTenorYears ?? 0} onChange={(e) => updateNumber("debtTenorYears", e.target.value)} />
              </label>
              <label className="field">
                <span>Sistema de Amortização</span>
                <select value={config.debtAmortizationType ?? "price"} onChange={(e) => updateString("debtAmortizationType", e.target.value)}>
                  <option value="price">Price (Parcelas Fixas)</option>
                  <option value="sac">SAC (Amortização Constante)</option>
                </select>
              </label>
              <label className="field">
                <span>Carência (Anos)</span>
                <input type="number" step="1" min="0" max="10" value={config.debtGracePeriodYears ?? 0} onChange={(e) => updateNumber("debtGracePeriodYears", e.target.value)} />
              </label>
              <label className="field">
                <span>Imposto Corporativo IRPJ/CSLL (%)</span>
                <input type="number" step="1" min="0" max="100" value={config.corporateTaxRatePercent ?? 0} onChange={(e) => updateNumber("corporateTaxRatePercent", e.target.value)} disabled={Boolean(config.brazilianTax)} />
                <small className="field-hint">
                  {config.brazilianTax
                    ? "Substituída pelo regime brasileiro abaixo."
                    : "Alíquota única sobre o lucro, sem depreciação nem tributos sobre faturamento."}
                </small>
              </label>
            </div>

            <div className="fiscal-block">
              <label className="field field-inline">
                <input
                  type="checkbox"
                  checked={Boolean(config.brazilianTax)}
                  onChange={(event) =>
                    setConfig((prev) => ({
                      ...prev,
                      brazilianTax: event.target.checked
                        ? DEFAULT_BRAZILIAN_TAX_CONFIGURATION
                        : undefined,
                    }))
                  }
                />
                <span>Usar regime tributário brasileiro completo</span>
              </label>
              <p className="fiscal-note">
                Traz depreciação, compensação de prejuízo fiscal e tributos sobre
                faturamento. Desligado, o cálculo permanece o da alíquota única, e
                nenhum projeto salvo muda de resultado sozinho.
              </p>
            </div>

            {config.brazilianTax ? (
              <>
                <div className="system-form-grid" style={{ marginTop: "1rem" }}>
                  <label className="field">
                    <span>Regime</span>
                    <select value={config.brazilianTax.regime} onChange={(event) => updateTax("regime", event.target.value)}>
                      <option value="lucro-real">Lucro Real</option>
                      <option value="lucro-presumido">Lucro Presumido</option>
                      <option value="simples-nacional">Simples Nacional</option>
                      <option value="pessoa-fisica">Pessoa física</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Modelo de contratação</span>
                    <select value={config.brazilianTax.contractModel} onChange={(event) => updateTax("contractModel", event.target.value)}>
                      {BRAZILIAN_CONTRACT_MODELS.map((model) => (
                        <option key={model.model} value={model.model}>{model.label}</option>
                      ))}
                    </select>
                    <small className="field-hint">
                      {BRAZILIAN_CONTRACT_MODELS.find((entry) => entry.model === config.brazilianTax?.contractModel)?.rationale}
                    </small>
                  </label>
                  <label className="field">
                    <span>Prazo de depreciação (anos)</span>
                    <input type="number" step="1" min="1" max="50" value={config.brazilianTax.depreciationYears} onChange={(event) => updateTax("depreciationYears", event.target.value)} disabled={config.brazilianTax.regime !== "lucro-real"} />
                    <small className="field-hint">
                      {config.brazilianTax.regime === "lucro-real"
                        ? "A taxa admitida depende do bem e do enquadramento (IN RFB 1.700/2017)."
                        : "Sem efeito neste regime: a base não é o lucro apurado."}
                    </small>
                  </label>
                  <label className="field">
                    <span>Fração depreciável do CAPEX (%)</span>
                    <input type="number" step="1" min="0" max="100" value={config.brazilianTax.depreciableCapexPercent} onChange={(event) => updateTax("depreciableCapexPercent", event.target.value)} disabled={config.brazilianTax.regime !== "lucro-real"} />
                  </label>
                  <label className="field">
                    <span>Depreciação acelerada (fator)</span>
                    <input type="number" step="0.5" min="1" max="4" value={config.brazilianTax.acceleratedDepreciationFactor} onChange={(event) => updateTax("acceleratedDepreciationFactor", event.target.value)} disabled={config.brazilianTax.regime !== "lucro-real"} />
                    <small className="field-hint">Encurta o prazo; não aumenta o total depreciável.</small>
                  </label>
                  <label className="field">
                    <span>PIS/COFINS</span>
                    <select value={config.brazilianTax.pisCofinsRegime} onChange={(event) => updateTax("pisCofinsRegime", event.target.value)} disabled={config.brazilianTax.regime === "simples-nacional" || config.brazilianTax.regime === "pessoa-fisica"}>
                      <option value="non-cumulative">Não cumulativo (1,65 % + 7,6 %)</option>
                      <option value="cumulative">Cumulativo (0,65 % + 3 %)</option>
                      <option value="none">Não aplicável</option>
                    </select>
                  </label>
                  {config.brazilianTax.regime === "simples-nacional" ? (
                    <label className="field">
                      <span>Alíquota efetiva do Simples (%)</span>
                      <input type="number" step="0.1" min="0" max="35" value={config.brazilianTax.simplesEffectiveRatePercent} onChange={(event) => updateTax("simplesEffectiveRatePercent", event.target.value)} />
                      <small className="field-hint">Anexo, faixa de receita e fator R não são modelados.</small>
                    </label>
                  ) : null}
                  {config.brazilianTax.regime === "lucro-presumido" ? (
                    <>
                      <label className="field">
                        <span>Presunção IRPJ (%)</span>
                        <input type="number" step="1" min="0" max="100" value={config.brazilianTax.presumedIrpjBasePercent} onChange={(event) => updateTax("presumedIrpjBasePercent", event.target.value)} />
                      </label>
                      <label className="field">
                        <span>Presunção CSLL (%)</span>
                        <input type="number" step="1" min="0" max="100" value={config.brazilianTax.presumedCsllBasePercent} onChange={(event) => updateTax("presumedCsllBasePercent", event.target.value)} />
                      </label>
                    </>
                  ) : null}
                  {config.brazilianTax.regime === "lucro-real" ? (
                    <label className="field">
                      <span>Trava de compensação de prejuízo (%)</span>
                      <input type="number" step="1" min="0" max="100" value={config.brazilianTax.lossOffsetCapPercent} onChange={(event) => updateTax("lossOffsetCapPercent", event.target.value)} />
                      <small className="field-hint">Teto sobre o lucro do período. Padrão legal: 30 %.</small>
                    </label>
                  ) : null}
                </div>

                <div className="fiscal-block">
                  <label className="field field-inline">
                    <input
                      type="checkbox"
                      checked={Boolean(config.brazilianFinancing)}
                      onChange={(event) =>
                        setConfig((prev) => ({
                          ...prev,
                          brazilianFinancing: event.target.checked ? DEFAULT_FINANCING : undefined,
                        }))
                      }
                    />
                    <span>Compor taxa de linha BNDES/FINAME</span>
                  </label>
                  <p className="fiscal-note">
                    O custo ao tomador é composto — funding, spread do BNDES e
                    spread do agente —, e uma taxa única não representa a linha. Quando
                    ligada, ela governa o juro no lugar da taxa avulsa acima.
                  </p>
                </div>

                {config.brazilianFinancing ? (
                  <div className="system-form-grid">
                    <label className="field">
                      <span>Linha</span>
                      <select value={config.brazilianFinancing.line} onChange={(event) => updateFinancing("line", event.target.value)}>
                        <option value="finame-baixo-carbono">FINAME Baixo Carbono</option>
                        <option value="bndes-tlp">BNDES indexada (TLP)</option>
                        <option value="commercial">Linha comercial</option>
                        <option value="custom">Personalizada</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Custo financeiro base (% a.a.)</span>
                      <input type="number" step="0.1" min="0" value={config.brazilianFinancing.baseRatePercent} onChange={(event) => updateFinancing("baseRatePercent", event.target.value)} />
                    </label>
                    <label className="field">
                      <span>Spread BNDES (% a.a.)</span>
                      <input type="number" step="0.1" min="0" value={config.brazilianFinancing.bndesSpreadPercent} onChange={(event) => updateFinancing("bndesSpreadPercent", event.target.value)} />
                    </label>
                    <label className="field">
                      <span>Spread do agente (% a.a.)</span>
                      <input type="number" step="0.1" min="0" value={config.brazilianFinancing.agentSpreadPercent} onChange={(event) => updateFinancing("agentSpreadPercent", event.target.value)} />
                    </label>
                    <label className="field field-inline">
                      <input type="checkbox" checked={config.brazilianFinancing.inflationIndexed} onChange={(event) => updateFinancing("inflationIndexed", event.target.checked)} />
                      <span>Base indexada ao IPCA</span>
                    </label>
                  </div>
                ) : null}

                <div className="system-form-grid">
                  <label className="field">
                    <span>Base monetária do fluxo</span>
                    <select value={config.monetaryBasis ?? "nominal"} onChange={(event) => updateString("monetaryBasis", event.target.value)}>
                      <option value="nominal">Nominal (com inflação)</option>
                      <option value="real">Real (moeda de hoje)</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Inflação geral IPCA (% a.a.)</span>
                    <input type="number" step="0.1" min="0" max="50" value={config.generalInflationPercent ?? 0} onChange={(event) => updateNumber("generalInflationPercent", event.target.value)} />
                    <small className="field-hint">Usada na conversão entre nominal e real e na linha indexada.</small>
                  </label>
                </div>

                <details className="fiscal-limitations">
                  <summary>O que este modelo fiscal NÃO faz ({BRAZILIAN_TAX_LIMITATIONS.length})</summary>
                  <ul>
                    {BRAZILIAN_TAX_LIMITATIONS.map((limitation) => (
                      <li key={limitation}>{limitation}</li>
                    ))}
                  </ul>
                </details>
              </>
            ) : null}
          </section>
          
          <section className="panel system-section">
            <header className="system-section-heading">
              <span>04</span>
              <div>
                <h2>Reposição de Equipamentos</h2>
                <p>Sustaining CAPEX ao longo da vida útil.</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem" }}>
              <label className="field">
                <span>Troca Inversor (Ano)</span>
                <input type="number" step="1" min="0" value={config.inverterReplacementYear ?? 15} onChange={(e) => updateNumber("inverterReplacementYear", e.target.value)} />
              </label>
              <label className="field">
                <span>Custo Troca Inversor (R$)</span>
                <input type="number" step="100" min="0" value={config.inverterReplacementCost ?? 0} onChange={(e) => updateNumber("inverterReplacementCost", e.target.value)} />
              </label>
              <label className="field">
                <span>Troca Baterias (Ano)</span>
                <input type="number" step="1" min="0" value={config.batteryReplacementYear ?? 10} onChange={(e) => updateNumber("batteryReplacementYear", e.target.value)} />
              </label>
              <label className="field">
                <span>Custo Troca Baterias (R$)</span>
                <input type="number" step="100" min="0" value={config.batteryReplacementCost ?? 0} onChange={(e) => updateNumber("batteryReplacementCost", e.target.value)} />
              </label>
            </div>
          </section>

          <section className="panel system-section" style={{ gridColumn: "1 / -1" }}>
            <header className="system-section-heading">
              <span>05</span>
              <div>
                <h2>Marco Legal da Micro/Minigeração (Lei 14.300)</h2>
                <p>Regras de compensação e tarifação do uso da rede (TUSD Fio B).</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem", gridTemplateColumns: "1fr 1fr" }}>
              <label className="field">
                <span>Enquadramento Regulatório</span>
                <select value={config.regulatoryModel ?? "gd-ii"} onChange={(e) => updateString("regulatoryModel", e.target.value)}>
                  <option value="gd-i">GD I (Direito Adquirido - Isento de Fio B)</option>
                  <option value="gd-ii">GD II (Transição Gradual)</option>
                  <option value="gd-iii">GD III (100% de Fio B Imediato)</option>
                </select>
              </label>
              <label className="field">
                <span>Participação da TUSD Fio B (%)</span>
                <input type="number" step="1" min="0" max="100" value={config.tusdFioBPercent ?? 28} onChange={(e) => updateNumber("tusdFioBPercent", e.target.value)} />
              </label>
              {config.scee ? (
                <div className="fiscal-block" style={{ gridColumn: "1 / -1" }}>
                  <label className="field field-inline">
                    <input
                      type="checkbox"
                      checked={Boolean(config.scee.icms)}
                      onChange={(event) =>
                        setConfig((previous) =>
                          previous.scee
                            ? {
                                ...previous,
                                scee: {
                                  ...previous.scee,
                                  icms: event.target.checked
                                    ? defaultIcmsConfiguration("SP")
                                    : undefined,
                                },
                              }
                            : previous,
                        )
                      }
                    />
                    <span>Modelar ICMS sobre a energia compensada</span>
                  </label>
                  <p className="fiscal-note">
                    O ICMS não incide sobre o lucro do projeto, e sim sobre a conta
                    que ele deixa de pagar. Onde o estado isenta pelo Convênio
                    16/2015, a parcela entra inteira no benefício; onde não isenta,
                    o imposto segue incidindo sobre o consumo bruto e o benefício
                    encolhe. Desligado, o cálculo permanece o de antes.
                  </p>
                </div>
              ) : null}
              {config.scee?.icms ? (
                <>
                  <label className="field">
                    <span>Estado (UF)</span>
                    <select value={config.scee.icms.state} onChange={(event) => updateIcms("state", event.target.value as BrazilianState)}>
                      {BRAZILIAN_ICMS_REFERENCE_TABLE.map((entry) => (
                        <option key={entry.state} value={entry.state}>{entry.state} — {entry.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Alíquota total sobre a energia (%)</span>
                    <input type="number" step="0.5" min="0" max="40" value={config.scee.icms.ratePercent} onChange={(event) => updateIcms("ratePercent", Number(event.target.value))} />
                    <small className="field-hint">
                      {config.scee.icms.rateSource === "reference-table"
                        ? `Herdada da tabela de referência de ${BRAZILIAN_ICMS_REFERENCE_DATE}. Confira na fatura.`
                        : "Informada manualmente. Inclua o fundo estadual de combate à pobreza, se houver."}
                    </small>
                  </label>
                  <label className="field">
                    <span>A tarifa cadastrada já contém ICMS?</span>
                    <select value={config.scee.icms.basis} onChange={(event) => updateIcms("basis", event.target.value as BrazilianIcmsConfiguration["basis"])}>
                      <option value="tariff-includes-icms">Sim, é a tarifa final da fatura</option>
                      <option value="tariff-excludes-icms">Não, é a tarifa sem tributos</option>
                    </select>
                    <small className="field-hint">
                      O imposto é calculado por dentro: sem ICMS na base, acrescentar
                      18 % custa 21,95 %, e não 18 %.
                    </small>
                  </label>
                  <label className="field field-inline">
                    <input type="checkbox" checked={config.scee.icms.compensatedEnergyExempt} onChange={(event) => updateIcms("compensatedEnergyExempt", event.target.checked)} />
                    <span>Estado isenta a energia compensada (Convênio ICMS 16/2015)</span>
                  </label>
                  <label className="field field-inline">
                    <input type="checkbox" checked={config.scee.icms.appliesToFioB} onChange={(event) => updateIcms("appliesToFioB", event.target.checked)} />
                    <span>ICMS incide sobre o Fio B da energia compensada</span>
                  </label>
                  <details className="fiscal-limitations" style={{ gridColumn: "1 / -1" }}>
                    <summary>O que o modelo de ICMS NÃO faz ({BRAZILIAN_ICMS_LIMITATIONS.length})</summary>
                    <ul>
                      {BRAZILIAN_ICMS_LIMITATIONS.map((limitation) => (
                        <li key={limitation}>{limitation}</li>
                      ))}
                    </ul>
                  </details>
                </>
              ) : null}
              <label className="field">
                <span>Modo de Simultaneidade</span>
                <select value={config.simultaneityMode ?? "calculated"} onChange={(e) => updateString("simultaneityMode", e.target.value)}>
                  <option value="calculated">Automático (Pelo Perfil de Carga da Simulação)</option>
                  <option value="manual">Definir Manualmente (%)</option>
                </select>
              </label>
              <label className="field" style={{ opacity: config.simultaneityMode === "manual" ? 1 : 0.5 }}>
                <span>Simultaneidade Manual (%)</span>
                <input type="number" step="1" min="0" max="100" value={config.simultaneityPercent ?? 30} onChange={(e) => updateNumber("simultaneityPercent", e.target.value)} disabled={config.simultaneityMode !== "manual"} />
              </label>
              {config.regulatoryModel === "gd-ii" && (
                <label className="field">
                  <span>Regra Fio B a partir de 2029</span>
                  <select value={config.fioB2029Rule ?? "full-100"} onChange={(e) => updateString("fioB2029Rule", e.target.value)}>
                    <option value="keep-90">Travar em 90%</option>
                    <option value="full-100">Cobrar 100% (Regra Geral ANEEL)</option>
                  </select>
                </label>
              )}
              <label
                className="scee-enable"
                htmlFor="economic-scee-enabled"
                aria-label="Ativar compensação detalhada do SCEE"
                style={{ gridColumn: "1 / -1" }}
              >
                <input
                  id="economic-scee-enabled"
                  type="checkbox"
                  checked={Boolean(config.scee)}
                  onChange={(event) => setDetailedSceeEnabled(event.target.checked)}
                />
                <span>
                  <strong>Ativar compensação detalhada do SCEE</strong>
                  <small>Alocação por unidade consumidora, custo mínimo, créditos e tarifa evitada.</small>
                </span>
              </label>
            </div>

            {config.scee && (
              <div className="scee-editor">
                <div className="scee-editor-heading">
                  <div>
                    <span>CONTRATO REGULATÓRIO</span>
                    <strong>{BRAZILIAN_DG_REGULATION_VERSION}</strong>
                  </div>
                  <button className="button button-secondary" type="button" onClick={addSceeUnit}>
                    + Unidade beneficiária
                  </button>
                </div>

                <div className="system-form-grid scee-profile-grid">
                  <label className="field">
                    <span>Modalidade SCEE</span>
                    <select
                      value={config.scee.modality}
                      onChange={(event) => updateScee(
                        "modality",
                        event.target.value as BrazilianSceeConfiguration["modality"],
                      )}
                    >
                      <option value="local">Autoconsumo local</option>
                      <option value="remote-self-consumption">Autoconsumo remoto</option>
                      <option value="shared-generation">Geração compartilhada</option>
                      <option value="multiple-consumer-units">Múltiplas unidades consumidoras</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Distribuidora</span>
                    <input
                      value={config.scee.distributorId}
                      onChange={(event) => updateScee("distributorId", event.target.value)}
                      placeholder="Ex.: CPFL Paulista"
                    />
                  </label>
                  <label className="field">
                    <span>Critério de alocação</span>
                    <select
                      value={config.scee.allocationMode}
                      onChange={(event) => updateScee(
                        "allocationMode",
                        event.target.value as BrazilianSceeConfiguration["allocationMode"],
                      )}
                    >
                      <option value="percentage">Percentual por UC</option>
                      <option value="priority">Ordem de prioridade</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Validade dos créditos</span>
                    <span className="input-unit"><input value="60" disabled /><b>meses</b></span>
                  </label>
                </div>

                <div className="scee-units">
                  {config.scee.consumerUnits.map((unit) => (
                    <article className="scee-unit-card" key={unit.id}>
                      <header>
                        <div>
                          <span>{unit.id === config.scee?.generatorUnitId ? "UNIDADE GERADORA" : "UNIDADE BENEFICIÁRIA"}</span>
                          <strong>{unit.label}</strong>
                        </div>
                        <button
                          className="button button-text"
                          type="button"
                          disabled={unit.id === config.scee?.generatorUnitId}
                          onClick={() => removeSceeUnit(unit.id)}
                        >
                          Remover
                        </button>
                      </header>
                      <div className="system-form-grid scee-unit-grid">
                        <label className="field">
                          <span>Nome da UC</span>
                          <input value={unit.label} onChange={(event) => updateSceeUnit(unit.id, { label: event.target.value })} />
                        </label>
                        <label className="field">
                          <span>Grupo tarifário</span>
                          <select
                            value={unit.tariffGroup}
                            onChange={(event) => {
                              const tariffGroup = event.target.value as BrazilianSceeConsumerUnit["tariffGroup"];
                              updateSceeUnit(unit.id, {
                                tariffGroup,
                                minimumBillKwhPerMonth:
                                  tariffGroup === "A" ? 0 : unit.minimumBillKwhPerMonth,
                                groupATariff:
                                  tariffGroup === "A"
                                    ? unit.groupATariff ?? defaultGroupATariff(
                                        unit.annualConsumptionKwh,
                                        unit.energyTariffRskWh,
                                      )
                                    : unit.groupATariff,
                              });
                            }}
                          >
                            <option value="B">Grupo B</option>
                            <option value="A">Grupo A</option>
                          </select>
                        </label>
                        <div className="field scee-invoice">
                          <span>Ler fatura</span>
                          <textarea
                            placeholder="Cole o texto da fatura ou abra o PDF; digitalizações usam OCR automaticamente"
                            rows={3}
                            value={invoiceUnitId === unit.id ? invoiceText : ""}
                            onChange={(event) => {
                              invoiceAbortControllerRef.current?.abort();
                              invoiceAbortControllerRef.current = null;
                              invoiceRequestIdRef.current += 1;
                              setInvoicePdfBusy(false);
                              setInvoiceUnitId(unit.id);
                              setInvoiceText(event.target.value);
                              setInvoiceParsed(null);
                              setInvoiceCheck(null);
                              setInvoicePdfState(null);
                            }}
                          />
                          <div className="scee-invoice-actions">
                            <label className="button button-secondary scee-invoice-pdf">
                              Abrir PDF (OCR automático)
                              <input
                                accept="application/pdf,.pdf"
                                aria-label="Abrir fatura em PDF; OCR automático para digitalizações"
                                type="file"
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  event.target.value = "";
                                  void readInvoicePdf(unit, file);
                                }}
                              />
                            </label>
                            <button
                              className="button button-secondary"
                              type="button"
                              disabled={!invoiceText.trim() || invoiceUnitId !== unit.id}
                              onClick={() => void readInvoice(unit)}
                            >
                              Ler
                            </button>
                            {invoicePdfBusy && invoiceUnitId === unit.id ? (
                              <button
                                className="button button-quiet"
                                type="button"
                                onClick={cancelInvoicePdf}
                              >
                                Cancelar OCR
                              </button>
                            ) : null}
                            {invoicePdfState && invoiceUnitId === unit.id ? (
                              <p
                                aria-live="polite"
                                className="scee-invoice-check"
                                role="status"
                              >
                                {invoicePdfState}
                              </p>
                            ) : null}
                            {invoiceParsed && invoiceUnitId === unit.id ? (
                              <button
                                className="button button-quiet"
                                type="button"
                                onClick={() => applyInvoice(unit)}
                              >
                                Aplicar o que foi lido
                              </button>
                            ) : null}
                          </div>

                          {invoiceParsed && invoiceUnitId === unit.id ? (
                            <div className="scee-invoice-result">
                              <ul>
                                {([
                                  { label: "Distribuidora", field: invoiceParsed.distributor },
                                  { label: "Unidade consumidora", field: invoiceParsed.consumerUnit },
                                  { label: "Referência", field: invoiceParsed.referenceMonth },
                                  { label: "Grupo", field: invoiceParsed.tariffGroup },
                                  { label: "Consumo (kWh)", field: invoiceParsed.consumptionKwh },
                                  { label: "Ponta (kWh)", field: invoiceParsed.consumptionPeakKwh },
                                  { label: "Fora ponta (kWh)", field: invoiceParsed.consumptionOffPeakKwh },
                                  { label: "Demanda contratada (kW)", field: invoiceParsed.contractedDemandKw },
                                  { label: "Energia compensada (kWh)", field: invoiceParsed.compensatedKwh },
                                  { label: "Saldo de créditos (kWh)", field: invoiceParsed.creditBalanceKwh },
                                  { label: "Total (R$)", field: invoiceParsed.totalAmountRs },
                                ] as { label: string; field: InvoiceField<string | number> }[]).map((entry) => (
                                  <li key={entry.label} className={`scee-invoice-${entry.field.confidence}`}>
                                    <b>{entry.label}</b>
                                    <span>
                                      {entry.field.value === null ? "não encontrado" : String(entry.field.value)}
                                    </span>
                                    {entry.field.evidence ? <em>{entry.field.evidence}</em> : null}
                                  </li>
                                ))}
                              </ul>
                              {invoiceCheck ? (
                                <p className="scee-invoice-check">{invoiceCheck}</p>
                              ) : null}
                              {invoiceParsed.warnings.map((warning) => (
                                <p className="scee-invoice-warning" key={warning}>{warning}</p>
                              ))}
                              <small>{INVOICE_IMPORT_LIMITATIONS[0]} {INVOICE_IMPORT_LIMITATIONS[3]}</small>
                            </div>
                          ) : null}
                        </div>
                        <label className="field scee-aneel-field">
                          <span>Tarifa ANEEL homologada</span>
                          <select
                            disabled={aneelBusy === unit.id || aneelDistributors.length === 0}
                            value={unit.distributorId ?? ""}
                            onChange={(event) =>
                              void applyAneelTariff(unit, event.target.value)
                            }
                          >
                            <option value="">
                              {aneelDistributors.length === 0
                                ? "carregando distribuidoras…"
                                : "preencher pela distribuidora…"}
                            </option>
                            {aneelDistributors.map((entry) => (
                              <option key={entry.cnpj + entry.sigla} value={entry.sigla}>
                                {entry.sigla}
                              </option>
                            ))}
                          </select>
                          {aneelMessage ? (
                            <small className="scee-aneel-expired">{aneelMessage}</small>
                          ) : null}
                          {aneelApplied[unit.id] ? (
                            <small className={aneelApplied[unit.id].expired ? "scee-aneel-expired" : "scee-aneel-note"}>
                              {aneelApplied[unit.id].expired ? "VENCIDA — " : ""}
                              {aneelApplied[unit.id].validity.resolution}
                              {" · vigência "}
                              {aneelApplied[unit.id].validity.start} a{" "}
                              {aneelApplied[unit.id].validity.end}
                            </small>
                          ) : (
                            <small className="scee-aneel-note">
                              Grupo B usa B1 residencial convencional; Grupo A usa
                              A4 na modalidade escolhida. Confira a vigência antes
                              de propor.
                            </small>
                          )}
                        </label>
                        <label className="field">
                          <span>Consumo anual</span>
                          <span className="input-unit"><input type="number" min="0" step="100" value={unit.annualConsumptionKwh} disabled={unit.tariffGroup === "A"} onChange={(event) => updateSceeUnit(unit.id, { annualConsumptionKwh: readNumber(event.target.value, unit.annualConsumptionKwh) })} /><b>kWh</b></span>
                        </label>
                        {unit.tariffGroup === "B" ? (
                          <>
                            <label className="field">
                              <span>Tarifa de energia</span>
                              <span className="input-unit"><input type="number" min="0" step="0.01" value={unit.energyTariffRskWh} onChange={(event) => updateSceeUnit(unit.id, { energyTariffRskWh: readNumber(event.target.value, unit.energyTariffRskWh) })} /><b>R$/kWh</b></span>
                            </label>
                            <label className="field">
                              <span>Custo mínimo mensal</span>
                              <span className="input-unit"><input type="number" min="0" step="1" value={unit.minimumBillKwhPerMonth} onChange={(event) => updateSceeUnit(unit.id, { minimumBillKwhPerMonth: readNumber(event.target.value, unit.minimumBillKwhPerMonth) })} /><b>kWh</b></span>
                            </label>
                          </>
                        ) : null}
                        <label className="field">
                          <span>{config.scee?.allocationMode === "percentage" ? "Alocação" : "Prioridade"}</span>
                          <span className="input-unit">
                            <input
                              type="number"
                              min={config.scee?.allocationMode === "percentage" ? "0" : "1"}
                              max={config.scee?.allocationMode === "percentage" ? "100" : undefined}
                              step="1"
                              value={config.scee?.allocationMode === "percentage" ? unit.allocationPercent ?? 0 : unit.priority ?? 1}
                              onChange={(event) => config.scee?.allocationMode === "percentage"
                                ? updateSceeUnit(unit.id, { allocationPercent: readNumber(event.target.value, unit.allocationPercent ?? 0) })
                                : updateSceeUnit(unit.id, { priority: readNumber(event.target.value, unit.priority ?? 1) })}
                            />
                            <b>{config.scee?.allocationMode === "percentage" ? "%" : "ordem"}</b>
                          </span>
                        </label>
                        <label className="field">
                          <span>Outras parcelas não compensáveis</span>
                          <span className="input-unit"><input type="number" min="0" step="0.01" value={unit.otherNonCompensableRskWh ?? 0} onChange={(event) => updateSceeUnit(unit.id, { otherNonCompensableRskWh: readNumber(event.target.value, unit.otherNonCompensableRskWh ?? 0) })} /><b>R$/kWh</b></span>
                        </label>
                      </div>
                      {unit.tariffGroup === "B" ? (
                      <details className="scee-monthly-profile">
                        <summary>
                          <span>Faturas mensais</span>
                          <strong>
                            {unit.monthlyConsumptionKwh?.length === 12
                              ? "Perfil informado"
                              : "Perfil plano provisório"}
                          </strong>
                        </summary>
                        <div className="scee-monthly-toolbar">
                          <p>
                            Consumo de cada ciclo em kWh. O livro-razão usa estes
                            valores para compensação e baixa FIFO dos créditos.
                          </p>
                          <div>
                            <button
                              className="button button-secondary"
                              type="button"
                              onClick={() => distributeAnnualConsumption(unit)}
                            >
                              Distribuir consumo anual
                            </button>
                            {unit.monthlyConsumptionKwh ? (
                              <button
                                className="button button-text"
                                type="button"
                                onClick={() => updateSceeUnit(unit.id, {
                                  monthlyConsumptionKwh: undefined,
                                })}
                              >
                                Usar perfil plano
                              </button>
                            ) : null}
                          </div>
                        </div>
                        <div className="scee-monthly-grid">
                          {MONTH_LABELS.map((month, monthIndex) => (
                            <label className="field" key={month}>
                              <span>{month}</span>
                              <span className="input-unit">
                                <input
                                  aria-label={`${unit.label}: consumo de ${month}`}
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={unit.monthlyConsumptionKwh?.[monthIndex] ?? ""}
                                  placeholder={String(Number((unit.annualConsumptionKwh / 12).toFixed(1)))}
                                  onChange={(event) => updateMonthlyConsumption(
                                    unit,
                                    monthIndex,
                                    event.target.value,
                                  )}
                                />
                                <b>kWh</b>
                              </span>
                            </label>
                          ))}
                        </div>
                      </details>
                      ) : null}
                      {unit.tariffGroup === "A" && unit.groupATariff ? (
                        <details className="scee-monthly-profile" open>
                          <summary>
                            <span>Faturamento Grupo A</span>
                            <strong>
                              {unit.groupATariff.modality === "blue"
                                ? "Horária Azul"
                                : "Horária Verde"}
                            </strong>
                          </summary>
                          <p className="scee-group-a-note">
                            A demanda continua faturada independentemente da
                            compensação. A ultrapassagem é calculada acima de
                            105% da contratada e não aumenta o benefício solar.
                          </p>
                          <div className="system-form-grid scee-group-a-grid">
                            <label className="field">
                              <span>Modalidade</span>
                              <select
                                value={unit.groupATariff.modality}
                                onChange={(event) => {
                                  const modality = event.target.value as BrazilianGroupATariffProfile["modality"];
                                  updateGroupATariff(unit, {
                                    modality,
                                    ...(modality === "blue"
                                      ? {
                                          contractedDemandPeakKw:
                                            unit.groupATariff?.contractedDemandPeakKw ??
                                            unit.groupATariff?.contractedDemandOffPeakKw ?? 0,
                                          demandTariffPeakRskW:
                                            unit.groupATariff?.demandTariffPeakRskW ??
                                            unit.groupATariff?.demandTariffOffPeakRskW ?? 0,
                                        }
                                      : {}),
                                  });
                                }}
                              >
                                <option value="green">Horária Verde</option>
                                <option value="blue">Horária Azul</option>
                              </select>
                            </label>
                            <label className="field">
                              <span>Tarifa energia · ponta</span>
                              <span className="input-unit"><input type="number" min="0" step="0.01" value={unit.groupATariff.energyTariffPeakRskWh} onChange={(event) => updateGroupATariff(unit, { energyTariffPeakRskWh: readNumber(event.target.value, unit.groupATariff!.energyTariffPeakRskWh) })} /><b>R$/kWh</b></span>
                            </label>
                            <label className="field">
                              <span>Tarifa energia · fora ponta</span>
                              <span className="input-unit"><input type="number" min="0" step="0.01" value={unit.groupATariff.energyTariffOffPeakRskWh} onChange={(event) => updateGroupATariff(unit, { energyTariffOffPeakRskWh: readNumber(event.target.value, unit.groupATariff!.energyTariffOffPeakRskWh) })} /><b>R$/kWh</b></span>
                            </label>
                            <label className="field">
                              <span>TE Energia · ponta</span>
                              <span className="input-unit"><input type="number" min="0.001" step="0.01" value={unit.groupATariff.teEnergyPeakRskWh} onChange={(event) => updateGroupATariff(unit, { teEnergyPeakRskWh: readNumber(event.target.value, unit.groupATariff!.teEnergyPeakRskWh) })} /><b>R$/kWh</b></span>
                            </label>
                            <label className="field">
                              <span>TE Energia · fora ponta</span>
                              <span className="input-unit"><input type="number" min="0.001" step="0.01" value={unit.groupATariff.teEnergyOffPeakRskWh} onChange={(event) => updateGroupATariff(unit, { teEnergyOffPeakRskWh: readNumber(event.target.value, unit.groupATariff!.teEnergyOffPeakRskWh) })} /><b>R$/kWh</b></span>
                            </label>
                            {unit.groupATariff.modality === "blue" ? (
                              <label className="field">
                                <span>Demanda contratada · ponta</span>
                                <span className="input-unit"><input type="number" min="0" step="1" value={unit.groupATariff.contractedDemandPeakKw ?? 0} onChange={(event) => updateGroupATariff(unit, { contractedDemandPeakKw: readNumber(event.target.value, unit.groupATariff!.contractedDemandPeakKw ?? 0) })} /><b>kW</b></span>
                              </label>
                            ) : null}
                            <label className="field">
                              <span>{unit.groupATariff.modality === "green" ? "Demanda contratada · única" : "Demanda contratada · fora ponta"}</span>
                              <span className="input-unit"><input type="number" min="0" step="1" value={unit.groupATariff.contractedDemandOffPeakKw} onChange={(event) => updateGroupATariff(unit, { contractedDemandOffPeakKw: readNumber(event.target.value, unit.groupATariff!.contractedDemandOffPeakKw) })} /><b>kW</b></span>
                            </label>
                            {unit.groupATariff.modality === "blue" ? (
                              <label className="field">
                                <span>Tarifa demanda · ponta</span>
                                <span className="input-unit"><input type="number" min="0" step="0.01" value={unit.groupATariff.demandTariffPeakRskW ?? 0} onChange={(event) => updateGroupATariff(unit, { demandTariffPeakRskW: readNumber(event.target.value, unit.groupATariff!.demandTariffPeakRskW ?? 0) })} /><b>R$/kW</b></span>
                              </label>
                            ) : null}
                            <label className="field">
                              <span>{unit.groupATariff.modality === "green" ? "Tarifa demanda · única" : "Tarifa demanda · fora ponta"}</span>
                              <span className="input-unit"><input type="number" min="0" step="0.01" value={unit.groupATariff.demandTariffOffPeakRskW} onChange={(event) => updateGroupATariff(unit, { demandTariffOffPeakRskW: readNumber(event.target.value, unit.groupATariff!.demandTariffOffPeakRskW) })} /><b>R$/kW</b></span>
                            </label>
                          </div>
                          <div className="scee-group-a-monthly-grid" aria-label={`${unit.label}: faturas mensais do Grupo A`}>
                            <div className="scee-group-a-row scee-group-a-header">
                              <strong>Mês</strong>
                              <strong>Energia ponta</strong>
                              <strong>Energia fora ponta</strong>
                              <strong>Demanda ponta</strong>
                              <strong>Demanda fora ponta</strong>
                            </div>
                            {MONTH_LABELS.map((month, monthIndex) => (
                              <div className="scee-group-a-row" key={month}>
                                <strong>{month}</strong>
                                <label><span className="sr-only">Energia ponta</span><input type="number" min="0" step="1" value={unit.groupATariff!.monthlyConsumptionPeakKwh[monthIndex]} onChange={(event) => updateGroupAMonth(unit, "monthlyConsumptionPeakKwh", monthIndex, event.target.value)} /><small>kWh</small></label>
                                <label><span className="sr-only">Energia fora ponta</span><input type="number" min="0" step="1" value={unit.groupATariff!.monthlyConsumptionOffPeakKwh[monthIndex]} onChange={(event) => updateGroupAMonth(unit, "monthlyConsumptionOffPeakKwh", monthIndex, event.target.value)} /><small>kWh</small></label>
                                <label><span className="sr-only">Demanda ponta</span><input type="number" min="0" step="0.1" value={unit.groupATariff!.monthlyMeasuredDemandPeakKw[monthIndex]} onChange={(event) => updateGroupAMonth(unit, "monthlyMeasuredDemandPeakKw", monthIndex, event.target.value)} /><small>kW</small></label>
                                <label><span className="sr-only">Demanda fora ponta</span><input type="number" min="0" step="0.1" value={unit.groupATariff!.monthlyMeasuredDemandOffPeakKw[monthIndex]} onChange={(event) => updateGroupAMonth(unit, "monthlyMeasuredDemandOffPeakKw", monthIndex, event.target.value)} /><small>kW</small></label>
                              </div>
                            ))}
                          </div>
                        </details>
                      ) : null}
                    </article>
                  ))}
                </div>

                {sceeIssues.length > 0 && (
                  <div className="scee-issues" aria-live="polite">
                    {sceeIssues.map((issue) => (
                      <p className={`scee-issue scee-issue-${issue.severity}`} key={issue.id}>
                        <strong>{issue.severity === "error" ? "Bloqueio" : "Limite"}</strong>
                        <span>{issue.message}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="panel system-section" style={{ gridColumn: "1 / -1" }}>
            <header className="system-section-heading">
              <span>06</span>
              <div>
                <h2>Estatística e Carbono</h2>
                <p>Incerteza probabilística da geração e fatores de emissão.</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem", gridTemplateColumns: "1fr 1fr" }}>
              <label className="field">
                <span>Método P50/P75/P90</span>
                <select value={config.pxxMethod ?? "auto"} onChange={(event) => setConfig((previous) => ({ ...previous, pxxMethod: event.target.value as EconomicConfiguration["pxxMethod"] }))}>
                  <option value="auto">Automático · usar anos auditados</option>
                  <option value="manual-normal">Normal · orçamento manual</option>
                </select>
                <small>{empiricalPxxActive ? `${climatePxx!.sampleCount} anos simulados · σ ${climatePxx!.interannualVariabilityPercent.toFixed(2)}% · ${climatePxx!.evidenceLevel}` : climatePxx && !climatePxxIsCurrent ? "O estudo PXX está desatualizado para a simulação vigente." : "Sem distribuição vigente, o método automático usa o orçamento normal manual."}</small>
              </label>
              <label className="field">
                <span>Variabilidade interanual (%)</span>
                <input type="number" step="0.1" min="0" disabled={empiricalPxxActive} value={empiricalPxxActive ? climatePxx!.interannualVariabilityPercent : config.uncertaintyBudget?.interannualVariabilityPercent ?? 3} onChange={(e) => updateUncertainty("interannualVariabilityPercent", e.target.value)} />
                <small>{empiricalPxxActive ? "Calculada pela amostra anual; não editável enquanto o método automático estiver ativo." : "Desvio-padrão anual informado pelo usuário."}</small>
              </label>
              <label className="field">
                <span>Incerteza da fonte climática (%)</span>
                <input type="number" step="0.1" min="0" value={config.uncertaintyBudget?.climateSourcePercent ?? 2} onChange={(e) => updateUncertainty("climateSourcePercent", e.target.value)} />
              </label>
              <label className="field">
                <span>Transposição (%)</span>
                <input type="number" step="0.1" min="0" value={config.uncertaintyBudget?.transpositionPercent ?? 1} onChange={(e) => updateUncertainty("transpositionPercent", e.target.value)} />
              </label>
              <label className="field">
                <span>Modelo FV (%)</span>
                <input type="number" step="0.1" min="0" value={config.uncertaintyBudget?.pvModelPercent ?? 1.5} onChange={(e) => updateUncertainty("pvModelPercent", e.target.value)} />
              </label>
              <label className="field">
                <span>Perdas e disponibilidade (%)</span>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <input aria-label="Incerteza de perdas" type="number" step="0.1" min="0" value={config.uncertaintyBudget?.lossesPercent ?? 2} onChange={(e) => updateUncertainty("lossesPercent", e.target.value)} />
                  <input aria-label="Incerteza de disponibilidade" type="number" step="0.1" min="0" value={config.uncertaintyBudget?.availabilityPercent ?? 1} onChange={(e) => updateUncertainty("availabilityPercent", e.target.value)} />
                </div>
              </label>
              <label className="field">
                <span>Correções: viés P50 / correlação clima</span>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <input aria-label="Correção de viés P50" type="number" step="0.1" value={config.uncertaintyBudget?.p50BiasCorrectionPercent ?? 0} onChange={(e) => updateUncertainty("p50BiasCorrectionPercent", e.target.value)} />
                  <input aria-label="Correlação das fontes climáticas" type="number" step="0.05" min="-1" max="1" value={config.uncertaintyBudget?.climateCorrelation ?? 0} onChange={(e) => updateUncertainty("climateCorrelation", e.target.value)} />
                </div>
              </label>
              <label className="field">
                <span>Outras incertezas / correlação de modelos</span>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <input aria-label="Outras incertezas" type="number" step="0.1" min="0" value={config.uncertaintyBudget?.otherPercent ?? 0} onChange={(e) => updateUncertainty("otherPercent", e.target.value)} />
                  <input aria-label="Correlação dos modelos" type="number" step="0.05" min="-1" max="1" value={config.uncertaintyBudget?.modelCorrelation ?? 0} onChange={(e) => updateUncertainty("modelCorrelation", e.target.value)} />
                </div>
              </label>
              <label className="field">
                <span>Fator de Emissão (kgCO₂e/kWh)</span>
                <input type="number" step="0.01" min="0" value={config.gridEmissionFactorKgCO2ePerKwh ?? 0.09} onChange={(e) => updateNumber("gridEmissionFactorKgCO2ePerKwh", e.target.value)} />
              </label>
              <label className="field">
                <span>Descarbonização anual da rede (%)</span>
                <input type="number" step="0.1" min="0" max="100" value={config.annualGridDecarbonizationPercent ?? 0} onChange={(e) => updateNumber("annualGridDecarbonizationPercent", e.target.value)} />
              </label>
              <label className="field">
                <span>Carbono incorporado módulos / BOS</span>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <input aria-label="Carbono incorporado dos módulos" type="number" step="1" min="0" value={config.moduleEmbodiedCarbonKgCO2ePerKwp ?? 0} onChange={(e) => updateNumber("moduleEmbodiedCarbonKgCO2ePerKwp", e.target.value)} />
                  <input aria-label="Carbono incorporado do BOS" type="number" step="1" min="0" value={config.balanceOfSystemEmbodiedCarbonKgCO2ePerKwp ?? 0} onChange={(e) => updateNumber("balanceOfSystemEmbodiedCarbonKgCO2ePerKwp", e.target.value)} />
                </div>
                <small>kgCO₂e/kWp</small>
              </label>
              <label className="field">
                <span>Bateria / construção / crédito final</span>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                  <input aria-label="Carbono incorporado da bateria" type="number" step="1" min="0" value={config.batteryEmbodiedCarbonKgCO2ePerKwh ?? 0} onChange={(e) => updateNumber("batteryEmbodiedCarbonKgCO2ePerKwh", e.target.value)} />
                  <input aria-label="Carbono de transporte e construção" type="number" step="100" min="0" value={config.transportAndConstructionKgCO2e ?? 0} onChange={(e) => updateNumber("transportAndConstructionKgCO2e", e.target.value)} />
                  <input aria-label="Crédito de fim de vida" type="number" step="1" min="0" max="100" value={config.endOfLifeCreditPercent ?? 0} onChange={(e) => updateNumber("endOfLifeCreditPercent", e.target.value)} />
                </div>
                <small>kgCO₂e/kWh · kgCO₂e · %</small>
              </label>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
