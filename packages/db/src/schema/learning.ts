import {
	attemptModes,
	attemptOutcomes,
	MAX_HINT_RUNG,
	modalities,
	outcomeSources,
	singleAnswerModes,
	verdictOutcomes,
	verdictSources,
	type AttemptMode,
	type AttemptOutcome,
	type Modality,
	type OutcomeSource,
	type VerdictOutcome,
	type VerdictSource
} from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	doublePrecision,
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	smallint,
	text,
	unique,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import {
	createdAt,
	hasSchemaVersion,
	id,
	isOneOf,
	timestamptz,
	updatedAt,
	type Versioned
} from './columns';
import { course } from './course';
import { item } from './item';
import { policy } from './policy';
import { user } from './user';

/**
 * One sitting of a learner in one course. `plan` is the composed queue. `finished_at` is set
 * when every task of the plan was answered or skipped; a session left early has `ended_at` only.
 * Called `study_session` because `session` belongs to Better Auth.
 */
export const studySession = pgTable(
	'study_session',
	{
		id: id(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		mode: text('mode').$type<AttemptMode>().notNull(),
		plan: jsonb('plan')
			.$type<Versioned>()
			.notNull()
			.default(sql`'{"schema_version": 1, "tasks": []}'::jsonb`),
		startedAt: timestamptz('started_at').notNull().defaultNow(),
		endedAt: timestamptz('ended_at'),
		finishedAt: timestamptz('finished_at'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		// What an attempt points at, so that an attempt cannot name another learner's or course's session.
		unique('study_session_owner_unique').on(table.id, table.userId, table.courseId),
		check('study_session_mode', isOneOf(table.mode, attemptModes)),
		check('study_session_plan_schema_version', hasSchemaVersion(table.plan)),
		index('study_session_user_course_started_idx').on(table.userId, table.courseId, table.startedAt)
	]
);

/**
 * One answer of one learner to one item. Append-only apart from `outcome`, `outcome_source` and
 * `fsrs_grade`, which are written once, when the verdicts are resolved (a trigger enforces both;
 * see migration 0004). `policy_version` is the policy the attempt is judged and counted under.
 *
 * In the modes that allow one answer per item (diagnose, check, mock) a session holds at most one
 * attempt per item, which makes a double submit harmless.
 */
export const attempt = pgTable(
	'attempt',
	{
		id: id(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		itemId: uuid('item_id').notNull(),
		studySessionId: uuid('study_session_id'),
		mode: text('mode').$type<AttemptMode>().notNull(),
		answer: jsonb('answer').$type<Versioned>().notNull(),
		modality: text('modality').$type<Modality>().notNull(),
		confidence: smallint('confidence'),
		hintRung: smallint('hint_rung').notNull().default(0),
		revealed: boolean('revealed').notNull().default(false),
		/** The tutor was asked before the answer was sent: help outside the hint ladder. */
		tutored: boolean('tutored').notNull().default(false),
		/**
		 * A validation probe of the diagnosis: asked after the diagnosis settled, to measure its
		 * inferences. It is not part of the skill's log and changes no status or schedule.
		 */
		validation: boolean('validation').notNull().default(false),
		durationMs: integer('duration_ms'),
		submittedAt: timestamptz('submitted_at').notNull().defaultNow(),
		policyVersion: integer('policy_version')
			.notNull()
			.references(() => policy.version),
		outcome: text('outcome').$type<AttemptOutcome>().notNull().default('pending'),
		outcomeSource: text('outcome_source').$type<OutcomeSource>(),
		fsrsGrade: smallint('fsrs_grade'),
		createdAt: createdAt()
	},
	(table) => [
		foreignKey({
			name: 'attempt_item_course_fk',
			columns: [table.itemId, table.courseId],
			foreignColumns: [item.id, item.courseId]
		}),
		foreignKey({
			name: 'attempt_study_session_fk',
			columns: [table.studySessionId, table.userId, table.courseId],
			foreignColumns: [studySession.id, studySession.userId, studySession.courseId]
		}),
		check('attempt_mode', isOneOf(table.mode, attemptModes)),
		check('attempt_modality', isOneOf(table.modality, modalities)),
		check('attempt_answer_schema_version', hasSchemaVersion(table.answer)),
		check(
			'attempt_confidence',
			sql`${table.confidence} is null or ${table.confidence} between 1 and 4`
		),
		check(
			'attempt_hint_rung',
			sql`${table.hintRung} between 0 and ${sql.raw(String(MAX_HINT_RUNG))}`
		),
		check('attempt_duration', sql`${table.durationMs} is null or ${table.durationMs} >= 0`),
		check('attempt_outcome', isOneOf(table.outcome, attemptOutcomes)),
		check(
			'attempt_outcome_source',
			sql`${table.outcomeSource} is null or ${isOneOf(table.outcomeSource, outcomeSources)}`
		),
		check(
			'attempt_fsrs_grade',
			sql`${table.fsrsGrade} is null or ${table.fsrsGrade} between 1 and 4`
		),
		// A pending attempt has nothing resolved yet; a resolved one with a source is not inconclusive.
		check(
			'attempt_resolution',
			sql`(${table.outcome} <> 'pending' or (${table.outcomeSource} is null and ${table.fsrsGrade} is null))
				and (${table.outcomeSource} is null or ${table.outcome} not in ('pending', 'inconclusive'))`
		),
		// Has this learner seen this variant.
		index('attempt_user_item_idx').on(table.userId, table.itemId),
		// Attempts for status derivation.
		index('attempt_user_course_submitted_idx').on(table.userId, table.courseId, table.submittedAt),
		index('attempt_study_session_idx').on(table.studySessionId),
		uniqueIndex('attempt_one_answer_per_item_in_session_idx')
			.on(table.studySessionId, table.itemId)
			.where(sql`${table.studySessionId} is not null and ${isOneOf(table.mode, singleAnswerModes)}`)
	]
);

/**
 * What one source said about one attempt. Several per attempt are normal; a later verdict of the
 * same source corrects an earlier one (see `resolveOutcome` in core). `first_error_step` counts
 * from 1. `misconception_id` becomes a foreign key together with `misconception`.
 */
export const verdict = pgTable(
	'verdict',
	{
		id: id(),
		attemptId: uuid('attempt_id')
			.notNull()
			.references(() => attempt.id, { onDelete: 'cascade' }),
		source: text('source').$type<VerdictSource>().notNull(),
		outcome: text('outcome').$type<VerdictOutcome>().notNull(),
		score: doublePrecision('score'),
		firstErrorStep: integer('first_error_step'),
		misconceptionId: uuid('misconception_id'),
		detail: jsonb('detail')
			.$type<Versioned>()
			.notNull()
			.default(sql`'{"schema_version": 1}'::jsonb`),
		engineVersion: text('engine_version').notNull(),
		createdAt: createdAt()
	},
	(table) => [
		check('verdict_source', isOneOf(table.source, verdictSources)),
		check('verdict_outcome', isOneOf(table.outcome, verdictOutcomes)),
		check('verdict_score', sql`${table.score} is null or ${table.score} between 0 and 1`),
		check(
			'verdict_first_error_step',
			sql`${table.firstErrorStep} is null or ${table.firstErrorStep} >= 1`
		),
		check('verdict_detail_schema_version', hasSchemaVersion(table.detail)),
		check('verdict_engine_version', sql`length(btrim(${table.engineVersion})) > 0`),
		index('verdict_attempt_idx').on(table.attemptId)
	]
);

/**
 * The AI-written explanation that follows a verdict, kept apart from verdicts. `citations` quote
 * the uploaded material the explanation rests on.
 */
export const feedback = pgTable(
	'feedback',
	{
		id: id(),
		attemptId: uuid('attempt_id')
			.notNull()
			.references(() => attempt.id, { onDelete: 'cascade' }),
		bodyMd: text('body_md').notNull(),
		citations: jsonb('citations')
			.$type<Versioned>()
			.notNull()
			.default(sql`'{"schema_version": 1, "items": []}'::jsonb`),
		model: text('model'),
		promptVersion: text('prompt_version'),
		/** The misconception the explainer chose from the candidates of the item; empty for "no match". Becomes a foreign key with `misconception` (M4). */
		misconceptionId: uuid('misconception_id'),
		createdAt: createdAt()
	},
	(table) => [
		check('feedback_citations_schema_version', hasSchemaVersion(table.citations)),
		index('feedback_attempt_idx').on(table.attemptId)
	]
);
