import { sql } from 'drizzle-orm';
import { check, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, hasSchemaVersion, id, isOneOf, type Versioned } from './columns';
import { attempt } from './learning';

/** Who made an assessment of a free-text proof: the two model slots, which never see each other's reply. */
export const proofAssessors = ['grader', 'validator'] as const;
export type ProofAssessor = (typeof proofAssessors)[number];

/**
 * One independent assessment of a free-text proof against its rubric (docs/07, tier 3). The
 * result holds, per criterion, the claim, the quote and whether code found the quote in the
 * learner's text. At most one per attempt and assessor; the `ai` verdict is made from the two.
 */
export const proofAssessment = pgTable(
	'proof_assessment',
	{
		id: id(),
		attemptId: uuid('attempt_id')
			.notNull()
			.references(() => attempt.id, { onDelete: 'cascade' }),
		assessor: text('assessor').$type<ProofAssessor>().notNull(),
		model: text('model'),
		promptVersion: text('prompt_version').notNull(),
		result: jsonb('result').$type<Versioned>().notNull(),
		createdAt: createdAt()
	},
	(table) => [
		unique('proof_assessment_attempt_assessor_unique').on(table.attemptId, table.assessor),
		check('proof_assessment_assessor', isOneOf(table.assessor, proofAssessors)),
		check('proof_assessment_result_schema_version', hasSchemaVersion(table.result)),
		check('proof_assessment_prompt_version', sql`length(btrim(${table.promptVersion})) > 0`)
	]
);
