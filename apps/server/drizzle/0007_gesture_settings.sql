CREATE TABLE `gesture_settings` (
	`group_id` text NOT NULL,
	`user_id` text NOT NULL,
	`quick_emoji` text,
	`quick_codeword_id` text,
	`hint_shown` integer DEFAULT 0 NOT NULL,
	`hint_used` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`group_id`, `user_id`),
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`quick_codeword_id`) REFERENCES `codewords`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "gesture_settings_codeword_has_emoji" CHECK("gesture_settings"."quick_codeword_id" is null or "gesture_settings"."quick_emoji" is not null)
);
