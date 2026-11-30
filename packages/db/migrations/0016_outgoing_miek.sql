CREATE TABLE "proof_assessment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"assessor" text NOT NULL,
	"model" text,
	"prompt_version" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proof_assessment_attempt_assessor_unique" UNIQUE("attempt_id","assessor"),
	CONSTRAINT "proof_assessment_assessor" CHECK ("proof_assessment"."assessor" in ('grader', 'validator')),
	CONSTRAINT "proof_assessment_result_schema_version" CHECK (coalesce(jsonb_typeof("proof_assessment"."result" -> 'schema_version') = 'number', false)),
	CONSTRAINT "proof_assessment_prompt_version" CHECK (length(btrim("proof_assessment"."prompt_version")) > 0)
);
--> statement-breakpoint
ALTER TABLE "item" DROP CONSTRAINT "item_answer_type";--> statement-breakpoint
ALTER TABLE "item_template" DROP CONSTRAINT "item_template_answer_type";--> statement-breakpoint
ALTER TABLE "proof_assessment" ADD CONSTRAINT "proof_assessment_attempt_id_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_answer_type" CHECK ("item"."answer_type" in ('math', 'matrix', 'set', 'steps', 'choice', 'ordering', 'gaps', 'code', 'proof'));--> statement-breakpoint
ALTER TABLE "item_template" ADD CONSTRAINT "item_template_answer_type" CHECK ("item_template"."answer_type" in ('math', 'matrix', 'set', 'steps', 'choice', 'ordering', 'gaps', 'code', 'proof'));