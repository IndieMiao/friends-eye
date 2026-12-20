CREATE TABLE `codeword_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`codeword_id` text NOT NULL,
	`emoji` text NOT NULL,
	`meaning` text NOT NULL,
	`description` text,
	`edited_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`codeword_id`) REFERENCES `codewords`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`edited_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `codeword_versions_codeword_idx` ON `codeword_versions` (`codeword_id`);--> statement-breakpoint
CREATE TABLE `codewords` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`emoji` text NOT NULL,
	`meaning` text NOT NULL,
	`description` text,
	`current_version_id` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_by` text,
	`deleted_at` integer,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deleted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `codewords_group_idx` ON `codewords` (`group_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `codewords_group_emoji_active_idx` ON `codewords` (`group_id`,`emoji`) WHERE "codewords"."deleted_at" is null;--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_id` text NOT NULL,
	`group_id` text NOT NULL,
	`kind` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`read_at` integer,
	FOREIGN KEY (`recipient_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "notifications_kind" CHECK("notifications"."kind" in ('reactions', 'reply', 'mention')),
	CONSTRAINT "notifications_target_type" CHECK("notifications"."target_type" in ('photo', 'message', 'comment'))
);
--> statement-breakpoint
CREATE INDEX `notifications_recipient_updated_idx` ON `notifications` (`recipient_id`,`updated_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_unread_reactions_idx` ON `notifications` (`recipient_id`,`target_type`,`target_id`) WHERE "notifications"."kind" = 'reactions' and "notifications"."read_at" is null;--> statement-breakpoint
CREATE TABLE `reaction_closures` (
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`group_id` text NOT NULL,
	`closed_by` text NOT NULL,
	`closed_at` integer NOT NULL,
	PRIMARY KEY(`target_type`, `target_id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`closed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `reaction_removals` (
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`emoji` text NOT NULL,
	`group_id` text NOT NULL,
	`removed_by` text NOT NULL,
	`removed_at` integer NOT NULL,
	PRIMARY KEY(`target_type`, `target_id`, `emoji`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`removed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `reactions` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`user_id` text NOT NULL,
	`emoji` text NOT NULL,
	`codeword_version_id` text,
	`created_at` integer NOT NULL,
	`withdrawn_at` integer,
	`removed_by` text,
	`removed_at` integer,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`codeword_version_id`) REFERENCES `codeword_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`removed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reactions_target_type" CHECK("reactions"."target_type" in ('photo', 'message', 'comment'))
);
--> statement-breakpoint
CREATE INDEX `reactions_target_idx` ON `reactions` (`target_type`,`target_id`);--> statement-breakpoint
CREATE INDEX `reactions_codeword_version_idx` ON `reactions` (`codeword_version_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `reactions_active_idx` ON `reactions` (`target_type`,`target_id`,`user_id`,`emoji`) WHERE "reactions"."withdrawn_at" is null and "reactions"."removed_at" is null;