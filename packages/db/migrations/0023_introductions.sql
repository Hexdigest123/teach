CREATE TABLE "item_exposure" (
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_exposure_user_id_item_id_pk" PRIMARY KEY("user_id","item_id"),
	CONSTRAINT "item_exposure_kind" CHECK ("item_exposure"."kind" in ('worked_example'))
);
--> statement-breakpoint
ALTER TABLE "item" ADD COLUMN "worked_steps" jsonb;--> statement-breakpoint
ALTER TABLE "item_template" ADD COLUMN "worked_steps" jsonb;--> statement-breakpoint
ALTER TABLE "item_template" ADD COLUMN "task_kind" text;--> statement-breakpoint
ALTER TABLE "item_exposure" ADD CONSTRAINT "item_exposure_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_exposure" ADD CONSTRAINT "item_exposure_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_exposure" ADD CONSTRAINT "item_exposure_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_exposure_user_course_idx" ON "item_exposure" USING btree ("user_id","course_id");--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_worked_steps_schema_version" CHECK ("item"."worked_steps" is null or coalesce(jsonb_typeof("item"."worked_steps" -> 'schema_version') = 'number', false));--> statement-breakpoint
ALTER TABLE "item_template" ADD CONSTRAINT "item_template_worked_steps" CHECK ("item_template"."worked_steps" is null or coalesce(jsonb_typeof("item_template"."worked_steps" -> 'schema_version') = 'number', false));--> statement-breakpoint
ALTER TABLE "item_template" ADD CONSTRAINT "item_template_task_kind" CHECK ("item_template"."task_kind" is null or "item_template"."task_kind" in ('conceptual', 'procedural'));