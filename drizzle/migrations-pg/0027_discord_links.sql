CREATE TABLE "user_discord_links" (
	"user_id" text PRIMARY KEY NOT NULL,
	"discord_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "user_discord_links_discord_id_unique" UNIQUE("discord_id")
);
--> statement-breakpoint
ALTER TABLE "user_discord_links" ADD CONSTRAINT "user_discord_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
