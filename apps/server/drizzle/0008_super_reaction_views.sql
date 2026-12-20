CREATE TABLE `super_reaction_views` (
	`user_id` text NOT NULL,
	`super_reaction_id` text NOT NULL,
	`group_id` text NOT NULL,
	`seen_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `super_reaction_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`super_reaction_id`) REFERENCES `super_reactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `super_reaction_views_user_seen_idx` ON `super_reaction_views` (`user_id`,`seen_at`);--> statement-breakpoint
CREATE INDEX `super_reaction_views_group_user_idx` ON `super_reaction_views` (`group_id`,`user_id`);