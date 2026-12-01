CREATE TABLE "path_pass" (
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"node_key" text NOT NULL,
	"kind" text NOT NULL,
	"session_id" uuid,
	"passed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "path_pass_user_id_course_id_node_key_pk" PRIMARY KEY("user_id","course_id","node_key"),
	CONSTRAINT "path_pass_kind" CHECK ("path_pass"."kind" in ('lesson', 'test_out', 'chest'))
);
--> statement-breakpoint
CREATE TABLE "unit" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_course_position_unique" UNIQUE("course_id","position"),
	CONSTRAINT "unit_position" CHECK ("unit"."position" >= 1),
	CONSTRAINT "unit_title" CHECK (length(btrim("unit"."title")) > 0),
	CONSTRAINT "unit_source" CHECK ("unit"."source" in ('model', 'derived'))
);
--> statement-breakpoint
CREATE TABLE "unit_skill" (
	"unit_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "unit_skill_unit_id_skill_id_pk" PRIMARY KEY("unit_id","skill_id"),
	CONSTRAINT "unit_skill_position" CHECK ("unit_skill"."position" >= 1)
);
--> statement-breakpoint
ALTER TABLE "path_pass" ADD CONSTRAINT "path_pass_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "path_pass" ADD CONSTRAINT "path_pass_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "path_pass" ADD CONSTRAINT "path_pass_session_id_study_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."study_session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_skill" ADD CONSTRAINT "unit_skill_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_skill" ADD CONSTRAINT "unit_skill_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "path_pass_session_idx" ON "path_pass" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "unit_skill_skill_idx" ON "unit_skill" USING btree ("skill_id");