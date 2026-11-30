CREATE TABLE "badge_award" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"badge" text NOT NULL,
	"tier" integer DEFAULT 1 NOT NULL,
	"course_id" uuid,
	"awarded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"evidence" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "badge_award_unique" UNIQUE NULLS NOT DISTINCT("user_id","badge","tier","course_id"),
	CONSTRAINT "badge_award_badge" CHECK ("badge_award"."badge" in ('first_session', 'steady', 'starting_point', 'mastered', 'long_way_back', 'mistake_fixed', 'fresh_eyes', 'well_calibrated', 'dress_rehearsal')),
	CONSTRAINT "badge_award_tier" CHECK ("badge_award"."tier" >= 1),
	CONSTRAINT "badge_award_evidence_schema_version" CHECK (coalesce(jsonb_typeof("badge_award"."evidence" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "game_state" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"xp_total" integer DEFAULT 0 NOT NULL,
	"xp_week" integer DEFAULT 0 NOT NULL,
	"week_start" date,
	"streak_days" integer DEFAULT 0 NOT NULL,
	"streak_best" integer DEFAULT 0 NOT NULL,
	"freezes_held" integer DEFAULT 0 NOT NULL,
	"last_goal_day" date,
	"policy_version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_state_non_negative" CHECK ("game_state"."xp_total" >= 0 and "game_state"."xp_week" >= 0 and "game_state"."streak_days" >= 0
				and "game_state"."streak_best" >= "game_state"."streak_days" and "game_state"."freezes_held" >= 0)
);
--> statement-breakpoint
CREATE TABLE "xp_event" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid,
	"attempt_id" uuid,
	"kind" text NOT NULL,
	"xp" integer NOT NULL,
	"local_day" date NOT NULL,
	"source_key" text NOT NULL,
	"policy_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "xp_event_source_unique" UNIQUE("user_id","source_key","kind"),
	CONSTRAINT "xp_event_kind" CHECK ("xp_event"."kind" in ('task', 'correct', 'gap', 'confidence', 'practice', 'introduction', 'diagnosis', 'mock', 'quest')),
	CONSTRAINT "xp_event_positive" CHECK ("xp_event"."xp" > 0)
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "game_mode" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "sound_effects" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "badge_award" ADD CONSTRAINT "badge_award_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "badge_award" ADD CONSTRAINT "badge_award_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_state" ADD CONSTRAINT "game_state_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_state" ADD CONSTRAINT "game_state_policy_version_policy_version_fk" FOREIGN KEY ("policy_version") REFERENCES "public"."policy"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xp_event" ADD CONSTRAINT "xp_event_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xp_event" ADD CONSTRAINT "xp_event_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xp_event" ADD CONSTRAINT "xp_event_attempt_id_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "xp_event" ADD CONSTRAINT "xp_event_policy_version_policy_version_fk" FOREIGN KEY ("policy_version") REFERENCES "public"."policy"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "badge_award_user_idx" ON "badge_award" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "xp_event_user_day_idx" ON "xp_event" USING btree ("user_id","local_day");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_game_mode" CHECK ("user"."game_mode" in ('full', 'calm', 'off'));