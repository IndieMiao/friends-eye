CREATE TABLE `profile_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`author_id` text NOT NULL,
	`recipient_id` text NOT NULL,
	`kind` text NOT NULL,
	`text` text,
	`source_message_id` text,
	`source_comment_id` text,
	`source_photo_id` text,
	`tag` text,
	`status` text NOT NULL,
	`client_id` text,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipient_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_comment_id`) REFERENCES `photo_comments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "profile_entries_not_self" CHECK("profile_entries"."author_id" <> "profile_entries"."recipient_id"),
	CONSTRAINT "profile_entries_status" CHECK("profile_entries"."status" in ('pending', 'accepted', 'hidden', 'declined', 'removed')),
	CONSTRAINT "profile_entries_kind_shape" CHECK(("profile_entries"."kind" = 'story' and "profile_entries"."text" is not null and "profile_entries"."source_message_id" is null and "profile_entries"."source_comment_id" is null and "profile_entries"."source_photo_id" is null)
        or ("profile_entries"."kind" = 'quote' and "profile_entries"."text" is null and "profile_entries"."source_photo_id" is null and (("profile_entries"."source_message_id" is null) <> ("profile_entries"."source_comment_id" is null)))
        or ("profile_entries"."kind" = 'photo' and "profile_entries"."text" is null and "profile_entries"."source_message_id" is null and "profile_entries"."source_comment_id" is null and "profile_entries"."source_photo_id" is not null))
);
--> statement-breakpoint
CREATE INDEX `profile_entries_recipient_status_idx` ON `profile_entries` (`recipient_id`,`status`);--> statement-breakpoint
CREATE INDEX `profile_entries_author_created_idx` ON `profile_entries` (`author_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `profile_entries_author_client_idx` ON `profile_entries` (`author_id`,`client_id`);--> statement-breakpoint
ALTER TABLE `messages` ADD `withdrawn_at` integer;--> statement-breakpoint
ALTER TABLE `photo_comments` ADD `withdrawn_at` integer;