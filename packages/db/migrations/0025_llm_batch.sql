CREATE TABLE "lease" (
	"name" text PRIMARY KEY NOT NULL,
	"holder" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_request" (
	"hash" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"prompt_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"batch_id" text,
	"response" jsonb,
	"error_code" text,
	"charged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_request_mode" CHECK ("llm_request"."mode" in ('batch', 'live')),
	CONSTRAINT "llm_request_status" CHECK ("llm_request"."status" in ('pending', 'done', 'failed')),
	CONSTRAINT "llm_request_response_schema_version" CHECK ("llm_request"."response" is null or coalesce(jsonb_typeof("llm_request"."response" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
ALTER TABLE "llm_call" ADD COLUMN "batch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "llm_request_batch_idx" ON "llm_request" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "llm_request_updated_at_idx" ON "llm_request" USING btree ("updated_at");