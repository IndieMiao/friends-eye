CREATE TABLE `game_scenarios` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`source` text NOT NULL,
	`status` text NOT NULL,
	`title` text NOT NULL,
	`title_key` text NOT NULL,
	`scene` text NOT NULL,
	`goal` text NOT NULL,
	`rule` text NOT NULL,
	`conditions` text NOT NULL,
	`solutions` text NOT NULL,
	`judging_points` text NOT NULL,
	`difficulty` text NOT NULL,
	`flavor` text NOT NULL,
	`batch_id` text,
	`created_at` integer NOT NULL,
	`removed_at` integer,
	`removed_reason` text,
	FOREIGN KEY (`batch_id`) REFERENCES `scenario_batches`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "game_scenarios_source" CHECK("game_scenarios"."source" in ('curated', 'generated')),
	CONSTRAINT "game_scenarios_status" CHECK("game_scenarios"."status" in ('active', 'removed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_scenarios_title_key_idx` ON `game_scenarios` (`title_key`);--> statement-breakpoint
CREATE INDEX `game_scenarios_status_idx` ON `game_scenarios` (`status`);--> statement-breakpoint
CREATE TABLE `scenario_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`requested` integer NOT NULL,
	`received` integer DEFAULT 0 NOT NULL,
	`accepted` integer DEFAULT 0 NOT NULL,
	`rejected` integer DEFAULT 0 NOT NULL,
	`error` text,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	CONSTRAINT "scenario_batches_status" CHECK("scenario_batches"."status" in ('running', 'done', 'failed', 'over_budget'))
);
--> statement-breakpoint
CREATE INDEX `scenario_batches_started_idx` ON `scenario_batches` (`started_at`);--> statement-breakpoint
CREATE TABLE `scenario_rejections` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`title` text,
	`reason` text NOT NULL,
	`detail` text NOT NULL,
	`candidate` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `scenario_batches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `scenario_rejections_batch_idx` ON `scenario_rejections` (`batch_id`);--> statement-breakpoint
CREATE TABLE `scenario_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`scenario_id` text NOT NULL,
	`game_id` text NOT NULL,
	`round_no` integer NOT NULL,
	`reporter_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scenario_reports_scenario_reporter_idx` ON `scenario_reports` (`scenario_id`,`reporter_id`);--> statement-breakpoint
ALTER TABLE `ai_model_calls` ADD `batch_id` text REFERENCES scenario_batches(id);--> statement-breakpoint
CREATE INDEX `ai_model_calls_batch_idx` ON `ai_model_calls` (`batch_id`);