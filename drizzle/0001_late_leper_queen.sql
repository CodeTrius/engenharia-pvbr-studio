CREATE TABLE `equipment_qualifications` (
	`equipment_fingerprint` text NOT NULL,
	`organization_id` text NOT NULL,
	`status` text NOT NULL,
	`reviewer_id` text NOT NULL,
	`standard` text NOT NULL,
	`evidence_url` text NOT NULL,
	`reviewed_at` integer NOT NULL,
	`valid_until` integer,
	`revoked_at` integer,
	PRIMARY KEY(`equipment_fingerprint`, `organization_id`)
);
--> statement-breakpoint
CREATE INDEX `equipment_qualifications_org_idx` ON `equipment_qualifications` (`organization_id`,`status`);--> statement-breakpoint
CREATE TABLE `organization_members` (
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`invited_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `organization_members_user_idx` ON `organization_members` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `organizations_created_by_idx` ON `organizations` (`created_by`);--> statement-breakpoint
CREATE TABLE `project_access` (
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`organization_id` text,
	`role` text NOT NULL,
	`granted_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revoked_at` integer,
	PRIMARY KEY(`project_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `project_access_user_idx` ON `project_access` (`user_id`,`revoked_at`);--> statement-breakpoint
CREATE TABLE `project_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`author_id` text NOT NULL,
	`author_email` text NOT NULL,
	`body` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`resolved_at` integer,
	`resolved_by` text
);
--> statement-breakpoint
CREATE INDEX `project_comments_project_idx` ON `project_comments` (`project_id`,`created_at`);
--> statement-breakpoint
PRAGMA optimize;
