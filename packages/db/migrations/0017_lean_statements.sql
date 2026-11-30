CREATE TABLE "formal_statement" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"template_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"reason" text,
	"statement_md" text NOT NULL,
	"lean_source" text,
	"imports" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"opens" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"toolchain" text,
	"mathlib_rev" text,
	"reference_proof" text,
	"back_translation_md" text,
	"meant_trivial" boolean DEFAULT false NOT NULL,
	"checks" jsonb,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "formal_statement_status" CHECK ("formal_statement"."status" in ('draft', 'verified', 'approved', 'unavailable')),
	CONSTRAINT "formal_statement_checks_schema_version" CHECK ("formal_statement"."checks" is null or coalesce(jsonb_typeof("formal_statement"."checks" -> 'schema_version') = 'number', false)),
	CONSTRAINT "formal_statement_approved_complete" CHECK ("formal_statement"."status" <> 'approved' or ("formal_statement"."lean_source" is not null and "formal_statement"."toolchain" is not null and "formal_statement"."mathlib_rev" is not null and "formal_statement"."approved_by" is not null and "formal_statement"."approved_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "lean_golden_run" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"fingerprint_key" text NOT NULL,
	"fingerprint" jsonb NOT NULL,
	"report" jsonb NOT NULL,
	"kernel" text NOT NULL,
	"passes" boolean NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lean_golden_run_fingerprint_schema_version" CHECK (coalesce(jsonb_typeof("lean_golden_run"."fingerprint" -> 'schema_version') = 'number', false)),
	CONSTRAINT "lean_golden_run_report_schema_version" CHECK (coalesce(jsonb_typeof("lean_golden_run"."report" -> 'schema_version') = 'number', false)),
	CONSTRAINT "lean_golden_run_kernel" CHECK ("lean_golden_run"."kernel" in ('lean', 'fake', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "formal_statement" ADD CONSTRAINT "formal_statement_template_id_item_template_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."item_template"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "formal_statement" ADD CONSTRAINT "formal_statement_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lean_golden_run" ADD CONSTRAINT "lean_golden_run_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "formal_statement_template_unique" ON "formal_statement" USING btree ("template_id");--> statement-breakpoint
CREATE INDEX "formal_statement_status_idx" ON "formal_statement" USING btree ("status");--> statement-breakpoint
CREATE INDEX "lean_golden_run_fingerprint_idx" ON "lean_golden_run" USING btree ("fingerprint_key","created_at");