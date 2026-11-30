import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	attempt,
	formalStatement,
	item,
	itemTemplate,
	leanGoldenRun,
	verdict,
	type FormalStatementStatus,
	type Versioned
} from '../schema';
import { LearningError } from './learning-error';

export type FormalStatement = typeof formalStatement.$inferSelect;
export type LeanGoldenRun = typeof leanGoldenRun.$inferSelect;

/** The row a template has, if any. */
export async function findFormalStatement(
	db: Executor,
	templateId: string
): Promise<FormalStatement | undefined> {
	const [row] = await db
		.select()
		.from(formalStatement)
		.where(eq(formalStatement.templateId, templateId));
	return row;
}

export async function findFormalStatementById(
	db: Executor,
	id: string
): Promise<FormalStatement | undefined> {
	const [row] = await db.select().from(formalStatement).where(eq(formalStatement.id, id));
	return row;
}

/** The course a statement belongs to, through its template. */
export async function formalStatementCourse(db: Executor, id: string): Promise<string | undefined> {
	const [row] = await db
		.select({ courseId: itemTemplate.courseId })
		.from(formalStatement)
		.innerJoin(itemTemplate, eq(itemTemplate.id, formalStatement.templateId))
		.where(eq(formalStatement.id, id));
	return row?.courseId;
}

export interface FormalStatementListRow {
	statement: FormalStatement;
	templateId: string;
	promptTemplateMd: string;
	templateStatus: string;
}

/** Every statement of a course, those that wait for a person first. */
export async function listFormalStatements(
	db: Executor,
	courseId: string
): Promise<FormalStatementListRow[]> {
	const rows = await db
		.select({
			statement: formalStatement,
			templateId: itemTemplate.id,
			promptTemplateMd: itemTemplate.promptTemplateMd,
			templateStatus: itemTemplate.status
		})
		.from(formalStatement)
		.innerJoin(itemTemplate, eq(itemTemplate.id, formalStatement.templateId))
		.where(eq(itemTemplate.courseId, courseId))
		.orderBy(
			sql`case ${formalStatement.status} when 'verified' then 0 when 'draft' then 1 when 'approved' then 2 else 3 end`,
			asc(formalStatement.createdAt)
		);
	return rows;
}

export interface AuthoredStatement {
	templateId: string;
	statementMd: string;
	meantTrivial: boolean;
	status: Extract<FormalStatementStatus, 'verified' | 'unavailable'>;
	reason: string | null;
	leanSource: string | null;
	imports: string[];
	opens: string[];
	toolchain: string | null;
	mathlibRev: string | null;
	referenceProof: string | null;
	backTranslationMd: string | null;
	checks: Versioned;
}

/**
 * Stores what authoring produced. A statement a person approved is never replaced by a
 * rerun: it has to be rejected first. Returns false then.
 */
export async function saveAuthoredStatement(
	db: Executor,
	input: AuthoredStatement
): Promise<boolean> {
	const values = { ...input, approvedBy: null, approvedAt: null };
	const [row] = await db
		.insert(formalStatement)
		.values(values)
		.onConflictDoUpdate({
			target: formalStatement.templateId,
			set: { ...values, updatedAt: new Date() },
			setWhere: sql`${formalStatement.status} <> 'approved'`
		})
		.returning({ id: formalStatement.id });
	return row !== undefined;
}

/** A6: a person compared the original and the back-translation and approves. Only a `verified` statement can be. */
export async function approveFormalStatement(
	db: Executor,
	id: string,
	userId: string
): Promise<void> {
	const [row] = await db
		.update(formalStatement)
		.set({ status: 'approved', approvedBy: userId, approvedAt: new Date() })
		.where(and(eq(formalStatement.id, id), eq(formalStatement.status, 'verified')))
		.returning({ id: formalStatement.id });
	if (!row)
		throw new LearningError(
			'statement_not_approvable',
			'only a verified statement can be approved'
		);
}

/** The person says the statement does not say what the lecturer meant. It is not used. */
export async function rejectFormalStatement(db: Executor, id: string): Promise<void> {
	const [row] = await db
		.update(formalStatement)
		.set({
			status: 'unavailable',
			reason: 'rejected_in_review',
			approvedBy: null,
			approvedAt: null
		})
		.where(
			and(eq(formalStatement.id, id), inArray(formalStatement.status, ['verified', 'approved']))
		)
		.returning({ id: formalStatement.id });
	if (!row)
		throw new LearningError(
			'statement_not_rejectable',
			'this statement is not awaiting a decision'
		);
}

export interface LeanCoverage {
	proofTemplates: number;
	templatesWithApproved: number;
	proofAttempts: number;
	attemptsLeanDecided: number;
}

/**
 * The coverage report of a course (docs/10, M8 exit): the share of proof templates with an
 * approved statement and the share of attempts on them that Lean decided (`correct` or
 * `incorrect`; `partial` and `inconclusive` fall through to the other tiers). A proof template is
 * one with a statement of any status, or one of `proofAnswerTypes`.
 */
export async function leanCoverage(
	db: Executor,
	courseId: string,
	proofAnswerTypes: readonly string[] = ['proof']
): Promise<LeanCoverage> {
	const types = sql.join(
		proofAnswerTypes.map((t) => sql`${t}`),
		sql`, `
	);
	// Written with table names: Drizzle leaves the qualifier off a column of a single-table select,
	// and inside the subquery an unqualified `id` would be the one of `formal_statement`.
	const isProof = sql`(item_template.answer_type in (${types}) or exists (select 1 from formal_statement fs where fs.template_id = item_template.id))`;
	const [templates] = await db
		.select({
			total: sql<number>`count(*)::int`,
			approved: sql<number>`count(*) filter (where exists (select 1 from formal_statement fs where fs.template_id = item_template.id and fs.status = 'approved'))::int`
		})
		.from(itemTemplate)
		.where(and(eq(itemTemplate.courseId, courseId), isProof));
	const [attempts] = await db
		.select({
			total: sql<number>`count(distinct ${attempt.id})::int`,
			decided: sql<number>`count(distinct ${attempt.id}) filter (where ${verdict.source} = 'lean' and ${verdict.outcome} in ('correct', 'incorrect'))::int`
		})
		.from(attempt)
		.innerJoin(item, eq(item.id, attempt.itemId))
		.innerJoin(itemTemplate, eq(itemTemplate.id, item.templateId))
		.leftJoin(verdict, eq(verdict.attemptId, attempt.id))
		.where(and(eq(attempt.courseId, courseId), isProof));
	return {
		proofTemplates: templates?.total ?? 0,
		templatesWithApproved: templates?.approved ?? 0,
		proofAttempts: attempts?.total ?? 0,
		attemptsLeanDecided: attempts?.decided ?? 0
	};
}

export interface NewGoldenRun {
	fingerprintKey: string;
	fingerprint: Versioned;
	report: Versioned;
	kernel: 'lean' | 'fake' | 'unknown';
	passes: boolean;
	reasons: string[];
	createdBy?: string;
}

export async function addGoldenRun(db: Executor, input: NewGoldenRun): Promise<LeanGoldenRun> {
	const [row] = await db.insert(leanGoldenRun).values(input).returning();
	if (!row) throw new Error('The golden run was not stored');
	return row;
}

/** The newest run of a fingerprint, or the newest of all when none is given. */
export async function latestGoldenRun(
	db: Executor,
	fingerprintKey?: string
): Promise<LeanGoldenRun | undefined> {
	const [row] = await db
		.select()
		.from(leanGoldenRun)
		.where(fingerprintKey ? eq(leanGoldenRun.fingerprintKey, fingerprintKey) : undefined)
		.orderBy(desc(leanGoldenRun.createdAt))
		.limit(1);
	return row;
}

export interface LeanCheckInput {
	attempt: typeof attempt.$inferSelect;
	templateId: string;
	/** The approved statement of the item's template, if there is one. Nothing else is ever checked against. */
	statement: FormalStatement | undefined;
}

/** What the check of one attempt needs. The statement is returned only when a person approved it. */
export async function findLeanCheckInput(
	db: Executor,
	attemptId: string
): Promise<LeanCheckInput | undefined> {
	const [row] = await db
		.select({ attempt, templateId: item.templateId })
		.from(attempt)
		.innerJoin(item, eq(item.id, attempt.itemId))
		.where(eq(attempt.id, attemptId));
	if (!row) return undefined;
	const [statement] = await db
		.select()
		.from(formalStatement)
		.where(
			and(eq(formalStatement.templateId, row.templateId), eq(formalStatement.status, 'approved'))
		);
	return { attempt: row.attempt, templateId: row.templateId, statement };
}

/** The template and its original text, for authoring its statement. */
export async function findTemplateForStatement(
	db: Executor,
	templateId: string
): Promise<{ courseId: string; promptTemplateMd: string; rubric: unknown } | undefined> {
	const [row] = await db
		.select({
			courseId: itemTemplate.courseId,
			promptTemplateMd: itemTemplate.promptTemplateMd,
			rubric: itemTemplate.rubric
		})
		.from(itemTemplate)
		.where(eq(itemTemplate.id, templateId));
	return row;
}

export interface RecompilableStatement {
	id: string;
	templateId: string;
	status: FormalStatementStatus;
	imports: string[];
	opens: string[];
	leanSource: string;
	referenceProof: string;
}

/**
 * Every statement that has a Lean text and a reference proof, in the states in which the text
 * is in use or may be approved. The upgrade procedure of Lean and Mathlib compiles each of them
 * again (docs/13).
 */
export async function listRecompilable(db: Executor): Promise<RecompilableStatement[]> {
	const rows = await db
		.select()
		.from(formalStatement)
		.where(inArray(formalStatement.status, ['verified', 'approved']))
		.orderBy(asc(formalStatement.createdAt));
	return rows.flatMap((row) =>
		row.leanSource && row.referenceProof
			? [
					{
						id: row.id,
						templateId: row.templateId,
						status: row.status,
						imports: row.imports,
						opens: row.opens,
						leanSource: row.leanSource,
						referenceProof: row.referenceProof
					}
				]
			: []
	);
}

/**
 * The result of compiling a statement again. A statement that compiles takes the versions it
 * was compiled with. One that does not is unavailable, and an approval it had is gone: a person
 * looks at the new statement before it is used again.
 */
export async function recordRecompile(
	db: Executor,
	id: string,
	result: { ok: true; toolchain: string; mathlibRev: string } | { ok: false }
): Promise<void> {
	if (result.ok) {
		await db
			.update(formalStatement)
			.set({ toolchain: result.toolchain, mathlibRev: result.mathlibRev })
			.where(eq(formalStatement.id, id));
		return;
	}
	await db
		.update(formalStatement)
		.set({
			status: 'unavailable',
			reason: 'no_longer_compiles',
			approvedBy: null,
			approvedAt: null
		})
		.where(eq(formalStatement.id, id));
}
