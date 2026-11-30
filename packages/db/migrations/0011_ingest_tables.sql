CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "document_draft" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"course_id" uuid NOT NULL,
	"chunk_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "misconception" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"skill_id" uuid NOT NULL,
	"label" text NOT NULL,
	"description_md" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "misconception_label" CHECK (length(btrim("misconception"."label")) > 0),
	CONSTRAINT "misconception_status" CHECK ("misconception"."status" in ('draft', 'approved', 'retired'))
);
--> statement-breakpoint
CREATE TABLE "skill_edge" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"course_id" uuid NOT NULL,
	"from_skill_id" uuid NOT NULL,
	"to_skill_id" uuid NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_edge_unique" UNIQUE("from_skill_id","to_skill_id","type"),
	CONSTRAINT "skill_edge_type" CHECK ("skill_edge"."type" in ('requires', 'confusable')),
	CONSTRAINT "skill_edge_status" CHECK ("skill_edge"."status" in ('draft', 'approved')),
	CONSTRAINT "skill_edge_not_self" CHECK ("skill_edge"."from_skill_id" <> "skill_edge"."to_skill_id"),
	CONSTRAINT "skill_edge_confusable_order" CHECK ("skill_edge"."type" <> 'confusable' or "skill_edge"."from_skill_id" < "skill_edge"."to_skill_id")
);
--> statement-breakpoint
CREATE TABLE "source_chunk" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"document_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"page_from" integer NOT NULL,
	"page_to" integer NOT NULL,
	"kind" text NOT NULL,
	"content_md" text NOT NULL,
	"content_hash" text NOT NULL,
	"embedding" vector(1024),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_chunk_document_ordinal_unique" UNIQUE("document_id","ordinal"),
	CONSTRAINT "source_chunk_pages" CHECK ("source_chunk"."page_from" >= 1 and "source_chunk"."page_to" >= "source_chunk"."page_from"),
	CONSTRAINT "source_chunk_kind" CHECK ("source_chunk"."kind" in ('text', 'definition', 'theorem', 'example', 'task', 'solution'))
);
--> statement-breakpoint
CREATE TABLE "source_page" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"document_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"markdown" text NOT NULL,
	"original_markdown" text,
	"text_layer" text,
	"confidence" double precision NOT NULL,
	"method" text NOT NULL,
	"needs_review" boolean DEFAULT false NOT NULL,
	"corrected" boolean DEFAULT false NOT NULL,
	"image_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_page_document_number_unique" UNIQUE("document_id","number"),
	CONSTRAINT "source_page_number" CHECK ("source_page"."number" >= 1),
	CONSTRAINT "source_page_confidence" CHECK ("source_page"."confidence" >= 0 and "source_page"."confidence" <= 1),
	CONSTRAINT "source_page_method" CHECK ("source_page"."method" in ('direct', 'text-layer', 'vision'))
);
--> statement-breakpoint
CREATE TABLE "source_task" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"document_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"parent_id" uuid,
	"ordinal" integer NOT NULL,
	"role" text DEFAULT 'task' NOT NULL,
	"label" text NOT NULL,
	"prompt_md" text NOT NULL,
	"solution_md" text,
	"points" double precision,
	"page_from" integer NOT NULL,
	"page_to" integer NOT NULL,
	"paired" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_task_document_ordinal_unique" UNIQUE("document_id","ordinal"),
	CONSTRAINT "source_task_pages" CHECK ("source_task"."page_from" >= 1 and "source_task"."page_to" >= "source_task"."page_from"),
	CONSTRAINT "source_task_points" CHECK ("source_task"."points" is null or "source_task"."points" >= 0),
	CONSTRAINT "source_task_paired" CHECK (("source_task"."paired" is null) = ("source_task"."solution_md" is null) and ("source_task"."paired" is null or "source_task"."paired" in ('label', 'similarity'))),
	CONSTRAINT "source_task_label" CHECK (length(btrim("source_task"."label")) > 0),
	CONSTRAINT "source_task_role" CHECK ("source_task"."role" in ('task', 'solution')),
	CONSTRAINT "source_task_solution_rows" CHECK ("source_task"."role" = 'task' or "source_task"."paired" is null)
);
--> statement-breakpoint
CREATE TABLE "source_task_skill" (
	"source_task_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"role" text NOT NULL,
	"share" double precision NOT NULL,
	CONSTRAINT "source_task_skill_source_task_id_skill_id_pk" PRIMARY KEY("source_task_id","skill_id"),
	CONSTRAINT "source_task_skill_role" CHECK ("source_task_skill"."role" in ('primary', 'secondary')),
	CONSTRAINT "source_task_skill_share" CHECK ("source_task_skill"."share" > 0 and "source_task_skill"."share" <= 1)
);
--> statement-breakpoint
ALTER TABLE "document_draft" ADD CONSTRAINT "document_draft_document_id_source_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."source_document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_draft" ADD CONSTRAINT "document_draft_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception" ADD CONSTRAINT "misconception_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_edge" ADD CONSTRAINT "skill_edge_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_edge" ADD CONSTRAINT "skill_edge_from_skill_id_skill_id_fk" FOREIGN KEY ("from_skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_edge" ADD CONSTRAINT "skill_edge_to_skill_id_skill_id_fk" FOREIGN KEY ("to_skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_chunk" ADD CONSTRAINT "source_chunk_document_id_source_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."source_document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_chunk" ADD CONSTRAINT "source_chunk_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page" ADD CONSTRAINT "source_page_document_id_source_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."source_document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page" ADD CONSTRAINT "source_page_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_task" ADD CONSTRAINT "source_task_document_id_source_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."source_document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_task" ADD CONSTRAINT "source_task_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_task" ADD CONSTRAINT "source_task_parent_id_source_task_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."source_task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_task_skill" ADD CONSTRAINT "source_task_skill_source_task_id_source_task_id_fk" FOREIGN KEY ("source_task_id") REFERENCES "public"."source_task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_task_skill" ADD CONSTRAINT "source_task_skill_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_draft_course_idx" ON "document_draft" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "misconception_skill_idx" ON "misconception" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "skill_edge_course_idx" ON "skill_edge" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "skill_edge_to_idx" ON "skill_edge" USING btree ("to_skill_id");--> statement-breakpoint
CREATE INDEX "source_chunk_course_idx" ON "source_chunk" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "source_chunk_embedding_idx" ON "source_chunk" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "source_page_course_idx" ON "source_page" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "source_task_course_idx" ON "source_task" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "source_task_parent_idx" ON "source_task" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "source_task_skill_one_primary" ON "source_task_skill" USING btree ("source_task_id") WHERE "source_task_skill"."role" = 'primary';--> statement-breakpoint
CREATE INDEX "source_task_skill_skill_idx" ON "source_task_skill" USING btree ("skill_id");
--> statement-breakpoint
CREATE FUNCTION misconception_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.status <> 'retired' AND (
		SELECT count(*) FROM misconception
		WHERE skill_id = NEW.skill_id AND status <> 'retired' AND id <> NEW.id
	) >= 5 THEN
		RAISE EXCEPTION 'a skill has at most five active misconceptions' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER misconception_limit BEFORE INSERT OR UPDATE OF status, skill_id ON misconception
	FOR EACH ROW EXECUTE FUNCTION misconception_limit();
