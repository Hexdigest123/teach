CREATE TABLE "mock_exam" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"source_document_id" uuid,
	"title" text NOT NULL,
	"duration_minutes" integer NOT NULL,
	"total_points" double precision DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mock_exam_id_course_unique" UNIQUE("id","course_id"),
	CONSTRAINT "mock_exam_title" CHECK (length(btrim("mock_exam"."title")) > 0),
	CONSTRAINT "mock_exam_duration" CHECK ("mock_exam"."duration_minutes" between 1 and 600),
	CONSTRAINT "mock_exam_total_points" CHECK ("mock_exam"."total_points" >= 0),
	CONSTRAINT "mock_exam_status" CHECK ("mock_exam"."status" in ('draft', 'ready', 'retired'))
);
--> statement-breakpoint
CREATE TABLE "mock_exam_part" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"mock_exam_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"points" double precision NOT NULL,
	"grading" text DEFAULT 'checker' NOT NULL,
	CONSTRAINT "mock_exam_part_ordinal_unique" UNIQUE("mock_exam_id","ordinal"),
	CONSTRAINT "mock_exam_part_item_unique" UNIQUE("mock_exam_id","item_id"),
	CONSTRAINT "mock_exam_part_ordinal" CHECK ("mock_exam_part"."ordinal" >= 1),
	CONSTRAINT "mock_exam_part_points" CHECK ("mock_exam_part"."points" > 0),
	CONSTRAINT "mock_exam_part_grading" CHECK ("mock_exam_part"."grading" in ('checker', 'self'))
);
--> statement-breakpoint
CREATE TABLE "mock_sitting" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"mock_exam_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"study_session_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone,
	"graded_at" timestamp with time zone,
	"points_awarded" double precision,
	"total_points" double precision NOT NULL,
	"predicted_band" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mock_sitting_once_unique" UNIQUE("mock_exam_id","user_id"),
	CONSTRAINT "mock_sitting_deadline" CHECK ("mock_sitting"."deadline_at" > "mock_sitting"."started_at"),
	CONSTRAINT "mock_sitting_points" CHECK ("mock_sitting"."points_awarded" is null or "mock_sitting"."points_awarded" between 0 and "mock_sitting"."total_points"),
	CONSTRAINT "mock_sitting_graded" CHECK (("mock_sitting"."graded_at" is null) = ("mock_sitting"."points_awarded" is null)),
	CONSTRAINT "mock_sitting_predicted_band" CHECK (coalesce(jsonb_typeof("mock_sitting"."predicted_band" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
CREATE TABLE "mock_sitting_answer" (
	"sitting_id" uuid NOT NULL,
	"part_id" uuid NOT NULL,
	"answer" jsonb NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	"self_points" double precision,
	"self_assessed_at" timestamp with time zone,
	CONSTRAINT "mock_sitting_answer_sitting_id_part_id_pk" PRIMARY KEY("sitting_id","part_id"),
	CONSTRAINT "mock_sitting_answer_self_points" CHECK (("mock_sitting_answer"."self_points" is null) = ("mock_sitting_answer"."self_assessed_at" is null) and ("mock_sitting_answer"."self_points" is null or "mock_sitting_answer"."self_points" >= 0)),
	CONSTRAINT "mock_sitting_answer_schema_version" CHECK (coalesce(jsonb_typeof("mock_sitting_answer"."answer" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
ALTER TABLE "mock_exam" ADD CONSTRAINT "mock_exam_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_exam" ADD CONSTRAINT "mock_exam_source_document_id_source_document_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."source_document"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_exam" ADD CONSTRAINT "mock_exam_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_exam_part" ADD CONSTRAINT "mock_exam_part_exam_fk" FOREIGN KEY ("mock_exam_id","course_id") REFERENCES "public"."mock_exam"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_exam_part" ADD CONSTRAINT "mock_exam_part_item_fk" FOREIGN KEY ("item_id","course_id") REFERENCES "public"."item"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_sitting" ADD CONSTRAINT "mock_sitting_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_sitting" ADD CONSTRAINT "mock_sitting_exam_fk" FOREIGN KEY ("mock_exam_id","course_id") REFERENCES "public"."mock_exam"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_sitting" ADD CONSTRAINT "mock_sitting_study_session_fk" FOREIGN KEY ("study_session_id","user_id","course_id") REFERENCES "public"."study_session"("id","user_id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_sitting_answer" ADD CONSTRAINT "mock_sitting_answer_sitting_id_mock_sitting_id_fk" FOREIGN KEY ("sitting_id") REFERENCES "public"."mock_sitting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_sitting_answer" ADD CONSTRAINT "mock_sitting_answer_part_id_mock_exam_part_id_fk" FOREIGN KEY ("part_id") REFERENCES "public"."mock_exam_part"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mock_exam_course_idx" ON "mock_exam" USING btree ("course_id","status");--> statement-breakpoint
CREATE INDEX "mock_sitting_user_idx" ON "mock_sitting" USING btree ("user_id","course_id");