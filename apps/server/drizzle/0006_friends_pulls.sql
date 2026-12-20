CREATE TABLE `group_pulls` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`inviter_id` text NOT NULL,
	`invitee_id` text NOT NULL,
	`status` text NOT NULL,
	`delivered` integer NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`responded_at` integer,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`inviter_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invitee_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "group_pulls_not_self" CHECK("group_pulls"."inviter_id" <> "group_pulls"."invitee_id"),
	CONSTRAINT "group_pulls_status" CHECK("group_pulls"."status" in ('pending', 'accepted', 'declined', 'revoked'))
);
--> statement-breakpoint
CREATE INDEX `group_pulls_group_invitee_idx` ON `group_pulls` (`group_id`,`invitee_id`);--> statement-breakpoint
CREATE INDEX `group_pulls_invitee_status_idx` ON `group_pulls` (`invitee_id`,`status`);--> statement-breakpoint
ALTER TABLE `invites` ADD `source` text DEFAULT 'link' NOT NULL;--> statement-breakpoint
ALTER TABLE `memberships` ADD `pull_id` text REFERENCES group_pulls(id);