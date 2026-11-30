CREATE TABLE "course_member" (
	"course_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_member_course_id_user_id_pk" PRIMARY KEY("course_id","user_id"),
	CONSTRAINT "course_member_role" CHECK ("course_member"."role" in ('owner', 'editor', 'learner'))
);
--> statement-breakpoint
CREATE TABLE "enrollment" (
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"exam_date" date,
	"target_retention" double precision DEFAULT 0.9 NOT NULL,
	"daily_minutes" integer DEFAULT 20 NOT NULL,
	"reminders" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollment_user_id_course_id_pk" PRIMARY KEY("user_id","course_id"),
	CONSTRAINT "enrollment_target_retention" CHECK ("enrollment"."target_retention" >= 0.8 and "enrollment"."target_retention" <= 0.95),
	CONSTRAINT "enrollment_daily_minutes" CHECK ("enrollment"."daily_minutes" between 5 and 480)
);
--> statement-breakpoint
CREATE TABLE "source_document" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"exam_role" text,
	"filename" text NOT NULL,
	"mime" text NOT NULL,
	"bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text NOT NULL,
	"page_count" integer,
	"parse_status" text DEFAULT 'uploaded' NOT NULL,
	"parser" text,
	"parser_version" text,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_document_course_sha_unique" UNIQUE("course_id","sha256"),
	CONSTRAINT "source_document_kind" CHECK ("source_document"."kind" in ('lecture', 'sheet', 'solution', 'exam', 'code', 'other')),
	CONSTRAINT "source_document_exam_role" CHECK (("source_document"."kind" = 'exam') = ("source_document"."exam_role" is not null)),
	CONSTRAINT "source_document_exam_role_value" CHECK ("source_document"."exam_role" is null or "source_document"."exam_role" in ('mock', 'calibration', 'practice')),
	CONSTRAINT "source_document_parse_status" CHECK ("source_document"."parse_status" in ('uploaded', 'queued', 'parsing', 'parsed', 'failed')),
	CONSTRAINT "source_document_filename" CHECK (length(btrim("source_document"."filename")) > 0),
	CONSTRAINT "source_document_sha256" CHECK ("source_document"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "source_document_bytes" CHECK ("source_document"."bytes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "course_member" ADD CONSTRAINT "course_member_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_member" ADD CONSTRAINT "course_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment" ADD CONSTRAINT "enrollment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment" ADD CONSTRAINT "enrollment_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_document" ADD CONSTRAINT "source_document_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_document" ADD CONSTRAINT "source_document_uploaded_by_user_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "course_member_user_idx" ON "course_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "enrollment_course_idx" ON "enrollment" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "source_document_course_idx" ON "source_document" USING btree ("course_id","created_at");--> statement-breakpoint
INSERT INTO "course_member" ("course_id", "user_id", "role") SELECT "id", "owner_id", 'owner' FROM "course" ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "enrollment" ("user_id", "course_id") SELECT "owner_id", "id" FROM "course" ON CONFLICT DO NOTHING;
