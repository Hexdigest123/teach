CREATE TABLE "budget" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"scope" text NOT NULL,
	"scope_id" uuid,
	"limit_micro_usd" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_scope_unique" UNIQUE NULLS NOT DISTINCT("scope","scope_id"),
	CONSTRAINT "budget_scope" CHECK ("budget"."scope" in ('instance', 'course', 'user')),
	CONSTRAINT "budget_limit_not_negative" CHECK ("budget"."limit_micro_usd" >= 0),
	CONSTRAINT "budget_scope_id_matches_scope" CHECK (("budget"."scope" = 'instance') = ("budget"."scope_id" is null))
);
--> statement-breakpoint
CREATE TABLE "llm_call" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"role" text NOT NULL,
	"provider_id" uuid,
	"model" text NOT NULL,
	"prompt_id" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"repair_rounds" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"user_id" uuid,
	"course_id" uuid,
	"job_run_id" uuid,
	"entity_kind" text,
	"entity_id" text,
	CONSTRAINT "llm_call_role" CHECK ("llm_call"."role" in ('author', 'validator', 'tutor', 'explainer', 'grader', 'vision', 'formaliser', 'embed')),
	CONSTRAINT "llm_call_status" CHECK ("llm_call"."status" in ('ok', 'error', 'invalid_output', 'budget_reached'))
);
--> statement-breakpoint
CREATE TABLE "model_slot" (
	"role" text PRIMARY KEY NOT NULL,
	"provider_id" uuid NOT NULL,
	"model" text NOT NULL,
	"params" jsonb DEFAULT '{"schema_version":1}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_slot_role" CHECK ("model_slot"."role" in ('author', 'validator', 'tutor', 'explainer', 'grader', 'vision', 'formaliser', 'embed')),
	CONSTRAINT "model_slot_params_schema_version" CHECK (coalesce(jsonb_typeof("model_slot"."params" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "provider" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"base_url" text,
	"api_key_ciphertext" text NOT NULL,
	"key_version" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_label_unique" UNIQUE("label"),
	CONSTRAINT "provider_kind" CHECK ("provider"."kind" in ('mistral', 'anthropic', 'openai_compatible')),
	CONSTRAINT "provider_key_version_positive" CHECK ("provider"."key_version" >= 1),
	CONSTRAINT "provider_base_url_for_compatible" CHECK ("provider"."kind" <> 'openai_compatible' or "provider"."base_url" is not null)
);
--> statement-breakpoint
ALTER TABLE "llm_call" ADD CONSTRAINT "llm_call_provider_id_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."provider"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_call" ADD CONSTRAINT "llm_call_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_slot" ADD CONSTRAINT "model_slot_provider_id_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."provider"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_call_created_at_idx" ON "llm_call" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "llm_call_user_created_at_idx" ON "llm_call" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "llm_call_course_created_at_idx" ON "llm_call" USING btree ("course_id","created_at");