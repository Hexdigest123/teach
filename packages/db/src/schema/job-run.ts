import { sql } from 'drizzle-orm';
import {
	bigint,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	unique,
	uuid
} from 'drizzle-orm/pg-core';
import { createdAt, hasSchemaVersion, id, isOneOf, timestamptz, updatedAt } from './columns';
import type { Versioned } from './columns';
import { course } from './course';

export const jobStatuses = ['queued', 'running', 'succeeded', 'failed'] as const;
export type JobStatus = (typeof jobStatuses)[number];

/**
 * One row per unit of background work. It mirrors the queue, so that progress and history
 * survive a loss of Redis and a job can be put back into the queue from it. The key
 * (`kind`, `entity_id`, `input_hash`) is the idempotency key: the same work for the same
 * entity is one row, and a row that has succeeded is never run again.
 *
 * `user_id` is the person whose event channel hears of the job; it is empty for work of the
 * system, and has no foreign key, so that the history of a job outlives the account.
 */
export const jobRun = pgTable(
	'job_run',
	{
		id: id(),
		kind: text('kind').notNull(),
		queue: text('queue').notNull(),
		// A deleted course keeps the history of its jobs, without the link.
		courseId: uuid('course_id').references(() => course.id, { onDelete: 'set null' }),
		userId: uuid('user_id'),
		entityType: text('entity_type').notNull(),
		entityId: text('entity_id').notNull(),
		inputHash: text('input_hash').notNull(),
		input: jsonb('input').$type<Versioned>().notNull(),
		status: text('status').notNull().default('queued'),
		attemptCount: integer('attempt_count').notNull().default(0),
		error: text('error'),
		costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }).notNull().default(0),
		startedAt: timestamptz('started_at'),
		finishedAt: timestamptz('finished_at'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		unique('job_run_idempotency_key').on(table.kind, table.entityId, table.inputHash),
		index('job_run_status_idx').on(table.status, table.createdAt),
		index('job_run_course_idx').on(table.courseId, table.createdAt),
		check('job_run_status_known', isOneOf(table.status, jobStatuses)),
		check('job_run_attempts_not_negative', sql`${table.attemptCount} >= 0`),
		check('job_run_input_schema_version', hasSchemaVersion(table.input))
	]
);
