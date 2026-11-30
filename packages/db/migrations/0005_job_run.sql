CREATE TABLE "job_run" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"queue" text NOT NULL,
	"course_id" uuid,
	"user_id" uuid,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"input_hash" text NOT NULL,
	"input" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"error" text,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_run_idempotency_key" UNIQUE("kind","entity_id","input_hash"),
	CONSTRAINT "job_run_status_known" CHECK ("job_run"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "job_run_attempts_not_negative" CHECK ("job_run"."attempt_count" >= 0),
	CONSTRAINT "job_run_input_schema_version" CHECK (coalesce(jsonb_typeof("job_run"."input" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
ALTER TABLE "job_run" ADD CONSTRAINT "job_run_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_run_status_idx" ON "job_run" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "job_run_course_idx" ON "job_run" USING btree ("course_id","created_at");