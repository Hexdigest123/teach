ALTER TABLE "item_template" ADD COLUMN IF NOT EXISTS "solution_template_md" text;--> statement-breakpoint
ALTER TABLE "item_template" ADD COLUMN IF NOT EXISTS "origin_extract" jsonb;--> statement-breakpoint
ALTER TABLE "item_template" DROP CONSTRAINT IF EXISTS "item_template_origin_extract";--> statement-breakpoint
ALTER TABLE "item_template" ADD CONSTRAINT "item_template_origin_extract" CHECK ("item_template"."origin_extract" is null or coalesce(jsonb_typeof("item_template"."origin_extract" -> 'schema_version') = 'number', false));