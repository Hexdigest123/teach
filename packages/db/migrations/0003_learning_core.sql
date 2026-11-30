CREATE TABLE "attempt" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"study_session_id" uuid,
	"mode" text NOT NULL,
	"answer" jsonb NOT NULL,
	"modality" text NOT NULL,
	"confidence" smallint,
	"hint_rung" smallint DEFAULT 0 NOT NULL,
	"revealed" boolean DEFAULT false NOT NULL,
	"duration_ms" integer,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"policy_version" integer NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"outcome_source" text,
	"fsrs_grade" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attempt_mode" CHECK ("attempt"."mode" in ('diagnose', 'introduce', 'practice', 'check', 'mock')),
	CONSTRAINT "attempt_modality" CHECK ("attempt"."modality" in ('math', 'choice', 'code', 'photo', 'text')),
	CONSTRAINT "attempt_answer_schema_version" CHECK (coalesce(jsonb_typeof("attempt"."answer" -> 'schema_version') = 'number', false)),
	CONSTRAINT "attempt_confidence" CHECK ("attempt"."confidence" is null or "attempt"."confidence" between 1 and 4),
	CONSTRAINT "attempt_hint_rung" CHECK ("attempt"."hint_rung" between 0 and 4),
	CONSTRAINT "attempt_duration" CHECK ("attempt"."duration_ms" is null or "attempt"."duration_ms" >= 0),
	CONSTRAINT "attempt_outcome" CHECK ("attempt"."outcome" in ('pending', 'correct', 'incorrect', 'partial', 'inconclusive')),
	CONSTRAINT "attempt_outcome_source" CHECK ("attempt"."outcome_source" is null or "attempt"."outcome_source" in ('cas', 'tests', 'lean', 'key', 'ai', 'self', 'ai+self')),
	CONSTRAINT "attempt_fsrs_grade" CHECK ("attempt"."fsrs_grade" is null or "attempt"."fsrs_grade" between 1 and 4),
	CONSTRAINT "attempt_resolution" CHECK (("attempt"."outcome" <> 'pending' or ("attempt"."outcome_source" is null and "attempt"."fsrs_grade" is null))
				and ("attempt"."outcome_source" is null or "attempt"."outcome" not in ('pending', 'inconclusive')))
);
--> statement-breakpoint
CREATE TABLE "course" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"locale" text DEFAULT 'de' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"policy_version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_title" CHECK (length(btrim("course"."title")) > 0),
	CONSTRAINT "course_locale" CHECK ("course"."locale" in ('de', 'en')),
	CONSTRAINT "course_status" CHECK ("course"."status" in ('draft', 'processing', 'review', 'active', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"body_md" text NOT NULL,
	"citations" jsonb DEFAULT '{"schema_version": 1, "items": []}'::jsonb NOT NULL,
	"model" text,
	"prompt_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_citations_schema_version" CHECK (coalesce(jsonb_typeof("feedback"."citations" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "item" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"template_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"variant_key" text NOT NULL,
	"answer_type" text NOT NULL,
	"params" jsonb DEFAULT '{"schema_version": 1}'::jsonb NOT NULL,
	"prompt_md" text NOT NULL,
	"expected" jsonb,
	"checker_spec" jsonb NOT NULL,
	"reference_solution_md" text,
	"hints" jsonb,
	"choices" jsonb,
	"tests" jsonb,
	"expected_seconds" integer DEFAULT 120 NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_task_id" uuid,
	"heldout" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_template_variant_unique" UNIQUE("template_id","variant_key"),
	CONSTRAINT "item_id_course_unique" UNIQUE("id","course_id"),
	CONSTRAINT "item_answer_type" CHECK ("item"."answer_type" in ('math', 'matrix', 'set', 'steps', 'choice', 'ordering', 'gaps', 'code')),
	CONSTRAINT "item_variant_key" CHECK (length(btrim("item"."variant_key")) > 0),
	CONSTRAINT "item_source" CHECK ("item"."source" in ('generated', 'sheet', 'exam', 'manual')),
	CONSTRAINT "item_status" CHECK ("item"."status" in ('draft', 'active', 'suspended', 'retired')),
	CONSTRAINT "item_expected_seconds" CHECK ("item"."expected_seconds" > 0),
	CONSTRAINT "item_params_schema_version" CHECK (coalesce(jsonb_typeof("item"."params" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_expected_schema_version" CHECK ("item"."expected" is null or coalesce(jsonb_typeof("item"."expected" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_checker_spec_schema_version" CHECK (coalesce(jsonb_typeof("item"."checker_spec" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_hints_schema_version" CHECK ("item"."hints" is null or coalesce(jsonb_typeof("item"."hints" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_choices_schema_version" CHECK ("item"."choices" is null or coalesce(jsonb_typeof("item"."choices" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_tests_schema_version" CHECK ("item"."tests" is null or coalesce(jsonb_typeof("item"."tests" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "item_skill" (
	"item_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	CONSTRAINT "item_skill_item_id_skill_id_pk" PRIMARY KEY("item_id","skill_id"),
	CONSTRAINT "item_skill_role" CHECK ("item_skill"."role" in ('primary', 'secondary'))
);
--> statement-breakpoint
CREATE TABLE "item_template" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"answer_type" text NOT NULL,
	"purpose" text DEFAULT 'check' NOT NULL,
	"target_level" text DEFAULT 'apply' NOT NULL,
	"prompt_template_md" text NOT NULL,
	"param_schema" jsonb,
	"generator_code" text,
	"solver_code" text,
	"checker_spec" jsonb,
	"distractors" jsonb,
	"rubric" jsonb,
	"hints" jsonb,
	"expected_seconds" integer DEFAULT 120 NOT NULL,
	"origin_source_task_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"validation_report" jsonb,
	"created_by" text DEFAULT 'user' NOT NULL,
	"model" text,
	"prompt_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_template_id_course_unique" UNIQUE("id","course_id"),
	CONSTRAINT "item_template_answer_type" CHECK ("item_template"."answer_type" in ('math', 'matrix', 'set', 'steps', 'choice', 'ordering', 'gaps', 'code')),
	CONSTRAINT "item_template_purpose" CHECK ("item_template"."purpose" in ('probe', 'worked_example', 'practice', 'check')),
	CONSTRAINT "item_template_target_level" CHECK ("item_template"."target_level" in ('recall', 'apply', 'analyse')),
	CONSTRAINT "item_template_status" CHECK ("item_template"."status" in ('draft', 'validated', 'rejected', 'approved', 'suspended', 'retired')),
	CONSTRAINT "item_template_created_by" CHECK ("item_template"."created_by" in ('model', 'user')),
	CONSTRAINT "item_template_expected_seconds" CHECK ("item_template"."expected_seconds" > 0),
	CONSTRAINT "item_template_param_schema" CHECK ("item_template"."param_schema" is null or coalesce(jsonb_typeof("item_template"."param_schema" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_template_checker_spec" CHECK ("item_template"."checker_spec" is null or coalesce(jsonb_typeof("item_template"."checker_spec" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_template_distractors" CHECK ("item_template"."distractors" is null or coalesce(jsonb_typeof("item_template"."distractors" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_template_rubric" CHECK ("item_template"."rubric" is null or coalesce(jsonb_typeof("item_template"."rubric" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_template_hints" CHECK ("item_template"."hints" is null or coalesce(jsonb_typeof("item_template"."hints" -> 'schema_version') = 'number', false)),
	CONSTRAINT "item_template_validation_report" CHECK ("item_template"."validation_report" is null or coalesce(jsonb_typeof("item_template"."validation_report" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "skill" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description_md" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'procedural' NOT NULL,
	"target_level" text DEFAULT 'apply' NOT NULL,
	"exam_weight" double precision DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"origin" jsonb DEFAULT '{"schema_version": 1, "chunk_ids": []}'::jsonb NOT NULL,
	"prompt_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_course_slug_unique" UNIQUE("course_id","slug"),
	CONSTRAINT "skill_slug" CHECK ("skill"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "skill_name" CHECK (length(btrim("skill"."name")) > 0),
	CONSTRAINT "skill_kind" CHECK ("skill"."kind" in ('procedural', 'conceptual', 'proof')),
	CONSTRAINT "skill_target_level" CHECK ("skill"."target_level" in ('recall', 'apply', 'analyse')),
	CONSTRAINT "skill_exam_weight" CHECK ("skill"."exam_weight" >= 0 and "skill"."exam_weight" <= 1),
	CONSTRAINT "skill_status" CHECK ("skill"."status" in ('draft', 'approved', 'retired')),
	CONSTRAINT "skill_origin_schema_version" CHECK (coalesce(jsonb_typeof("skill"."origin" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "study_session" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"plan" jsonb DEFAULT '{"schema_version": 1, "tasks": []}'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "study_session_owner_unique" UNIQUE("id","user_id","course_id"),
	CONSTRAINT "study_session_mode" CHECK ("study_session"."mode" in ('diagnose', 'introduce', 'practice', 'check', 'mock')),
	CONSTRAINT "study_session_plan_schema_version" CHECK (coalesce(jsonb_typeof("study_session"."plan" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "template_skill" (
	"template_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	CONSTRAINT "template_skill_template_id_skill_id_pk" PRIMARY KEY("template_id","skill_id"),
	CONSTRAINT "template_skill_role" CHECK ("template_skill"."role" in ('primary', 'secondary'))
);
--> statement-breakpoint
CREATE TABLE "verdict" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"source" text NOT NULL,
	"outcome" text NOT NULL,
	"score" double precision,
	"first_error_step" integer,
	"misconception_id" uuid,
	"detail" jsonb DEFAULT '{"schema_version": 1}'::jsonb NOT NULL,
	"engine_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verdict_source" CHECK ("verdict"."source" in ('cas', 'tests', 'lean', 'key', 'ai', 'self')),
	CONSTRAINT "verdict_outcome" CHECK ("verdict"."outcome" in ('correct', 'incorrect', 'partial', 'inconclusive')),
	CONSTRAINT "verdict_score" CHECK ("verdict"."score" is null or "verdict"."score" between 0 and 1),
	CONSTRAINT "verdict_first_error_step" CHECK ("verdict"."first_error_step" is null or "verdict"."first_error_step" >= 1),
	CONSTRAINT "verdict_detail_schema_version" CHECK (coalesce(jsonb_typeof("verdict"."detail" -> 'schema_version') = 'number', false)),
	CONSTRAINT "verdict_engine_version" CHECK (length(btrim("verdict"."engine_version")) > 0)
);
--> statement-breakpoint
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_policy_version_policy_version_fk" FOREIGN KEY ("policy_version") REFERENCES "public"."policy"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_item_course_fk" FOREIGN KEY ("item_id","course_id") REFERENCES "public"."item"("id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_study_session_fk" FOREIGN KEY ("study_session_id","user_id","course_id") REFERENCES "public"."study_session"("id","user_id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course" ADD CONSTRAINT "course_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course" ADD CONSTRAINT "course_policy_version_policy_version_fk" FOREIGN KEY ("policy_version") REFERENCES "public"."policy"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_attempt_id_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_template_course_fk" FOREIGN KEY ("template_id","course_id") REFERENCES "public"."item_template"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_skill" ADD CONSTRAINT "item_skill_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_skill" ADD CONSTRAINT "item_skill_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_template" ADD CONSTRAINT "item_template_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill" ADD CONSTRAINT "skill_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_session" ADD CONSTRAINT "study_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_session" ADD CONSTRAINT "study_session_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_skill" ADD CONSTRAINT "template_skill_template_id_item_template_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."item_template"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_skill" ADD CONSTRAINT "template_skill_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verdict" ADD CONSTRAINT "verdict_attempt_id_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempt_user_item_idx" ON "attempt" USING btree ("user_id","item_id");--> statement-breakpoint
CREATE INDEX "attempt_user_course_submitted_idx" ON "attempt" USING btree ("user_id","course_id","submitted_at");--> statement-breakpoint
CREATE INDEX "attempt_study_session_idx" ON "attempt" USING btree ("study_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attempt_one_answer_per_item_in_session_idx" ON "attempt" USING btree ("study_session_id","item_id") WHERE "attempt"."study_session_id" is not null and "attempt"."mode" in ('diagnose', 'check', 'mock');--> statement-breakpoint
CREATE INDEX "course_owner_idx" ON "course" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "feedback_attempt_idx" ON "feedback" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "item_course_status_idx" ON "item" USING btree ("course_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "item_skill_one_primary_idx" ON "item_skill" USING btree ("item_id") WHERE "item_skill"."role" = 'primary';--> statement-breakpoint
CREATE INDEX "item_skill_skill_item_idx" ON "item_skill" USING btree ("skill_id","item_id");--> statement-breakpoint
CREATE INDEX "item_template_course_status_idx" ON "item_template" USING btree ("course_id","status");--> statement-breakpoint
CREATE INDEX "study_session_user_course_started_idx" ON "study_session" USING btree ("user_id","course_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "template_skill_one_primary_idx" ON "template_skill" USING btree ("template_id") WHERE "template_skill"."role" = 'primary';--> statement-breakpoint
CREATE INDEX "template_skill_skill_idx" ON "template_skill" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "verdict_attempt_idx" ON "verdict" USING btree ("attempt_id");