export const GOVERNANCE_SCHEMA_VERSION = 1;
export const GOVERNANCE_ATTACHMENT_LIMIT_BYTES = 25 * 1024 * 1024;

export type OrganizationRole = "owner" | "admin" | "engineer" | "reviewer" | "viewer";
export type ProjectAccessRole = "editor" | "reviewer" | "viewer";
export type ApprovalDecision = "approved" | "changes-requested" | "withdrawn";
export type AttachmentCategory = "climate" | "component" | "measurement" | "report" | "evidence" | "other";

export type GovernanceOrganization = {
  id: string;
  name: string;
  role: OrganizationRole;
  status: "active" | "invited" | "suspended";
};

export type GovernanceMember = {
  organizationId: string;
  userId: string;
  email: string;
  role: OrganizationRole;
  status: "active" | "invited" | "suspended";
};

export type GovernanceInvite = {
  id: string;
  organizationId: string;
  organizationName?: string;
  email: string;
  role: Exclude<OrganizationRole, "owner">;
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: number;
};

export type GovernanceProjectAccess = {
  userId: string;
  email: string;
  role: ProjectAccessRole;
  organizationId: string | null;
  revokedAt: number | null;
};

export type GovernanceApproval = {
  id: string;
  projectRevision: number;
  reviewerEmail: string;
  decision: ApprovalDecision;
  note: string;
  evidenceUrl: string | null;
  createdAt: number;
};

export type GovernanceAttachment = {
  id: string;
  projectRevision: number;
  fileName: string;
  mediaType: string;
  byteSize: number;
  checksum: string;
  category: AttachmentCategory;
  createdAt: number;
};

export type GovernanceRetentionPolicy = {
  organizationId: string;
  revisionRetentionDays: number;
  attachmentRetentionDays: number;
  deletedProjectRetentionDays: number;
  legalHold: boolean;
  updatedAt: number;
};

export type GovernanceQualification = {
  equipmentFingerprint: string;
  organizationId: string;
  status: "technically-reviewed" | "third-party-certified" | "revoked";
  standard: string;
  evidenceUrl: string;
  reviewedAt: number;
  validUntil: number | null;
};

export type GovernanceOverview = {
  schemaVersion: typeof GOVERNANCE_SCHEMA_VERSION;
  authenticated: true;
  permission: "owner" | ProjectAccessRole | null;
  projectRevision: number | null;
  organizations: GovernanceOrganization[];
  members: GovernanceMember[];
  invites: GovernanceInvite[];
  access: GovernanceProjectAccess[];
  approvals: GovernanceApproval[];
  attachments: GovernanceAttachment[];
  retentionPolicies: GovernanceRetentionPolicy[];
  qualifications: GovernanceQualification[];
  auditEvents: Array<{
    id: string;
    action: string;
    subjectId: string | null;
    metadata: Record<string, unknown>;
    createdAt: number;
  }>;
};

export function normalizeEmail(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function validateInviteInput(input: {
  email?: unknown;
  role?: unknown;
  expiresInDays?: unknown;
}) {
  const email = normalizeEmail(input.email);
  const role = input.role;
  const expiresInDays = Number(input.expiresInDays ?? 7);
  const errors: string[] = [];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    errors.push("Informe um e-mail válido.");
  }
  if (!["admin", "engineer", "reviewer", "viewer"].includes(String(role))) {
    errors.push("Selecione um papel permitido.");
  }
  if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 30) {
    errors.push("A validade do convite deve ficar entre 1 e 30 dias.");
  }
  return { email, role: role as Exclude<OrganizationRole, "owner">, expiresInDays, errors };
}

export function validateRetentionPolicy(input: {
  revisionRetentionDays?: unknown;
  attachmentRetentionDays?: unknown;
  deletedProjectRetentionDays?: unknown;
  legalHold?: unknown;
}) {
  const normalized = {
    revisionRetentionDays: Number(input.revisionRetentionDays),
    attachmentRetentionDays: Number(input.attachmentRetentionDays),
    deletedProjectRetentionDays: Number(input.deletedProjectRetentionDays),
    legalHold: input.legalHold === true,
  };
  const errors: string[] = [];
  for (const [label, value] of [
    ["revisões", normalized.revisionRetentionDays],
    ["anexos", normalized.attachmentRetentionDays],
    ["projetos excluídos", normalized.deletedProjectRetentionDays],
  ] as const) {
    if (!Number.isInteger(value) || value < 30 || value > 3650) {
      errors.push(`A retenção de ${label} deve ficar entre 30 e 3.650 dias.`);
    }
  }
  return { ...normalized, errors };
}

export function validateQualificationInput(input: {
  fingerprint?: unknown;
  status?: unknown;
  standard?: unknown;
  evidenceUrl?: unknown;
  validUntil?: unknown;
}) {
  const fingerprint = typeof input.fingerprint === "string" ? input.fingerprint.trim() : "";
  const status = String(input.status ?? "");
  const standard = typeof input.standard === "string" ? input.standard.trim() : "";
  const evidenceUrl = typeof input.evidenceUrl === "string" ? input.evidenceUrl.trim() : "";
  const validUntil = input.validUntil == null ? null : Number(input.validUntil);
  const errors: string[] = [];
  if (fingerprint.length < 12 || fingerprint.length > 256) errors.push("Fingerprint de equipamento inválido.");
  if (!["technically-reviewed", "third-party-certified"].includes(status)) errors.push("Status de qualificação inválido.");
  if (!standard || standard.length > 160) errors.push("Informe a norma ou procedimento de revisão.");
  try {
    if (new URL(evidenceUrl).protocol !== "https:") errors.push("A evidência deve usar HTTPS.");
  } catch {
    errors.push("Informe a URL HTTPS da evidência externa.");
  }
  if (status === "third-party-certified" && (!validUntil || validUntil <= Date.now())) {
    errors.push("Certificação de terceira parte exige validade futura.");
  }
  return { fingerprint, status, standard, evidenceUrl, validUntil, errors };
}

async function responseJson<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? "A governança não respondeu corretamente.");
  return payload as T;
}

export async function loadGovernanceOverview(projectId = "") {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  const response = await fetch(`/api/governance${query}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (response.status === 401 || response.status === 503) return null;
  return responseJson<GovernanceOverview>(response);
}

export async function governanceAction<T>(body: Record<string, unknown>) {
  return responseJson<T>(await fetch("/api/governance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

export async function uploadGovernanceAttachment(
  projectId: string,
  projectRevision: number,
  category: AttachmentCategory,
  file: File,
) {
  if (file.size > GOVERNANCE_ATTACHMENT_LIMIT_BYTES) {
    throw new Error("O anexo excede 25 MB.");
  }
  const form = new FormData();
  form.set("projectId", projectId);
  form.set("projectRevision", String(projectRevision));
  form.set("category", category);
  form.set("file", file);
  return responseJson<{ attachment: GovernanceAttachment }>(await fetch("/api/governance/attachments", {
    method: "POST",
    body: form,
  }));
}
