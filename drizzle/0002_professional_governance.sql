CREATE TABLE `organization_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`status` text NOT NULL,
	`invited_by` text NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`accepted_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `organization_invites_org_idx` ON `organization_invites` (`organization_id`,`status`);
--> statement-breakpoint
CREATE INDEX `organization_invites_email_idx` ON `organization_invites` (`email`,`status`);
--> statement-breakpoint
CREATE TABLE `project_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`project_revision` integer NOT NULL,
	`reviewer_id` text NOT NULL,
	`reviewer_email` text NOT NULL,
	`decision` text NOT NULL,
	`note` text NOT NULL,
	`evidence_url` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `project_approvals_revision_idx` ON `project_approvals` (`project_id`,`project_revision`);
--> statement-breakpoint
CREATE TABLE `project_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`project_revision` integer NOT NULL,
	`object_key` text NOT NULL,
	`file_name` text NOT NULL,
	`media_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`checksum` text NOT NULL,
	`category` text NOT NULL,
	`uploaded_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE INDEX `project_attachments_project_idx` ON `project_attachments` (`project_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `organization_retention_policies` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`revision_retention_days` integer NOT NULL,
	`attachment_retention_days` integer NOT NULL,
	`deleted_project_retention_days` integer NOT NULL,
	`legal_hold` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `governance_audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text,
	`project_id` text,
	`actor_id` text NOT NULL,
	`action` text NOT NULL,
	`subject_id` text,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `governance_audit_project_idx` ON `governance_audit_events` (`project_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `governance_audit_org_idx` ON `governance_audit_events` (`organization_id`,`created_at`);
--> statement-breakpoint
PRAGMA optimize;
