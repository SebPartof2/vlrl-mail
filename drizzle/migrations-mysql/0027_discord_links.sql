CREATE TABLE `user_discord_links` (
	`user_id` varchar(191) NOT NULL,
	`discord_id` varchar(191) NOT NULL,
	`created_at` bigint NOT NULL,
	CONSTRAINT `user_discord_links_user_id` PRIMARY KEY(`user_id`),
	CONSTRAINT `user_discord_links_discord_id_unique` UNIQUE(`discord_id`)
);
--> statement-breakpoint
ALTER TABLE `user_discord_links` ADD CONSTRAINT `user_discord_links_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;
