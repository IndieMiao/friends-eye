CREATE TABLE `photo_images` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`uploader_id` text NOT NULL,
	`photo_id` text,
	`position` integer,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`thumb_width` integer NOT NULL,
	`thumb_height` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploader_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "photo_images_batch_shape" CHECK(("photo_images"."photo_id" is null) = ("photo_images"."position" is null)),
	CONSTRAINT "photo_images_position" CHECK("photo_images"."position" is null or "photo_images"."position" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photo_images_photo_position_idx` ON `photo_images` (`photo_id`,`position`);--> statement-breakpoint
CREATE INDEX `photo_images_uploader_idx` ON `photo_images` (`uploader_id`,`photo_id`);--> statement-breakpoint
CREATE INDEX `photo_images_created_idx` ON `photo_images` (`created_at`);