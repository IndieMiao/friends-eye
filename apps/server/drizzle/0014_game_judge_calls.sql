CREATE TABLE `game_judge_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`round_no` integer NOT NULL,
	`attempt` integer NOT NULL,
	`model` text NOT NULL,
	`outcome` text NOT NULL,
	`http_status` integer,
	`prompt_tokens` integer,
	`cache_hit_tokens` integer,
	`completion_tokens` integer,
	`elapsed_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "game_judge_calls_outcome" CHECK("game_judge_calls"."outcome" in ('ok', 'format', 'unsafe', 'refused', 'timeout', 'error'))
);
--> statement-breakpoint
CREATE INDEX `game_judge_calls_game_idx` ON `game_judge_calls` (`game_id`,`round_no`);--> statement-breakpoint
CREATE INDEX `game_judge_calls_created_idx` ON `game_judge_calls` (`created_at`);