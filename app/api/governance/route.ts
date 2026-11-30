import { env } from "cloudflare:workers";

import { getChatGPTUser } from "../../chatgpt-auth.ts";
import {
  GOVERNANCE_SCHEMA_VERSION,
  normalizeEmail,
  validateInviteInput,
  validateQualificationInput,
  validateRetentionPolicy,
  type ApprovalDecision,
  type OrganizationRole,
  type ProjectAccessRole,
} from "../../governance.ts";

type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { rows_written?: number } }>;
};
type D1DatabaseLike = { prepare(sql: string): D1Statement };
type Permission = { owner_id: string; revision: number; shared_role: ProjectAccessRole | null };

const json = (payload: unknown, status = 200, headers?: HeadersInit) => Response.json(payload, {
  status,
  headers: { "Cache-Control": "no-store", ...headers },
});
const database = () => (env.DB as unknown as D1DatabaseLike | undefined) ?? null;
const sameOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
};

async function hash(value: string) {
  const bytes = new TextEncoder().encode(value);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("");
}

async function permissionFor(db: D1DatabaseLike, projectId: string, userId: string) {
  const result = await db.prepare(
    `SELECT p.owner_id, p.revision,
      (SELECT pa.role FROM project_access pa
       WHERE pa.project_id = p.id AND pa.user_id = ? AND pa.revoked_at IS NULL LIMIT 1) AS shared_role
     FROM projects p
     WHERE p.id = ? AND p.deleted_at IS NULL AND
       (p.owner_id = ? OR EXISTS (
         SELECT 1 FROM project_access granted
         WHERE granted.project_id = p.id AND granted.user_id = ? AND granted.revoked_at IS NULL
       )) LIMIT 1`,
  ).bind(userId, projectId, userId, userId).all<Permission>();
  return result.results[0] ?? null;
}

async function organizationRole(db: D1DatabaseLike, organizationId: string, userId: string) {
  const result = await db.prepare(
    `SELECT role FROM organization_members
     WHERE organization_id = ? AND user_id = ? AND status = 'active' LIMIT 1`,
  ).bind(organizationId, userId).all<{ role: OrganizationRole }>();
  return result.results[0]?.role ?? null;
}

function canAdminOrganization(role: OrganizationRole | null) {
  return role === "owner" || role === "admin";
}

async function audit(
  db: D1DatabaseLike,
  actorId: string,
  action: string,
  options: { organizationId?: string | null; projectId?: string | null; subjectId?: string | null; metadata?: Record<string, unknown> } = {},
) {
  await db.prepare(
    `INSERT INTO governance_audit_events
      (id, organization_id, project_id, actor_id, action, subject_id, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(), options.organizationId ?? null, options.projectId ?? null,
    actorId, action, options.subjectId ?? null, JSON.stringify(options.metadata ?? {}), Date.now(),
  ).run();
}

function parseMetadata(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function GET(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const db = database();
  if (!db) return json({ error: "Banco de governança indisponível." }, 503);
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId")?.trim() ?? "";
  const permission = projectId ? await permissionFor(db, projectId, user.userId) : null;
  if (projectId && !permission) return json({ error: "Projeto não encontrado ou sem acesso." }, 404);

  const organizations = await db.prepare(
    `SELECT o.id, o.name, om.role, om.status
     FROM organization_members om JOIN organizations o ON o.id = om.organization_id
     WHERE om.user_id = ? ORDER BY o.name`,
  ).bind(user.userId).all<{ id: string; name: string; role: OrganizationRole; status: "active" | "invited" | "suspended" }>();
  const organizationIds = organizations.results.map((item) => item.id);
  const placeholders = organizationIds.map(() => "?").join(",");
  const members = organizationIds.length
    ? await db.prepare(
      `SELECT organization_id, user_id, email, role, status
       FROM organization_members WHERE organization_id IN (${placeholders}) ORDER BY organization_id, email`,
    ).bind(...organizationIds).all<{ organization_id: string; user_id: string; email: string; role: OrganizationRole; status: "active" | "invited" | "suspended" }>()
    : { results: [] };
  const inviteSql = organizationIds.length
    ? `SELECT oi.id, oi.organization_id, o.name AS organization_name, oi.email, oi.role, oi.status, oi.expires_at
       FROM organization_invites oi JOIN organizations o ON o.id = oi.organization_id
       WHERE oi.organization_id IN (${placeholders}) OR lower(oi.email) = lower(?) ORDER BY oi.created_at DESC`
    : `SELECT oi.id, oi.organization_id, o.name AS organization_name, oi.email, oi.role, oi.status, oi.expires_at
       FROM organization_invites oi JOIN organizations o ON o.id = oi.organization_id
       WHERE lower(oi.email) = lower(?) ORDER BY oi.created_at DESC`;
  const invites = await db.prepare(inviteSql)
    .bind(...(organizationIds.length ? [...organizationIds, user.email] : [user.email]))
    .all<{ id: string; organization_id: string; organization_name: string; email: string; role: Exclude<OrganizationRole, "owner">; status: "pending" | "accepted" | "revoked" | "expired"; expires_at: number }>();
  const access = projectId && permission?.owner_id === user.userId
    ? await db.prepare(
      `SELECT pa.user_id, om.email, pa.role, pa.organization_id, pa.revoked_at
       FROM project_access pa LEFT JOIN organization_members om
         ON om.user_id = pa.user_id AND om.organization_id = pa.organization_id
       WHERE pa.project_id = ? ORDER BY pa.updated_at DESC`,
    ).bind(projectId).all<{ user_id: string; email: string | null; role: ProjectAccessRole; organization_id: string | null; revoked_at: number | null }>()
    : { results: [] };
  const approvals = projectId
    ? await db.prepare(
      `SELECT id, project_revision, reviewer_email, decision, note, evidence_url, created_at
       FROM project_approvals WHERE project_id = ? ORDER BY created_at DESC LIMIT 100`,
    ).bind(projectId).all<{ id: string; project_revision: number; reviewer_email: string; decision: ApprovalDecision; note: string; evidence_url: string | null; created_at: number }>()
    : { results: [] };
  const attachments = projectId
    ? await db.prepare(
      `SELECT id, project_revision, file_name, media_type, byte_size, checksum, category, created_at
       FROM project_attachments WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 200`,
    ).bind(projectId).all<{ id: string; project_revision: number; file_name: string; media_type: string; byte_size: number; checksum: string; category: "climate" | "component" | "measurement" | "report" | "evidence" | "other"; created_at: number }>()
    : { results: [] };
  const retention = organizationIds.length
    ? await db.prepare(
      `SELECT organization_id, revision_retention_days, attachment_retention_days,
              deleted_project_retention_days, legal_hold, updated_at
       FROM organization_retention_policies WHERE organization_id IN (${placeholders})`,
    ).bind(...organizationIds).all<{ organization_id: string; revision_retention_days: number; attachment_retention_days: number; deleted_project_retention_days: number; legal_hold: number; updated_at: number }>()
    : { results: [] };
  const qualifications = organizationIds.length
    ? await db.prepare(
      `SELECT equipment_fingerprint, organization_id, status, standard, evidence_url, reviewed_at, valid_until
       FROM equipment_qualifications WHERE organization_id IN (${placeholders})
       ORDER BY reviewed_at DESC`,
    ).bind(...organizationIds).all<{ equipment_fingerprint: string; organization_id: string; status: "technically-reviewed" | "third-party-certified" | "revoked"; standard: string; evidence_url: string; reviewed_at: number; valid_until: number | null }>()
    : { results: [] };
  const auditEvents = projectId
    ? await db.prepare(
      `SELECT id, action, subject_id, metadata, created_at FROM governance_audit_events
       WHERE project_id = ? ORDER BY created_at DESC LIMIT 100`,
    ).bind(projectId).all<{ id: string; action: string; subject_id: string | null; metadata: string; created_at: number }>()
    : { results: [] };

  if (url.searchParams.get("export") === "1" && projectId) {
    const project = await db.prepare(
      `SELECT id, owner_id, name, payload_schema_version, payload, revision, created_at, updated_at FROM projects WHERE id = ? LIMIT 1`,
    ).bind(projectId).all<Record<string, unknown>>();
    const revisions = await db.prepare(
      `SELECT project_id, revision, payload_schema_version, payload, name, author_id, source, created_at
       FROM project_revisions WHERE project_id = ? ORDER BY revision`,
    ).bind(projectId).all<Record<string, unknown>>();
    const comments = await db.prepare(
      `SELECT id, author_id, author_email, body, status, created_at, updated_at, resolved_at, resolved_by
       FROM project_comments WHERE project_id = ? ORDER BY created_at`,
    ).bind(projectId).all<Record<string, unknown>>();
    return json({
      exportSchemaVersion: 1, exportedAt: new Date().toISOString(),
      exportedBy: { userId: user.userId, email: user.email },
      project: project.results[0] ?? null, revisions: revisions.results, comments: comments.results,
      approvals: approvals.results, attachments: attachments.results, access: access.results,
      auditEvents: auditEvents.results.map((event) => ({ ...event, metadata: parseMetadata(event.metadata) })),
    }, 200, { "Content-Disposition": `attachment; filename="pvbr-audit-${projectId}.json"` });
  }

  return json({
    schemaVersion: GOVERNANCE_SCHEMA_VERSION, authenticated: true,
    permission: permission ? (permission.owner_id === user.userId ? "owner" : permission.shared_role) : null,
    projectRevision: permission?.revision ?? null,
    organizations: organizations.results,
    members: members.results.map((item) => ({ organizationId: item.organization_id, userId: item.user_id, email: item.email, role: item.role, status: item.status })),
    invites: invites.results.map((item) => ({ id: item.id, organizationId: item.organization_id, organizationName: item.organization_name, email: item.email, role: item.role, status: item.expires_at < Date.now() && item.status === "pending" ? "expired" : item.status, expiresAt: item.expires_at })),
    access: access.results.map((item) => ({ userId: item.user_id, email: item.email ?? item.user_id, role: item.role, organizationId: item.organization_id, revokedAt: item.revoked_at })),
    approvals: approvals.results.map((item) => ({ id: item.id, projectRevision: item.project_revision, reviewerEmail: item.reviewer_email, decision: item.decision, note: item.note, evidenceUrl: item.evidence_url, createdAt: item.created_at })),
    attachments: attachments.results.map((item) => ({ id: item.id, projectRevision: item.project_revision, fileName: item.file_name, mediaType: item.media_type, byteSize: item.byte_size, checksum: item.checksum, category: item.category, createdAt: item.created_at })),
    retentionPolicies: retention.results.map((item) => ({ organizationId: item.organization_id, revisionRetentionDays: item.revision_retention_days, attachmentRetentionDays: item.attachment_retention_days, deletedProjectRetentionDays: item.deleted_project_retention_days, legalHold: Boolean(item.legal_hold), updatedAt: item.updated_at })),
    qualifications: qualifications.results.map((item) => ({ equipmentFingerprint: item.equipment_fingerprint, organizationId: item.organization_id, status: item.status, standard: item.standard, evidenceUrl: item.evidence_url, reviewedAt: item.reviewed_at, validUntil: item.valid_until })),
    auditEvents: auditEvents.results.map((item) => ({ id: item.id, action: item.action, subjectId: item.subject_id, metadata: parseMetadata(item.metadata), createdAt: item.created_at })),
  });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Origem não permitida." }, 403);
  const user = await getChatGPTUser();
  if (!user) return json({ error: "Autenticação necessária." }, 401);
  const db = database();
  if (!db) return json({ error: "Banco de governança indisponível." }, 503);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = typeof body?.action === "string" ? body.action : "";
  if (!body || !action) return json({ error: "Ação de governança inválida." }, 400);
  const now = Date.now();

  if (action === "create-organization") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 2 || name.length > 120) return json({ error: "Nome da organização inválido." }, 400);
    const id = crypto.randomUUID();
    await db.prepare(`INSERT INTO organizations (id, name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(id, name, user.userId, now, now).run();
    await db.prepare(`INSERT INTO organization_members (organization_id, user_id, email, role, status, invited_by, created_at, updated_at) VALUES (?, ?, ?, 'owner', 'active', ?, ?, ?)`)
      .bind(id, user.userId, user.email, user.userId, now, now).run();
    await audit(db, user.userId, "organization.created", { organizationId: id, subjectId: id, metadata: { name } });
    return json({ organization: { id, name, role: "owner", status: "active" } }, 201);
  }

  if (action === "invite-member") {
    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    if (!canAdminOrganization(await organizationRole(db, organizationId, user.userId))) return json({ error: "Somente owner/admin pode convidar membros." }, 403);
    const validated = validateInviteInput(body);
    if (validated.errors.length) return json({ error: validated.errors.join(" ") }, 400);
    const id = crypto.randomUUID();
    const acceptanceToken = `${id}.${crypto.randomUUID()}`;
    const expiresAt = now + validated.expiresInDays * 86_400_000;
    await db.prepare(
      `INSERT INTO organization_invites (id, organization_id, email, role, token_hash, status, invited_by, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
    ).bind(id, organizationId, validated.email, validated.role, await hash(acceptanceToken), user.userId, expiresAt, now, now).run();
    await audit(db, user.userId, "member.invited", { organizationId, subjectId: id, metadata: { email: validated.email, role: validated.role, expiresAt } });
    return json({ invite: { id, email: validated.email, role: validated.role, expiresAt }, acceptanceToken }, 201);
  }

  if (action === "accept-invite") {
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (token.length < 40 || token.length > 200) return json({ error: "Token de convite inválido." }, 400);
    const result = await db.prepare(
      `SELECT id, organization_id, email, role, expires_at, status FROM organization_invites WHERE token_hash = ? LIMIT 1`,
    ).bind(await hash(token)).all<{ id: string; organization_id: string; email: string; role: Exclude<OrganizationRole, "owner">; expires_at: number; status: string }>();
    const invite = result.results[0];
    if (!invite || invite.status !== "pending" || invite.expires_at < now || normalizeEmail(invite.email) !== normalizeEmail(user.email)) {
      return json({ error: "Convite expirado, já usado ou destinado a outro e-mail." }, 403);
    }
    await db.prepare(
      `INSERT INTO organization_members (organization_id, user_id, email, role, status, invited_by, created_at, updated_at)
       SELECT organization_id, ?, ?, role, 'active', invited_by, ?, ? FROM organization_invites WHERE id = ?
       ON CONFLICT(organization_id, user_id) DO UPDATE SET email = excluded.email, role = excluded.role, status = 'active', updated_at = excluded.updated_at`,
    ).bind(user.userId, user.email, now, now, invite.id).run();
    await db.prepare(`UPDATE organization_invites SET status = 'accepted', accepted_at = ?, accepted_by = ?, updated_at = ? WHERE id = ?`)
      .bind(now, user.userId, now, invite.id).run();
    await audit(db, user.userId, "member.invite-accepted", { organizationId: invite.organization_id, subjectId: user.userId });
    return json({ accepted: true, organizationId: invite.organization_id });
  }

  if (action === "update-member") {
    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    const targetUserId = typeof body.userId === "string" ? body.userId : "";
    const nextRole = String(body.role ?? "") as Exclude<OrganizationRole, "owner">;
    const nextStatus = String(body.status ?? "");
    const actorRole = await organizationRole(db, organizationId, user.userId);
    if (!canAdminOrganization(actorRole)) return json({ error: "Somente owner/admin pode gerenciar membros." }, 403);
    if (!["admin", "engineer", "reviewer", "viewer"].includes(nextRole) || !["active", "suspended"].includes(nextStatus)) return json({ error: "Papel ou estado de membro inválido." }, 400);
    const target = await db.prepare(`SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? LIMIT 1`)
      .bind(organizationId, targetUserId).all<{ role: OrganizationRole }>();
    if (!target.results[0] || target.results[0].role === "owner" || (actorRole === "admin" && target.results[0].role === "admin")) return json({ error: "Este membro só pode ser alterado pelo proprietário da organização." }, 403);
    await db.prepare(`UPDATE organization_members SET role = ?, status = ?, updated_at = ? WHERE organization_id = ? AND user_id = ?`)
      .bind(nextRole, nextStatus, now, organizationId, targetUserId).run();
    await audit(db, user.userId, "member.updated", { organizationId, subjectId: targetUserId, metadata: { role: nextRole, status: nextStatus } });
    return json({ updated: true });
  }

  if (action === "revoke-invite") {
    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    const inviteId = typeof body.inviteId === "string" ? body.inviteId : "";
    if (!canAdminOrganization(await organizationRole(db, organizationId, user.userId))) return json({ error: "Somente owner/admin pode revogar convites." }, 403);
    await db.prepare(`UPDATE organization_invites SET status = 'revoked', updated_at = ? WHERE id = ? AND organization_id = ? AND status = 'pending'`)
      .bind(now, inviteId, organizationId).run();
    await audit(db, user.userId, "member.invite-revoked", { organizationId, subjectId: inviteId });
    return json({ revoked: true });
  }

  if (action === "grant-project-access") {
    const projectId = typeof body.projectId === "string" ? body.projectId : "";
    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    const email = normalizeEmail(body.email);
    const accessRole = String(body.role ?? "") as ProjectAccessRole;
    const permission = await permissionFor(db, projectId, user.userId);
    if (!permission || permission.owner_id !== user.userId) return json({ error: "Somente o proprietário pode compartilhar o projeto." }, 403);
    if (!["editor", "reviewer", "viewer"].includes(accessRole)) return json({ error: "Papel de projeto inválido." }, 400);
    const member = await db.prepare(
      `SELECT user_id FROM organization_members WHERE organization_id = ? AND lower(email) = lower(?) AND status = 'active' LIMIT 1`,
    ).bind(organizationId, email).all<{ user_id: string }>();
    const target = member.results[0];
    if (!target) return json({ error: "O usuário precisa aceitar o convite antes do compartilhamento." }, 409);
    await db.prepare(
      `INSERT INTO project_access (project_id, user_id, organization_id, role, granted_by, created_at, updated_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(project_id, user_id) DO UPDATE SET organization_id = excluded.organization_id, role = excluded.role, granted_by = excluded.granted_by, updated_at = excluded.updated_at, revoked_at = NULL`,
    ).bind(projectId, target.user_id, organizationId, accessRole, user.userId, now, now).run();
    await audit(db, user.userId, "project.access-granted", { organizationId, projectId, subjectId: target.user_id, metadata: { email, role: accessRole } });
    return json({ granted: true });
  }

  if (action === "revoke-project-access") {
    const projectId = typeof body.projectId === "string" ? body.projectId : "";
    const targetUserId = typeof body.userId === "string" ? body.userId : "";
    const permission = await permissionFor(db, projectId, user.userId);
    if (!permission || permission.owner_id !== user.userId) return json({ error: "Somente o proprietário pode revogar acesso." }, 403);
    await db.prepare(`UPDATE project_access SET revoked_at = ?, updated_at = ? WHERE project_id = ? AND user_id = ? AND revoked_at IS NULL`)
      .bind(now, now, projectId, targetUserId).run();
    await audit(db, user.userId, "project.access-revoked", { projectId, subjectId: targetUserId });
    return json({ revoked: true });
  }

  if (action === "review-project") {
    const projectId = typeof body.projectId === "string" ? body.projectId : "";
    const projectRevision = Number(body.projectRevision);
    const decision = String(body.decision ?? "") as ApprovalDecision;
    const note = typeof body.note === "string" ? body.note.trim() : "";
    const evidenceUrl = typeof body.evidenceUrl === "string" ? body.evidenceUrl.trim() : "";
    const permission = await permissionFor(db, projectId, user.userId);
    if (!permission || permission.shared_role !== "reviewer" || permission.owner_id === user.userId) return json({ error: "A aprovação formal exige um revisor independente com acesso explícito." }, 403);
    if (permission.revision !== projectRevision) return json({ error: "A revisão mudou; recarregue antes de decidir." }, 409);
    if (!["approved", "changes-requested", "withdrawn"].includes(decision) || !note || note.length > 4000) return json({ error: "Decisão ou nota de revisão inválida." }, 400);
    if (evidenceUrl) {
      try { if (new URL(evidenceUrl).protocol !== "https:") throw new Error("protocol"); } catch { return json({ error: "A evidência deve ser uma URL HTTPS." }, 400); }
    }
    const id = crypto.randomUUID();
    await db.prepare(
      `INSERT INTO project_approvals (id, project_id, project_revision, reviewer_id, reviewer_email, decision, note, evidence_url, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, projectId, projectRevision, user.userId, user.email, decision, note, evidenceUrl || null, now).run();
    await audit(db, user.userId, `project.${decision}`, { projectId, subjectId: id, metadata: { projectRevision, evidenceUrl: evidenceUrl || null } });
    return json({ approval: { id, projectRevision, reviewerEmail: user.email, decision, note, evidenceUrl: evidenceUrl || null, createdAt: now } }, 201);
  }

  if (action === "set-retention") {
    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    if (!canAdminOrganization(await organizationRole(db, organizationId, user.userId))) return json({ error: "Somente owner/admin pode definir retenção." }, 403);
    const policy = validateRetentionPolicy(body);
    if (policy.errors.length) return json({ error: policy.errors.join(" ") }, 400);
    await db.prepare(
      `INSERT INTO organization_retention_policies (organization_id, revision_retention_days, attachment_retention_days, deleted_project_retention_days, legal_hold, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(organization_id) DO UPDATE SET revision_retention_days = excluded.revision_retention_days,
         attachment_retention_days = excluded.attachment_retention_days, deleted_project_retention_days = excluded.deleted_project_retention_days,
         legal_hold = excluded.legal_hold, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).bind(organizationId, policy.revisionRetentionDays, policy.attachmentRetentionDays, policy.deletedProjectRetentionDays, policy.legalHold ? 1 : 0, user.userId, now).run();
    await audit(db, user.userId, "organization.retention-updated", { organizationId, subjectId: organizationId, metadata: policy });
    return json({ policy: { organizationId, ...policy, updatedAt: now } });
  }

  if (action === "qualify-equipment") {
    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    const role = await organizationRole(db, organizationId, user.userId);
    if (!(role === "owner" || role === "admin" || role === "reviewer")) return json({ error: "Sem papel de revisão para qualificar componentes." }, 403);
    const qualification = validateQualificationInput(body);
    if (qualification.errors.length) return json({ error: qualification.errors.join(" ") }, 400);
    await db.prepare(
      `INSERT INTO equipment_qualifications (equipment_fingerprint, organization_id, status, reviewer_id, standard, evidence_url, reviewed_at, valid_until, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(equipment_fingerprint, organization_id) DO UPDATE SET status = excluded.status, reviewer_id = excluded.reviewer_id,
         standard = excluded.standard, evidence_url = excluded.evidence_url, reviewed_at = excluded.reviewed_at, valid_until = excluded.valid_until, revoked_at = NULL`,
    ).bind(qualification.fingerprint, organizationId, qualification.status, user.userId, qualification.standard, qualification.evidenceUrl, now, qualification.validUntil).run();
    await audit(db, user.userId, "equipment.qualified", { organizationId, subjectId: qualification.fingerprint, metadata: { status: qualification.status, standard: qualification.standard, validUntil: qualification.validUntil } });
    return json({ qualified: true });
  }

  return json({ error: "Ação de governança não reconhecida." }, 400);
}
