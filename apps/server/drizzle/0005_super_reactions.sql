CREATE TABLE `super_reactions` (
	`id` text PRIMARY KEY NOT NULL,
	`reaction_id` text NOT NULL,
	`group_id` text NOT NULL,
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`reaction_id`) REFERENCES `reactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `super_reactions_reaction_idx` ON `super_reactions` (`reaction_id`);--> statement-breakpoint
CREATE INDEX `super_reactions_user_day_idx` ON `super_reactions` (`user_id`,`day`);