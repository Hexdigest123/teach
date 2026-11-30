CREATE TABLE "board_membership" (
	"course_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_membership_course_id_user_id_pk" PRIMARY KEY("course_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "course_invitation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"token_hash" text NOT NULL,
	"invited_by" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_invitation_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "course_invitation_email_normalised" CHECK ("course_invitation"."email" = lower(btrim("course_invitation"."email"))),
	CONSTRAINT "course_invitation_role" CHECK ("course_invitation"."role" in ('editor', 'learner')),
	CONSTRAINT "course_invitation_closed_once" CHECK ("course_invitation"."accepted_at" is null or "course_invitation"."revoked_at" is null)
);
--> statement-breakpoint
CREATE TABLE "notification_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"daily_reminder" boolean DEFAULT true NOT NULL,
	"reminder_minute" integer DEFAULT 1080 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_settings_minute" CHECK ("notification_settings"."reminder_minute" between 0 and 1439)
);
--> statement-breakpoint
CREATE TABLE "reminder_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"local_day" date NOT NULL,
	"due_count" integer NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminder_log_due" CHECK ("reminder_log"."due_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "board_membership" ADD CONSTRAINT "board_membership_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_membership" ADD CONSTRAINT "board_membership_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_invitation" ADD CONSTRAINT "course_invitation_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_invitation" ADD CONSTRAINT "course_invitation_invited_by_user_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_log" ADD CONSTRAINT "reminder_log_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_membership_user_idx" ON "board_membership" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "course_invitation_pending_idx" ON "course_invitation" USING btree ("course_id","email") WHERE "course_invitation"."accepted_at" is null and "course_invitation"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "course_invitation_email_idx" ON "course_invitation" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "reminder_log_user_day_idx" ON "reminder_log" USING btree ("user_id","local_day");