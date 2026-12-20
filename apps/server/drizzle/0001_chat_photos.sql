CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`author_id` text NOT NULL,
	`kind` text NOT NULL,
	`text` text,
	`photo_id` text,
	`client_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "messages_kind_shape" CHECK(("messages"."kind" = 'text' and "messages"."text" is not null and "messages"."photo_id" is null) or ("messages"."kind" = 'photo' and "messages"."text" is null and "messages"."photo_id" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_photo_id_unique` ON `messages` (`photo_id`);--> statement-breakpoint
CREATE INDEX `messages_group_created_idx` ON `messages` (`group_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `messages_author_client_idx` ON `messages` (`author_id`,`client_id`);--> statement-breakpoint
CREATE TABLE `photo_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`photo_id` text NOT NULL,
	`author_id` text NOT NULL,
	`parent_id` text,
	`root_id` text,
	`text` text NOT NULL,
	`client_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_id`) REFERENCES `photo_comments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`root_id`) REFERENCES `photo_comments`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "photo_comments_reply_shape" CHECK(("photo_comments"."parent_id" is null) = ("photo_comments"."root_id" is null))
);
--> statement-breakpoint
CREATE INDEX `photo_comments_photo_created_idx` ON `photo_comments` (`photo_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `photo_comments_author_client_idx` ON `photo_comments` (`author_id`,`client_id`);--> statement-breakpoint
CREATE TABLE `photos` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`author_id` text NOT NULL,
	`caption` text,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`thumb_width` integer NOT NULL,
	`thumb_height` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `photos_group_created_idx` ON `photos` (`group_id`,`created_at`);