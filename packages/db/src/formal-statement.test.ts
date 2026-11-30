import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAttemptFixture } from './fixtures';
import {
	addGoldenRun,
	approveFormalStatement,
	findFormalStatement,
	formalStatementCourse,
	latestGoldenRun,
	leanCoverage,
	listFormalStatements,
	rejectFormalStatement,
	saveAuthoredStatement,
	type AuthoredStatement
} from './queries/formal-statement';
import { violatedConstraint } from './queries/errors';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const authored = (
	templateId: string,
	over: Partial<AuthoredStatement> = {}
): AuthoredStatement => ({
	templateId,
	statementMd: 'Wenn 2x+1=7, dann x=3.',
	meantTrivial: false,
	status: 'verified',
	reason: 'ok',
	leanSource: 'theorem t (x : ℤ) (h : 2 * x + 1 = 7) : x = 3',
	imports: ['Mathlib.Tactic.Linarith'],
	opens: [],
	toolchain: '4.36.0',
	mathlibRev: 'abc',
	referenceProof: 'omega',
	backTranslationMd: 'Wenn 2x+1=7, dann x=3.',
	checks: { schema_version: 1, flags: [] },
	...over
});

describe('formal statements', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(() => database.drop());

	it('keeps one statement per template and replaces it on a rerun', async () => {
		const { item } = await createAttemptFixture(db);
		expect(
			await saveAuthoredStatement(
				db,
				authored(item.templateId, {
					status: 'unavailable',
					reason: 'no_proof_within_limit',
					leanSource: null
				})
			)
		).toBe(true);
		expect(await saveAuthoredStatement(db, authored(item.templateId))).toBe(true);
		const row = await findFormalStatement(db, item.templateId);
		expect(row).toMatchObject({ status: 'verified', toolchain: '4.36.0', mathlibRev: 'abc' });
		expect(
			await db
				.select()
				.from(schema.formalStatement)
				.where(eq(schema.formalStatement.templateId, item.templateId))
		).toHaveLength(1);
	});

	it('is approved by a person only from verified, and an approved statement survives a rerun', async () => {
		const { item, learner, course } = await createAttemptFixture(db);
		await saveAuthoredStatement(db, authored(item.templateId));
		const row = await findFormalStatement(db, item.templateId);
		await approveFormalStatement(db, row!.id, learner.id);
		expect(await findFormalStatement(db, item.templateId)).toMatchObject({
			status: 'approved',
			approvedBy: learner.id
		});
		expect(await formalStatementCourse(db, row!.id)).toBe(course.id);
		expect(
			await saveAuthoredStatement(
				db,
				authored(item.templateId, { leanSource: 'theorem other : True' })
			)
		).toBe(false);
		expect((await findFormalStatement(db, item.templateId))?.leanSource).toContain('2 * x + 1');
		await expect(approveFormalStatement(db, row!.id, learner.id)).rejects.toMatchObject({
			code: 'statement_not_approvable'
		});
		await rejectFormalStatement(db, row!.id);
		expect(await findFormalStatement(db, item.templateId)).toMatchObject({
			status: 'unavailable',
			approvedBy: null
		});
		expect(await saveAuthoredStatement(db, authored(item.templateId))).toBe(true);
	});

	it('cannot approve an unavailable statement, and the table refuses an incomplete approved row', async () => {
		const { item, learner } = await createAttemptFixture(db);
		await saveAuthoredStatement(
			db,
			authored(item.templateId, { status: 'unavailable', leanSource: null })
		);
		const row = await findFormalStatement(db, item.templateId);
		await expect(approveFormalStatement(db, row!.id, learner.id)).rejects.toMatchObject({
			code: 'statement_not_approvable'
		});
		const error = await db
			.update(schema.formalStatement)
			.set({ status: 'approved' })
			.where(eq(schema.formalStatement.id, row!.id))
			.then(
				() => null,
				(e: unknown) => e
			);
		expect(violatedConstraint(error)).toBe('formal_statement_approved_complete');
	});

	it('lists the statements of one course only, those awaiting review first', async () => {
		const first = await createAttemptFixture(db);
		const other = await createAttemptFixture(db);
		await saveAuthoredStatement(
			db,
			authored(first.item.templateId, {
				status: 'unavailable',
				leanSource: null,
				statementMd: 'unavailable one'
			})
		);
		await saveAuthoredStatement(db, authored(other.item.templateId));
		const rows = await listFormalStatements(db, first.course.id);
		expect(rows.map((r) => r.statement.statementMd)).toEqual(['unavailable one']);
	});

	it('reports the share of proof templates with an approved statement and of attempts Lean decided', async () => {
		const { item, attempt, course, learner } = await createAttemptFixture(db);
		expect(await leanCoverage(db, course.id)).toEqual({
			proofTemplates: 0,
			templatesWithApproved: 0,
			proofAttempts: 0,
			attemptsLeanDecided: 0
		});
		await saveAuthoredStatement(db, authored(item.templateId));
		expect(await leanCoverage(db, course.id)).toMatchObject({
			proofTemplates: 1,
			templatesWithApproved: 0,
			proofAttempts: 1,
			attemptsLeanDecided: 0
		});
		const row = await findFormalStatement(db, item.templateId);
		await approveFormalStatement(db, row!.id, learner.id);
		await db
			.insert(schema.verdict)
			.values({ attemptId: attempt.id, source: 'lean', outcome: 'partial', engineVersion: 'x' });
		expect(await leanCoverage(db, course.id)).toMatchObject({
			templatesWithApproved: 1,
			attemptsLeanDecided: 0
		});
		await db
			.insert(schema.verdict)
			.values({ attemptId: attempt.id, source: 'lean', outcome: 'incorrect', engineVersion: 'x' });
		expect(await leanCoverage(db, course.id)).toEqual({
			proofTemplates: 1,
			templatesWithApproved: 1,
			proofAttempts: 1,
			attemptsLeanDecided: 1
		});
	});

	it('finds the newest golden run of a fingerprint', async () => {
		expect(await latestGoldenRun(db, 'none')).toBeUndefined();
		const base = {
			fingerprint: { schema_version: 1 },
			report: { schema_version: 1 },
			kernel: 'fake' as const,
			passes: false,
			reasons: ['kernel_is_not_lean']
		};
		await addGoldenRun(db, { ...base, fingerprintKey: 'k1' });
		const second = await addGoldenRun(db, {
			...base,
			fingerprintKey: 'k1',
			passes: true,
			reasons: []
		});
		expect((await latestGoldenRun(db, 'k1'))?.id).toBe(second.id);
		expect((await latestGoldenRun(db))?.id).toBe(second.id);
	});
});
