CREATE TABLE "review_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"grade" smallint NOT NULL,
	"state_before" jsonb,
	"state_after" jsonb NOT NULL,
	"elapsed_days" integer NOT NULL,
	"scheduled_days" integer NOT NULL,
	"algorithm" text NOT NULL,
	"reviewed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_log_attempt_unique" UNIQUE("attempt_id"),
	CONSTRAINT "review_log_grade" CHECK ("review_log"."grade" between 1 and 4),
	CONSTRAINT "review_log_days" CHECK ("review_log"."elapsed_days" >= 0 and "review_log"."scheduled_days" >= 0),
	CONSTRAINT "review_log_state_before_schema_version" CHECK ("review_log"."state_before" is null or coalesce(jsonb_typeof("review_log"."state_before" -> 'schema_version') = 'number', false)),
	CONSTRAINT "review_log_state_after_schema_version" CHECK (coalesce(jsonb_typeof("review_log"."state_after" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "skill_state" (
	"user_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"status" text DEFAULT 'unseen' NOT NULL,
	"fragile" boolean DEFAULT false NOT NULL,
	"expertise" text DEFAULT 'novice' NOT NULL,
	"stability" double precision,
	"difficulty" double precision,
	"due_at" timestamp with time zone,
	"last_review_at" timestamp with time zone,
	"reps" integer DEFAULT 0 NOT NULL,
	"lapses" integer DEFAULT 0 NOT NULL,
	"counters" jsonb NOT NULL,
	"policy_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_state_user_id_skill_id_pk" PRIMARY KEY("user_id","skill_id"),
	CONSTRAINT "skill_state_status" CHECK ("skill_state"."status" in ('unseen', 'provisional', 'learning', 'consolidating', 'mastered')),
	CONSTRAINT "skill_state_expertise" CHECK ("skill_state"."expertise" in ('novice', 'intermediate', 'advanced')),
	CONSTRAINT "skill_state_reps" CHECK ("skill_state"."reps" >= 0 and "skill_state"."lapses" >= 0),
	CONSTRAINT "skill_state_counters_schema_version" CHECK (coalesce(jsonb_typeof("skill_state"."counters" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
ALTER TABLE "review_log" ADD CONSTRAINT "review_log_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_log" ADD CONSTRAINT "review_log_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_log" ADD CONSTRAINT "review_log_attempt_id_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_state" ADD CONSTRAINT "skill_state_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_state" ADD CONSTRAINT "skill_state_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_state" ADD CONSTRAINT "skill_state_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_state" ADD CONSTRAINT "skill_state_policy_version_policy_version_fk" FOREIGN KEY ("policy_version") REFERENCES "public"."policy"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_log_user_skill_reviewed_idx" ON "review_log" USING btree ("user_id","skill_id","reviewed_at");--> statement-breakpoint
CREATE INDEX "skill_state_user_course_due_idx" ON "skill_state" USING btree ("user_id","course_id","due_at");