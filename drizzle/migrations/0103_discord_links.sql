CREATE TABLE `user_discord_links` (
	`user_id` text PRIMARY KEY NOT NULL,
	`discord_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_discord_links_discord_id_unique` ON `user_discord_links` (`discord_id`);
