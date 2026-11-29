CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"detail" jsonb NOT NULL,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_log_detail_schema_version" CHECK (coalesce(jsonb_typeof("audit_log"."detail" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "policy" (
	"version" integer PRIMARY KEY NOT NULL,
	"params" jsonb NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_version_positive" CHECK ("policy"."version" >= 1),
	CONSTRAINT "policy_params_schema_version" CHECK (coalesce(jsonb_typeof("policy"."params" -> 'schema_version') = 'number', false))
);
