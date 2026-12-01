-- The provider table goes: the two hosted providers take their keys from the environment.
-- Slots and logged calls keep the kind of the provider they pointed at; a slot on an
-- OpenAI-compatible provider is dropped, so its role falls back to the built-in default.
ALTER TABLE "llm_call" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "model_slot" ADD COLUMN "provider" text;--> statement-breakpoint
UPDATE "model_slot" SET "provider" = "p"."kind" FROM "provider" "p" WHERE "p"."id" = "model_slot"."provider_id" AND "p"."kind" in ('mistral', 'anthropic');--> statement-breakpoint
DELETE FROM "model_slot" WHERE "provider" IS NULL;--> statement-breakpoint
UPDATE "llm_call" SET "provider" = "p"."kind" FROM "provider" "p" WHERE "p"."id" = "llm_call"."provider_id" AND "p"."kind" in ('mistral', 'anthropic');--> statement-breakpoint
ALTER TABLE "llm_call" DROP CONSTRAINT "llm_call_provider_id_provider_id_fk";--> statement-breakpoint
ALTER TABLE "model_slot" DROP CONSTRAINT "model_slot_provider_id_provider_id_fk";--> statement-breakpoint
ALTER TABLE "llm_call" DROP COLUMN "provider_id";--> statement-breakpoint
ALTER TABLE "model_slot" DROP COLUMN "provider_id";--> statement-breakpoint
DROP TABLE "provider" CASCADE;--> statement-breakpoint
ALTER TABLE "model_slot" ALTER COLUMN "provider" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "llm_call" ADD CONSTRAINT "llm_call_provider" CHECK ("llm_call"."provider" in ('mistral', 'anthropic'));--> statement-breakpoint
ALTER TABLE "model_slot" ADD CONSTRAINT "model_slot_provider" CHECK ("model_slot"."provider" in ('mistral', 'anthropic'));
