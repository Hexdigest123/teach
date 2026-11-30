CREATE TABLE "item_flag" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"attempt_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"checker_at_fault" boolean DEFAULT false NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_flag_kind" CHECK ("item_flag"."kind" in ('wrong_answer', 'ambiguous', 'off_topic', 'verdict_appeal', 'other')),
	CONSTRAINT "item_flag_status" CHECK ("item_flag"."status" in ('open', 'accepted', 'dismissed')),
	CONSTRAINT "item_flag_note_length" CHECK (length("item_flag"."note") <= 1000),
	CONSTRAINT "item_flag_appeal_attempt" CHECK (("item_flag"."kind" = 'verdict_appeal') = ("item_flag"."attempt_id" is not null)),
	CONSTRAINT "item_flag_resolved" CHECK (("item_flag"."status" = 'open') = ("item_flag"."resolved_at" is null))
);
--> statement-breakpoint
CREATE TABLE "template_bulk_review" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"state" jsonb NOT NULL,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "template_bulk_review_state" CHECK (coalesce(jsonb_typeof("template_bulk_review"."state" -> 'schema_version') = 'number', false))
);
--> statement-breakpoint
ALTER TABLE "item_flag" ADD CONSTRAINT "item_flag_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_flag" ADD CONSTRAINT "item_flag_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_flag" ADD CONSTRAINT "item_flag_attempt_id_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_flag" ADD CONSTRAINT "item_flag_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_flag" ADD CONSTRAINT "item_flag_item_course_fk" FOREIGN KEY ("item_id","course_id") REFERENCES "public"."item"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_bulk_review" ADD CONSTRAINT "template_bulk_review_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_bulk_review" ADD CONSTRAINT "template_bulk_review_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_flag_one_open_idx" ON "item_flag" USING btree ("user_id","item_id","kind") WHERE "item_flag"."status" = 'open' and "item_flag"."kind" <> 'verdict_appeal';--> statement-breakpoint
CREATE UNIQUE INDEX "item_flag_one_appeal_idx" ON "item_flag" USING btree ("attempt_id") WHERE "item_flag"."kind" = 'verdict_appeal';--> statement-breakpoint
CREATE INDEX "item_flag_course_status_idx" ON "item_flag" USING btree ("course_id","status","created_at");--> statement-breakpoint
CREATE INDEX "item_flag_item_idx" ON "item_flag" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "template_bulk_review_course_idx" ON "template_bulk_review" USING btree ("course_id","created_at");