import {
  calculateElectricalDesign,
  resolveInverter,
  resolveModule,
  type ElectricalConfiguration,
} from "./electrical.ts";
import type { ProjectLocation } from "./climate-types.ts";
import type { EngineeringStudy } from "./engineering-lab.ts";
import type { SimulationResult } from "./simulation.ts";
import type {
  InmetroEquipmentEvidence,
  ProjectEquipmentRegulatoryEvidence,
} from "./inmetro-registry.ts";

export const GRID_ACCESS_DOSSIER_VERSION =
  "aneel-ren1000-prodist3-reh3171@2026-08";

export const GRID_ACCESS_OFFICIAL_SOURCES = [
  {
    id: "aneel-mmgd",
    label: "ANEEL — Micro e Minigeração Distribuída",
    url: "https://www.gov.br/aneel/pt-br/assuntos/geracao-distribuida/",
  },
  {
    id: "prodist-module-3",
    label: "PRODIST — Módulo 3, conexão ao sistema de distribuição",
    url: "https://www.gov.br/aneel/pt-br/centrais-de-conteudos/procedimentos-regulatorios/prodist",
  },
  {
    id: "ren-1000",
    label: "Resolução Normativa ANEEL nº 1.000/2021",
    url: "https://www2.aneel.gov.br/cedoc/ren20211000.pdf",
  },
  {
    id: "reh-3171",
    label: "Formulário padrão — Resolução Homologatória ANEEL nº 3.171/2023",
    url: "https://www2.aneel.gov.br/cedoc/reh20233171ti.pdf",
  },
] as const;

export type GridAccessItemStatus = "ready" | "attention" | "blocked";

export type GridAccessChecklistItem = {
  id: string;
  category:
    | "identification"
    | "connection"
    | "technical"
    | "equipment"
    | "protection"
    | "responsibility"
    | "distributor";
  label: string;
  status: GridAccessItemStatus;
  evidence: string;
  action: string;
  sourceIds: Array<(typeof GRID_ACCESS_OFFICIAL_SOURCES)[number]["id"]>;
};


export type GridAccessProtocolEvent = {
  id: string;
  date: string;
  status: "draft" | "submitted" | "in-review" | "inspection" | "approved" | "rejected";
  notes: string;
};

export type GridAccessSettings = {
  consumerUnitCode: string;
  consumerName: string;
  consumerDocument: string;
  consumerAddress: string;
  consumerEmail: string;
  consumerPhone: string;
  technicalResponsibleName: string;
  technicalResponsibleDocument: string;
  artNumber: string;
  distributorId: string;
  protocolNumber: string;
  trackingHistory: GridAccessProtocolEvent[];
};

export function createEmptyGridAccessSettings(): GridAccessSettings {
  return {
    consumerUnitCode: "",
    consumerName: "",
    consumerDocument: "",
    consumerAddress: "",
    consumerEmail: "",
    consumerPhone: "",
    technicalResponsibleName: "",
    technicalResponsibleDocument: "",
    artNumber: "",
    distributorId: "",
    protocolNumber: "",
    trackingHistory: [],
  };
}

export type GridAccessDossierInput = {
  projectName: string;
  client: string;
  location: ProjectLocation | null;
  capacityKwp: number | null;
  system: ElectricalConfiguration | null;
  simulation: SimulationResult | null;
  engineeringStudy: EngineeringStudy | null;
  equipmentRegulatoryEvidence: ProjectEquipmentRegulatoryEvidence;
  distributorId: string | null;
  generatorUnitId: string | null;
  preparedBy: string;
  reviewedBy: string;
};

export type GridAccessDossier = {
  modelVersion: typeof GRID_ACCESS_DOSSIER_VERSION;
  classification:
    | "microgeneration"
    | "minigeneration"
    | "minigeneration-special-review"
    | "outside-mmgd-scope"
    | "undetermined";
  classificationLabel: string;
  installedCapacityKwp: number | null;
  overallStatus: "ready-for-utility-review" | "attention" | "blocked";
  coveragePercent: number;
  readyCount: number;
  attentionCount: number;
  blockedCount: number;
  checklist: GridAccessChecklistItem[];
  sources: typeof GRID_ACCESS_OFFICIAL_SOURCES;
  disclaimer: string;
};

const meaningful = (value: string | null | undefined) =>
  Boolean(value && value.trim().length >= 2);

function classifyCapacity(capacityKwp: number | null) {
  if (capacityKwp === null || !Number.isFinite(capacityKwp) || capacityKwp <= 0) {
    return {
      classification: "undetermined" as const,
      label: "Enquadramento não determinado",
    };
  }
  if (capacityKwp <= 75) {
    return {
      classification: "microgeneration" as const,
      label: "Microgeração distribuída (até 75 kW)",
    };
  }
  if (capacityKwp <= 3_000) {
    return {
      classification: "minigeneration" as const,
      label: "Minigeração distribuída (acima de 75 kW até 3 MW)",
    };
  }
  if (capacityKwp <= 5_000) {
    return {
      classification: "minigeneration-special-review" as const,
      label: "Faixa de 3 a 5 MW — enquadramento especial obrigatório",
    };
  }
  return {
    classification: "outside-mmgd-scope" as const,
    label: "Acima do limite geral de MMGD",
  };
}

function protectionEvidence(study: EngineeringStudy | null) {
  const results = Object.values(study?.protectionResults ?? {});
  if (!results.length) {
    return {
      status: "blocked" as const,
      evidence: "Nenhum estudo de proteção foi executado no Laboratório de Engenharia.",
      action:
        "Executar a triagem de proteção e substituir a corrente de curto presumida por dado do ponto de conexão.",
    };
  }
  const blocked = results.filter((result) => result.status === "blocked").length;
  const attention = results.filter((result) => result.status === "attention").length;
  const errorChecks = results.reduce(
    (total, result) => total + result.checks.filter((check) => check.severity === "error").length,
    0,
  );
  if (blocked || errorChecks) {
    return {
      status: "blocked" as const,
      evidence: `${results.length} estudo(s), ${blocked} bloqueado(s) e ${errorChecks} verificação(ões) com erro.`,
      action: "Resolver os bloqueios elétricos antes de emitir o pacote para a distribuidora.",
    };
  }
  return {
    status: "attention" as const,
    evidence: `${results.length} triagem(ns) executada(s); ${attention} permanece(m) em atenção.`,
    action:
      "Confirmar ajustes, seletividade, aterramento e curto-circuito com dados da distribuidora e assinatura do responsável técnico.",
  };
}

function latestEquipmentEvidence(
  evidence: ProjectEquipmentRegulatoryEvidence | undefined,
  kind: InmetroEquipmentEvidence["equipmentKind"],
  equipmentId: string | undefined,
  revisionId: string | undefined,
) {
  if (!equipmentId) return null;
  const candidates = (evidence?.records ?? []).filter((item) => {
    if (item.equipmentKind !== kind || item.equipmentId !== equipmentId) return false;
    if (!revisionId || revisionId === `catalog:${equipmentId}`) return true;
    return (
      item.equipmentRevisionKey === revisionId ||
      item.equipmentFingerprint === revisionId ||
      item.equipmentRevisionKey.endsWith(`@${revisionId}`)
    );
  });
  return candidates.sort(
    (left, right) => Date.parse(right.recordedAt) - Date.parse(left.recordedAt),
  )[0] ?? null;
}

export function buildGridAccessDossier(
  input: GridAccessDossierInput,
): GridAccessDossier {
  let calculatedCapacity = input.capacityKwp;
  let equipmentEvidence = "Configuração elétrica ausente.";
  let connectionEvidence = "Tensão e número de fases não definidos.";
  let moduleLabel = "módulo não definido";
  let inverterLabel = "inversor não definido";
  if (input.system) {
    try {
      const calculation = calculateElectricalDesign(input.system);
      const moduleSpec = resolveModule(input.system);
      const inverter = resolveInverter(input.system);
      calculatedCapacity = calculatedCapacity ?? calculation.dcPowerKw;
      moduleLabel = `${moduleSpec.manufacturer} ${moduleSpec.model}`.trim();
      inverterLabel = `${inverter.manufacturer} ${inverter.model}`.trim();
      equipmentEvidence =
        `${calculation.totalModules} × ${moduleLabel}; ` +
        `${input.system.inverterCount} × ${inverterLabel}.`;
      connectionEvidence =
        `${calculation.dcPowerKw.toFixed(2)} kWp CC / ${calculation.acPowerKw.toFixed(2)} kW CA; ` +
        `${input.system.gridVoltageV ?? (input.system.gridPhaseCount === 1 ? 220 : 380)} V, ` +
        `${input.system.gridPhaseCount === 1 ? "monofásico" : "trifásico"}.`;
    } catch {
      equipmentEvidence = "Configuração elétrica presente, mas o equipamento não pôde ser resolvido.";
      connectionEvidence = "Potência ou dados de conexão não puderam ser calculados.";
    }
  }

  const capacity = classifyCapacity(calculatedCapacity);
  const protection = protectionEvidence(input.engineeringStudy);
  const qualifications = input.engineeringStudy?.equipmentQualifications ?? [];
  const thirdPartyQualifications = qualifications.filter(
    (item) => item.status === "third-party-certified",
  );
  const moduleInmetro = latestEquipmentEvidence(
    input.equipmentRegulatoryEvidence,
    "module",
    input.system?.moduleId,
    input.system?.moduleRevisionId,
  );
  const inverterInmetro = latestEquipmentEvidence(
    input.equipmentRegulatoryEvidence,
    "inverter",
    input.system?.inverterId,
    input.system?.inverterRevisionId,
  );
  const inmetroEvidence = [moduleInmetro, inverterInmetro].filter(
    (item): item is InmetroEquipmentEvidence => Boolean(item),
  );
  const invalidInmetroEvidence = inmetroEvidence.filter(
    (item) => !item.verification.isRegisteredForUse,
  );
  const verifiedInmetroEvidence = inmetroEvidence.filter(
    (item) => item.verification.isRegisteredForUse,
  );
  const identityReady =
    meaningful(input.projectName) &&
    meaningful(input.client) &&
    meaningful(input.location?.address) &&
    meaningful(input.location?.city) &&
    meaningful(input.location?.state);
  const distributorReady = meaningful(input.distributorId);
  const responsibleReady = meaningful(input.preparedBy);
  const isMinigeneration =
    capacity.classification === "minigeneration" ||
    capacity.classification === "minigeneration-special-review";
  const outsideScope = capacity.classification === "outside-mmgd-scope";

  const checklist: GridAccessChecklistItem[] = [
    {
      id: "applicant-site",
      category: "identification",
      label: "Identificação do consumidor e do local",
      status: identityReady ? "ready" : "blocked",
      evidence: identityReady
        ? `${input.client}; ${input.location?.address}, ${input.location?.city}/${input.location?.state}.`
        : "Nome do consumidor ou endereço completo está ausente.",
      action: identityReady
        ? "Conferir CPF/CNPJ e representação legal no formulário da distribuidora."
        : "Completar consumidor, endereço, município e UF antes da solicitação.",
      sourceIds: ["ren-1000", "reh-3171"],
    },
    {
      id: "utility-unit",
      category: "connection",
      label: "Distribuidora e unidade consumidora",
      status: distributorReady ? "attention" : "blocked",
      evidence: distributorReady
        ? `Distribuidora: ${input.distributorId}; referência interna da UC: ${input.generatorUnitId ?? "não informada"}.`
        : "A distribuidora responsável pela área não foi identificada.",
      action:
        "Confirmar o código contratual da UC ou os dados de uma nova conexão no portal da distribuidora.",
      sourceIds: ["ren-1000", "reh-3171"],
    },
    {
      id: "connection-class",
      category: "connection",
      label: "Enquadramento e dados da conexão",
      status:
        capacity.classification === "undetermined" || outsideScope
          ? "blocked"
          : capacity.classification === "minigeneration-special-review"
            ? "attention"
            : input.system
              ? "ready"
              : "blocked",
      evidence: `${capacity.label}. ${connectionEvidence}`,
      action:
        capacity.classification === "minigeneration-special-review"
          ? "Documentar a hipótese legal que admite potência acima de 3 MW e obter análise da distribuidora."
          : outsideScope
            ? "Tratar o empreendimento fora do fluxo padrão de MMGD."
            : "Conferir potência instalada, tensão, fases e potência disponibilizada no formulário oficial.",
      sourceIds: ["aneel-mmgd", "reh-3171"],
    },
    {
      id: "technical-package",
      category: "technical",
      label: "Memória de cálculo, produção e diagrama unifilar",
      status: input.system && input.simulation ? "attention" : "blocked",
      evidence:
        input.system && input.simulation
          ? `Simulação anual disponível e unifilar preliminar gerável para ${moduleLabel} / ${inverterLabel}.`
          : "Falta a configuração elétrica ou uma simulação atual.",
      action:
        "Anexar memorial e diagrama assinados, adaptados ao padrão técnico vigente da distribuidora.",
      sourceIds: ["prodist-module-3", "reh-3171"],
    },
    {
      id: "equipment-evidence",
      category: "equipment",
      label: "Equipamentos e evidências regulatórias",
      status: !input.system || invalidInmetroEvidence.length
        ? "blocked"
        : verifiedInmetroEvidence.length === 2
          ? "ready"
          : "attention",
      evidence: input.system
        ? `${equipmentEvidence} ${verifiedInmetroEvidence.length}/2 registro(s) Inmetro confirmado(s)` +
          `${invalidInmetroEvidence.length ? `; ${invalidInmetroEvidence.length} consulta(s) bloqueante(s)` : ""}. ` +
          `${thirdPartyQualifications.length} qualificação(ões) adicional(is) de terceira parte registrada(s).`
        : equipmentEvidence,
      action:
        "Anexar datasheets, certificados e registros Inmetro exatos do módulo e do inversor; reconciliar cada modelo com o catálogo do projeto.",
      sourceIds: ["reh-3171"],
    },
    {
      id: "protection-study",
      category: "protection",
      label: "Proteção, seletividade e curto-circuito",
      status: protection.status,
      evidence: protection.evidence,
      action: protection.action,
      sourceIds: ["prodist-module-3", "reh-3171"],
    },
    {
      id: "network-study",
      category: "technical",
      label: "Impacto na rede e estudos complementares",
      status: outsideScope
        ? "blocked"
        : isMinigeneration
          ? input.system?.gridNetwork
            ? "attention"
            : "blocked"
          : "ready",
      evidence: isMinigeneration
        ? input.system?.gridNetwork
          ? "Modelo preliminar da rede coletora configurado no projeto."
          : "Minigeração sem modelo de rede coletora ou estudo de impacto registrado."
        : "Microgeração: estudo complementar fica condicionado ao orçamento e ao padrão local.",
      action: isMinigeneration
        ? "Validar fluxo, tensão, perdas, proteção e eventuais obras com os dados fornecidos pela distribuidora."
        : "Revisar eventuais exigências adicionais apresentadas no orçamento de conexão.",
      sourceIds: ["prodist-module-3", "ren-1000"],
    },
    {
      id: "technical-responsibility",
      category: "responsibility",
      label: "Responsável técnico e ART",
      status: responsibleReady ? "attention" : "blocked",
      evidence: responsibleReady
        ? `Elaborado por ${input.preparedBy}${meaningful(input.reviewedBy) ? `; revisado por ${input.reviewedBy}` : ""}. ART não armazenada no snapshot.`
        : "Responsável pela elaboração não identificado.",
      action:
        "Emitir e anexar a ART aplicável, com escopo e potência coerentes com o pacote apresentado.",
      sourceIds: ["reh-3171"],
    },
    {
      id: "utility-form",
      category: "distributor",
      label: "Formulário e protocolo da distribuidora",
      status: distributorReady ? "attention" : "blocked",
      evidence: distributorReady
        ? "Dados técnicos preliminares disponíveis; formulário e número de protocolo ainda externos ao PVBR."
        : "Sem distribuidora não é possível selecionar o canal e o padrão local.",
      action:
        "Preencher o formulário padrão vigente, conferir anexos exigidos localmente e guardar protocolo, orçamento e prazos.",
      sourceIds: ["aneel-mmgd", "ren-1000", "reh-3171"],
    },
  ];

  const readyCount = checklist.filter((item) => item.status === "ready").length;
  const attentionCount = checklist.filter((item) => item.status === "attention").length;
  const blockedCount = checklist.filter((item) => item.status === "blocked").length;
  const weightedCoverage = checklist.reduce(
    (total, item) => total + (item.status === "ready" ? 1 : item.status === "attention" ? 0.5 : 0),
    0,
  );

  return {
    modelVersion: GRID_ACCESS_DOSSIER_VERSION,
    classification: capacity.classification,
    classificationLabel: capacity.label,
    installedCapacityKwp: calculatedCapacity,
    overallStatus: blockedCount
      ? "blocked"
      : attentionCount
        ? "attention"
        : "ready-for-utility-review",
    coveragePercent: (weightedCoverage / checklist.length) * 100,
    readyCount,
    attentionCount,
    blockedCount,
    checklist,
    sources: GRID_ACCESS_OFFICIAL_SOURCES,
    disclaimer:
      "Matriz de prontidão documental para pré-viabilidade. Não certifica conformidade, não substitui ART, formulário, orçamento de conexão, parecer técnico ou padrão da distribuidora.",
  };
}
