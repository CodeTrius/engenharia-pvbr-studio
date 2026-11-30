CREATE TABLE `project_revisions` (
	`project_id` text NOT NULL,
	`revision` integer NOT NULL,
	`payload_schema_version` integer NOT NULL,
	`payload` text NOT NULL,
	`name` text NOT NULL,
	`author_id` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`project_id`, `revision`)
);
--> statement-breakpoint
CREATE INDEX `project_revisions_project_idx` ON `project_revisions` (`project_id`,`revision`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`payload_schema_version` integer NOT NULL,
	`payload` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE INDEX `projects_owner_updated_idx` ON `projects` (`owner_id`,`updated_at`);