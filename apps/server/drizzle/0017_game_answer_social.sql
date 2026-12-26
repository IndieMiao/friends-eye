CREATE TABLE `game_answer_reactions` (
	`answer_id` text NOT NULL,
	`user_id` text NOT NULL,
	`emoji` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`answer_id`, `user_id`, `emoji`),
	FOREIGN KEY (`answer_id`) REFERENCES `game_answers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `game_answer_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`answer_id` text NOT NULL,
	`part` text NOT NULL,
	`reporter_id` text NOT NULL,
	`group_id` text NOT NULL,
	`reported_user_id` text,
	`snapshot` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`answer_id`) REFERENCES `game_answers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reported_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "game_answer_reports_part" CHECK("game_answer_reports"."part" in ('answer', 'ending'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_answer_reports_reporter_idx` ON `game_answer_reports` (`answer_id`,`part`,`reporter_id`);--> statement-breakpoint
CREATE INDEX `game_answer_reports_created_idx` ON `game_answer_reports` (`created_at`);--> statement-breakpoint
ALTER TABLE `game_answers` ADD `hidden_at` integer;--> statement-breakpoint
ALTER TABLE `game_answers` ADD `hidden_by` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `game_reports` ADD `highlight_answer_id` text REFERENCES game_answers(id);--> statement-breakpoint
ALTER TABLE `game_reports` ADD `highlight_reactors` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `game_answer_id` text REFERENCES game_answers(id);