CREATE TABLE "attempt_asset" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"study_session_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"capture_id" uuid NOT NULL,
	"page" smallint DEFAULT 0 NOT NULL,
	"attempt_id" uuid,
	"storage_key" text,
	"sha256" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"width" integer,
	"height" integer,
	"transcription_status" text DEFAULT 'pending' NOT NULL,
	"transcription" jsonb,
	"transcription_md" text,
	"transcription_model" text,
	"confirmed_at" timestamp with time zone,
	"photo_removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attempt_asset_transcription_status" CHECK ("attempt_asset"."transcription_status" in ('pending', 'done', 'failed')),
	CONSTRAINT "attempt_asset_transcription_schema_version" CHECK ("attempt_asset"."transcription" is null or coalesce(jsonb_typeof("attempt_asset"."transcription" -> 'schema_version') = 'number', false)),
	CONSTRAINT "attempt_asset_page" CHECK ("attempt_asset"."page" between 0 and 7),
	CONSTRAINT "attempt_asset_size" CHECK ("attempt_asset"."size_bytes" > 0),
	CONSTRAINT "attempt_asset_sha256" CHECK ("attempt_asset"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "attempt_asset_removal" CHECK (("attempt_asset"."storage_key" is null) = ("attempt_asset"."photo_removed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "attempt_asset" ADD CONSTRAINT "attempt_asset_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_asset" ADD CONSTRAINT "attempt_asset_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_asset" ADD CONSTRAINT "attempt_asset_attempt_id_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_asset" ADD CONSTRAINT "attempt_asset_item_course_fk" FOREIGN KEY ("item_id","course_id") REFERENCES "public"."item"("id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_asset" ADD CONSTRAINT "attempt_asset_study_session_fk" FOREIGN KEY ("study_session_id","user_id","course_id") REFERENCES "public"."study_session"("id","user_id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attempt_asset_capture_page_idx" ON "attempt_asset" USING btree ("capture_id","page");--> statement-breakpoint
CREATE INDEX "attempt_asset_attempt_idx" ON "attempt_asset" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "attempt_asset_user_idx" ON "attempt_asset" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "attempt_asset_kept_idx" ON "attempt_asset" USING btree ("confirmed_at","created_at") WHERE "attempt_asset"."storage_key" is not null;