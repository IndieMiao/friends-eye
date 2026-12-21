ALTER TABLE `users` ADD `recovery_code_set_at` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `email` text;--> statement-breakpoint
ALTER TABLE `users` ADD `password_hash` text;--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
-- 老账号的恢复码都在注册时给过用户。
UPDATE `users` SET `recovery_code_set_at` = `created_at`;
