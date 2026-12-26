CREATE TABLE `ai_model_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL,
	`game_id` text,
	`round_no` integer,
	`attempt` integer NOT NULL,
	`model` text NOT NULL,
	`outcome` text NOT NULL,
	`http_status` integer,
	`prompt_tokens` integer,
	`cache_hit_tokens` integer,
	`completion_tokens` integer,
	`cost_micro_cny` integer NOT NULL,
	`elapsed_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ai_model_calls_outcome" CHECK("ai_model_calls"."outcome" in ('ok', 'format', 'unsafe', 'refused', 'timeout', 'error'))
);
--> statement-breakpoint
CREATE INDEX `ai_model_calls_game_idx` ON `ai_model_calls` (`game_id`,`round_no`);--> statement-breakpoint
CREATE INDEX `ai_model_calls_created_idx` ON `ai_model_calls` (`created_at`);