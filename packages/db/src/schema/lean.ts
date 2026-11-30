import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	index,
	jsonb,
	pgTable,
	text,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import {
	createdAt,
	hasSchemaVersion,
	hasSchemaVersionOrNull,
	id,
	isOneOf,
	timestamptz,
	updatedAt,
	type Versioned
} from './columns';
import { itemTemplate } from './item';
import { user } from './user';

export const formalStatementStatuses = ['draft', 'verified', 'approved', 'unavailable'] as const;
export type FormalStatementStatus = (typeof formalStatementStatuses)[number];

/**
 * The Lean statement of one proof template (docs/07, A1 to A6). `verified` means authoring
 * steps A1 to A5 passed and a person has not looked yet; only `approved` is used to check
 * attempts. The toolchain and the Mathlib revision are stored with the statement, so that an
 * upgrade can recompile every one of them. `statement_md` is the original text the
 * back-translation is compared with, as it was when the statement was written.
 */
export const formalStatement = pgTable(
	'formal_statement',
	{
		id: id(),
		templateId: uuid('template_id')
			.notNull()
			.references(() => itemTemplate.id, { onDelete: 'cascade' }),
		status: text('status').$type<FormalStatementStatus>().notNull().default('draft'),
		/** Why the statement is unavailable, or that it was flagged: a stable word from the protocol. */
		reason: text('reason'),
		statementMd: text('statement_md').notNull(),
		leanSource: text('lean_source'),
		imports: jsonb('imports')
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		opens: jsonb('opens')
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		toolchain: text('toolchain'),
		mathlibRev: text('mathlib_rev'),
		referenceProof: text('reference_proof'),
		backTranslationMd: text('back_translation_md'),
		meantTrivial: boolean('meant_trivial').notNull().default(false),
		checks: jsonb('checks').$type<Versioned>(),
		approvedBy: uuid('approved_by').references(() => user.id, { onDelete: 'set null' }),
		approvedAt: timestamptz('approved_at'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		uniqueIndex('formal_statement_template_unique').on(table.templateId),
		check('formal_statement_status', isOneOf(table.status, formalStatementStatuses)),
		check('formal_statement_checks_schema_version', hasSchemaVersionOrNull(table.checks)),
		// An approved statement is a whole one: source, versions and a person who approved it.
		check(
			'formal_statement_approved_complete',
			sql`${table.status} <> 'approved' or (${table.leanSource} is not null and ${table.toolchain} is not null and ${table.mathlibRev} is not null and ${table.approvedBy} is not null and ${table.approvedAt} is not null)`
		),
		index('formal_statement_status_idx').on(table.status)
	]
);

/**
 * One run of the golden set (docs/07, gate). Lean verdicts count only while the latest run
 * for the fingerprint in use passes; `fingerprint_key` is the hash of what the run was made
 * with (models, prompt versions, tactic set, toolchain, Mathlib revision).
 */
export const leanGoldenRun = pgTable(
	'lean_golden_run',
	{
		id: id(),
		fingerprintKey: text('fingerprint_key').notNull(),
		fingerprint: jsonb('fingerprint').$type<Versioned>().notNull(),
		report: jsonb('report').$type<Versioned>().notNull(),
		kernel: text('kernel').notNull(),
		passes: boolean('passes').notNull(),
		reasons: jsonb('reasons')
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
		createdAt: createdAt()
	},
	(table) => [
		check('lean_golden_run_fingerprint_schema_version', hasSchemaVersion(table.fingerprint)),
		check('lean_golden_run_report_schema_version', hasSchemaVersion(table.report)),
		check('lean_golden_run_kernel', isOneOf(table.kernel, ['lean', 'fake', 'unknown'])),
		index('lean_golden_run_fingerprint_idx').on(table.fingerprintKey, table.createdAt)
	]
);
