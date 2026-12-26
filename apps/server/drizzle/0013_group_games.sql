CREATE TABLE `game_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`round_id` text NOT NULL,
	`user_id` text NOT NULL,
	`request_id` text NOT NULL,
	`status` text NOT NULL,
	`text` text,
	`verdict` text,
	`reason_code` text,
	`ending` text,
	`score` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`round_id`) REFERENCES `game_rounds`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "game_answers_status" CHECK("game_answers"."status" in ('submitted', 'skipped', 'withdrawn'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_answers_round_user_idx` ON `game_answers` (`round_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `game_events` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`round_no` integer,
	`kind` text NOT NULL,
	`actor` text,
	`role` text NOT NULL,
	`code` text,
	`elapsed_ms` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `game_events_game_idx` ON `game_events` (`game_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `game_reports` (
	`game_id` text PRIMARY KEY NOT NULL,
	`outcome` text NOT NULL,
	`standings` text NOT NULL,
	`champion_ids` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `game_rounds` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`round_no` integer NOT NULL,
	`scenario_id` text NOT NULL,
	`scenario_version` integer NOT NULL,
	`scenario_title` text NOT NULL,
	`scenario_prompt` text NOT NULL,
	`status` text NOT NULL,
	`void_reason` text,
	`started_at` integer,
	`judging_started_at` integer,
	`revealed_at` integer,
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "game_rounds_status" CHECK("game_rounds"."status" in ('pending', 'answering', 'judging', 'revealed', 'void'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_rounds_game_round_idx` ON `game_rounds` (`game_id`,`round_no`);--> statement-breakpoint
CREATE TABLE `game_seats` (
	`game_id` text NOT NULL,
	`user_id` text NOT NULL,
	`seat_no` integer NOT NULL,
	`status` text NOT NULL,
	`joined_at` integer NOT NULL,
	`left_at` integer,
	PRIMARY KEY(`game_id`, `user_id`),
	FOREIGN KEY (`game_id`) REFERENCES `games`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "game_seats_status" CHECK("game_seats"."status" in ('joined', 'quit', 'left_group'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_seats_game_seat_idx` ON `game_seats` (`game_id`,`seat_no`);--> statement-breakpoint
CREATE TABLE `games` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`host_id` text NOT NULL,
	`phase` text NOT NULL,
	`round_no` integer DEFAULT 0 NOT NULL,
	`deadline_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	`rules` text NOT NULL,
	`invite_message_id` text,
	`report_message_id` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`ended_at` integer,
	`expires_at` integer,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`host_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invite_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`report_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "games_phase" CHECK("games"."phase" in ('recruiting', 'answering', 'judging', 'revealing', 'settled', 'cancelled', 'expired', 'aborted'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `games_group_active_idx` ON `games` (`group_id`) WHERE "games"."phase" in ('recruiting', 'answering', 'judging', 'revealing');--> statement-breakpoint
CREATE INDEX `games_group_created_idx` ON `games` (`group_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `games_phase_deadline_idx` ON `games` (`phase`,`deadline_at`);