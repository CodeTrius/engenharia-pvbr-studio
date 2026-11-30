import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

/**
 * Estado corrente de um projeto. O payload é o mesmo documento que o
 * armazenamento local já versionava, para que a migração não precise
 * reinterpretar nada: `payloadSchemaVersion` continua sendo migrado pelo mesmo
 * código, e o servidor não reescreve o conteúdo.
 *
 * `revision` é um contador monotônico usado para concorrência otimista. Ele
 * nunca é reutilizado, nem mesmo depois de uma exclusão.
 */
export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    name: text("name").notNull(),
    payloadSchemaVersion: integer("payload_schema_version").notNull(),
    payload: text("payload").notNull(),
    revision: integer("revision").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    /** Exclusão lógica: o histórico continua auditável depois de apagar. */
    deletedAt: integer("deleted_at"),
  },
  (table) => [
    index("projects_owner_updated_idx").on(
      table.ownerId,
      table.updatedAt,
    ),
  ],
);

/**
 * Trilha de auditoria acrescida a cada escrita aceita. É append-only: uma
 * linha existente nunca é atualizada nem removida, então o histórico de um
 * projeto permanece reconstruível mesmo depois de exclusões.
 */
export const projectRevisions = sqliteTable(
  "project_revisions",
  {
    projectId: text("project_id").notNull(),
    revision: integer("revision").notNull(),
    payloadSchemaVersion: integer("payload_schema_version").notNull(),
    payload: text("payload").notNull(),
    name: text("name").notNull(),
    authorId: text("author_id").notNull(),
    /** Origem da revisão: create, update, delete ou import-local. */
    source: text("source").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.revision] }),
    index("project_revisions_project_idx").on(
      table.projectId,
      table.revision,
    ),
  ],
);

/** Organizações são o limite de colaboração; identidade continua vindo do Site. */
export const organizations = sqliteTable(
  "organizations",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("organizations_created_by_idx").on(table.createdBy)],
);

export const organizationMembers = sqliteTable(
  "organization_members",
  {
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    email: text("email").notNull(),
    role: text("role", { enum: ["owner", "admin", "engineer", "reviewer", "viewer"] }).notNull(),
    status: text("status", { enum: ["active", "invited", "suspended"] }).notNull(),
    invitedBy: text("invited_by").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.userId] }),
    index("organization_members_user_idx").on(table.userId, table.status),
  ],
);

/** Convites ficam separados dos membros para não fabricar um userId antes do aceite. */
export const organizationInvites = sqliteTable(
  "organization_invites",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    email: text("email").notNull(),
    role: text("role", { enum: ["admin", "engineer", "reviewer", "viewer"] }).notNull(),
    tokenHash: text("token_hash").notNull(),
    status: text("status", { enum: ["pending", "accepted", "revoked", "expired"] }).notNull(),
    invitedBy: text("invited_by").notNull(),
    expiresAt: integer("expires_at").notNull(),
    acceptedAt: integer("accepted_at"),
    acceptedBy: text("accepted_by"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("organization_invites_org_idx").on(table.organizationId, table.status),
    index("organization_invites_email_idx").on(table.email, table.status),
  ],
);

/** Compartilhamento explícito. A ausência de linha nunca concede acesso. */
export const projectAccess = sqliteTable(
  "project_access",
  {
    projectId: text("project_id").notNull(),
    userId: text("user_id").notNull(),
    organizationId: text("organization_id"),
    role: text("role", { enum: ["editor", "reviewer", "viewer"] }).notNull(),
    grantedBy: text("granted_by").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    revokedAt: integer("revoked_at"),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.userId] }),
    index("project_access_user_idx").on(table.userId, table.revokedAt),
  ],
);

export const projectComments = sqliteTable(
  "project_comments",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    authorId: text("author_id").notNull(),
    authorEmail: text("author_email").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: ["open", "resolved"] }).notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    resolvedAt: integer("resolved_at"),
    resolvedBy: text("resolved_by"),
  },
  (table) => [
    index("project_comments_project_idx").on(table.projectId, table.createdAt),
  ],
);

/** Aprovação sempre aponta para uma revisão imutável, nunca para "o projeto" em abstrato. */
export const projectApprovals = sqliteTable(
  "project_approvals",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    projectRevision: integer("project_revision").notNull(),
    reviewerId: text("reviewer_id").notNull(),
    reviewerEmail: text("reviewer_email").notNull(),
    decision: text("decision", { enum: ["approved", "changes-requested", "withdrawn"] }).notNull(),
    note: text("note").notNull(),
    evidenceUrl: text("evidence_url"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("project_approvals_revision_idx").on(
      table.projectId,
      table.projectRevision,
    ),
  ],
);

/** Metadados dos arquivos em R2. O blob permanece fora do D1. */
export const projectAttachments = sqliteTable(
  "project_attachments",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id").notNull(),
    projectRevision: integer("project_revision").notNull(),
    objectKey: text("object_key").notNull(),
    fileName: text("file_name").notNull(),
    mediaType: text("media_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    checksum: text("checksum").notNull(),
    category: text("category", { enum: ["climate", "component", "measurement", "report", "evidence", "other"] }).notNull(),
    uploadedBy: text("uploaded_by").notNull(),
    createdAt: integer("created_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (table) => [
    index("project_attachments_project_idx").on(table.projectId, table.createdAt),
  ],
);

export const organizationRetentionPolicies = sqliteTable(
  "organization_retention_policies",
  {
    organizationId: text("organization_id").primaryKey(),
    revisionRetentionDays: integer("revision_retention_days").notNull(),
    attachmentRetentionDays: integer("attachment_retention_days").notNull(),
    deletedProjectRetentionDays: integer("deleted_project_retention_days").notNull(),
    legalHold: integer("legal_hold", { mode: "boolean" }).notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
);

/** Auditoria de governança; payload contém somente metadados não secretos. */
export const governanceAuditEvents = sqliteTable(
  "governance_audit_events",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id"),
    projectId: text("project_id"),
    actorId: text("actor_id").notNull(),
    action: text("action").notNull(),
    subjectId: text("subject_id"),
    metadata: text("metadata").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("governance_audit_project_idx").on(table.projectId, table.createdAt),
    index("governance_audit_org_idx").on(table.organizationId, table.createdAt),
  ],
);

/** Evidência de qualificação; importar PAN/OND nunca cria esta linha. */
export const equipmentQualifications = sqliteTable(
  "equipment_qualifications",
  {
    equipmentFingerprint: text("equipment_fingerprint").notNull(),
    organizationId: text("organization_id").notNull(),
    status: text("status", { enum: ["technically-reviewed", "third-party-certified", "revoked"] }).notNull(),
    reviewerId: text("reviewer_id").notNull(),
    standard: text("standard").notNull(),
    evidenceUrl: text("evidence_url").notNull(),
    reviewedAt: integer("reviewed_at").notNull(),
    validUntil: integer("valid_until"),
    revokedAt: integer("revoked_at"),
  },
  (table) => [
    primaryKey({ columns: [table.equipmentFingerprint, table.organizationId] }),
    index("equipment_qualifications_org_idx").on(table.organizationId, table.status),
  ],
);

export type ProjectRow = typeof projects.$inferSelect;
export type ProjectRevisionRow = typeof projectRevisions.$inferSelect;
