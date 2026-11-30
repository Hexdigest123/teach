import {
	approveFormalStatement,
	createAttempt,
	findFormalStatement,
	listVerdicts,
	saveAuthoredStatement,
	type Db
} from '@teach/db';
import { createAttemptFixture } from '@teach/db/fixtures';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { LeanUnavailableError } from '@teach/lean';
import { fakeLean, scriptedAuthoring, scriptedModels } from '@teach/lean/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobContext } from '../handler';
import {
	createLeanAttemptHandler,
	createLeanStatementHandler,
	proofTextOf,
	referenceProofOf,
	type LeanDeps
} from './lean';

const proof = 'Aus h folgt 2x=6. Also x=3.';
const quotes = ['Aus h folgt 2x=6.', 'Also x=3.'];

describe('the Lean handlers', () => {
	let database: TestDatabase;
	let db: Db;
	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(() => database.drop());

	const context = <Input>(input: Input): JobContext<Input> => ({
		run: { id: '00000000-0000-7000-8000-000000000000' } as never,
		input,
		attempt: 1,
		db,
		progress: () => Promise.resolve(),
		commit: async (effect) => {
			await effect?.(db as never);
			return true;
		}
	});

	const depsWith = (
		lean = fakeLean(),
		models = scriptedModels({ quotes, translate: () => ({}) })
	): LeanDeps => ({
		lean: () => lean,
		models: () => ({ ...models, ...scriptedAuthoring() })
	});

	async function proofAttempt(approved: boolean) {
		const fixture = await createAttemptFixture(db);
		await saveAuthoredStatement(db, {
			templateId: fixture.item.templateId,
			statementMd: 'Wenn 2x+1=7, dann x=3.',
			meantTrivial: false,
			status: 'verified',
			reason: 'ok',
			leanSource: 'theorem t2 (x : ℤ) (h : 2 * x + 1 = 7) : x = 3',
			imports: ['Mathlib.Tactic.Linarith'],
			opens: [],
			toolchain: '4.36.0',
			mathlibRev: 'abc',
			referenceProof: 'omega',
			backTranslationMd: 'Wenn 2x+1=7, dann x=3.',
			checks: { schema_version: 1 }
		});
		if (approved) {
			const row = await findFormalStatement(db, fixture.item.templateId);
			await approveFormalStatement(db, row!.id, fixture.learner.id);
		}
		const attempt = await createAttempt(db, {
			userId: fixture.learner.id,
			courseId: fixture.course.id,
			itemId: fixture.item.id,
			mode: 'practice',
			modality: 'text',
			answer: { schema_version: 1, text: proof }
		});
		return { ...fixture, proofAttempt: attempt };
	}

	it('writes a lean verdict with the steps of the protocol and the version of what produced it', async () => {
		const { proofAttempt: attempt } = await proofAttempt(true);
		await createLeanAttemptHandler(depsWith())(context({ attemptId: attempt.id, locale: 'de' }));
		const verdicts = (await listVerdicts(db, attempt.id)).filter((v) => v.source === 'lean');
		expect(verdicts).toHaveLength(1);
		expect(verdicts[0]).toMatchObject({
			outcome: 'correct',
			engineVersion: expect.stringContaining('lean 4.36.0') as string
		});
		expect((verdicts[0]?.detail as Record<string, unknown>).steps).toHaveLength(2);
	});

	it('records the first false step of an incorrect proof', async () => {
		const { proofAttempt: attempt } = await proofAttempt(true);
		const lean = fakeLean({
			claim: (c) => (c === 'claim 2' ? 'failed' : 'closed'),
			refuted: (c) => c === 'claim 2'
		});
		await createLeanAttemptHandler(depsWith(lean))(
			context({ attemptId: attempt.id, locale: 'de' })
		);
		const [verdict] = (await listVerdicts(db, attempt.id)).filter((v) => v.source === 'lean');
		expect(verdict).toMatchObject({ outcome: 'incorrect', firstErrorStep: 2 });
	});

	it('writes no lean verdict when the statement is not approved: the other tiers decide', async () => {
		const { proofAttempt: attempt } = await proofAttempt(false);
		const lean = fakeLean();
		await createLeanAttemptHandler(depsWith(lean))(
			context({ attemptId: attempt.id, locale: 'de' })
		);
		expect(lean.calls).toEqual([]);
		expect((await listVerdicts(db, attempt.id)).filter((v) => v.source === 'lean')).toHaveLength(0);
	});

	it('writes inconclusive for an answer without text, and leaves the job to run again when Lean is down', async () => {
		const { proofAttempt: attempt } = await proofAttempt(true);
		const down = fakeLean();
		down.claims = () => Promise.reject(new LeanUnavailableError('network', 'down'));
		await expect(
			createLeanAttemptHandler(depsWith(down))(context({ attemptId: attempt.id, locale: 'de' }))
		).rejects.toBeInstanceOf(LeanUnavailableError);
		expect(await listVerdicts(db, attempt.id)).toHaveLength(0);

		const other = await proofAttempt(true);
		const empty = await createAttempt(db, {
			userId: other.learner.id,
			courseId: other.course.id,
			itemId: other.item.id,
			mode: 'practice',
			modality: 'text',
			answer: { schema_version: 1, choice: ['no'] }
		});
		await createLeanAttemptHandler(depsWith())(context({ attemptId: empty.id, locale: 'de' }));
		const [verdict] = (await listVerdicts(db, empty.id)).filter((v) => v.source === 'lean');
		expect(verdict).toMatchObject({ outcome: 'inconclusive' });
		expect(verdict?.detail).toMatchObject({ reason: 'no_text' });
	});

	it('authors a statement, stores toolchain and Mathlib revision, and leaves an approved one alone', async () => {
		const fixture = await createAttemptFixture(db);
		const handler = createLeanStatementHandler(depsWith());
		await handler(
			context({ templateId: fixture.item.templateId, locale: 'de', meantTrivial: false })
		);
		const row = await findFormalStatement(db, fixture.item.templateId);
		expect(row).toMatchObject({
			status: 'verified',
			toolchain: '4.36.0',
			mathlibRev: 'abcdef0123456789',
			referenceProof: 'omega'
		});
		expect(row?.statementMd).toBe('Is the matrix diagonalisable?');
		await approveFormalStatement(db, row!.id, fixture.learner.id);
		const lean = fakeLean();
		await createLeanStatementHandler(depsWith(lean))(
			context({ templateId: fixture.item.templateId, locale: 'de', meantTrivial: false })
		);
		expect(lean.calls).toEqual([]);
		expect((await findFormalStatement(db, fixture.item.templateId))?.status).toBe('approved');
	});

	it('stores an unavailable statement with the reason', async () => {
		const fixture = await createAttemptFixture(db);
		const lean = fakeLean();
		lean.prove = () => Promise.resolve({ ...fakeProveFailure() });
		await createLeanStatementHandler(depsWith(lean))(
			context({ templateId: fixture.item.templateId, locale: 'de', meantTrivial: false })
		);
		expect(await findFormalStatement(db, fixture.item.templateId)).toMatchObject({
			status: 'unavailable',
			reason: 'no_proof_within_limit'
		});
	});
});

function fakeProveFailure() {
	return {
		status: 'done' as const,
		finished: true,
		elapsed_ms: 1,
		engine: { lean: '4.36.0', mathlib: 'abc', kernel: 'lean' as const, isolation: 'test' },
		global: [],
		accepted: false,
		reason: 'error',
		axioms: []
	};
}

describe('what the handlers read of other tables', () => {
	it('takes the text of a proof answer and the reference proof of a rubric', () => {
		expect(proofTextOf({ schema_version: 1, text: ' x ' })).toBe(' x ');
		expect(proofTextOf({ schema_version: 1, text: '  ' })).toBeNull();
		expect(proofTextOf({ schema_version: 1, choice: ['a'] })).toBeNull();
		expect(proofTextOf(null)).toBeNull();
		expect(referenceProofOf({ schema_version: 1, reference_proof_md: 'Beweis' })).toBe('Beweis');
		expect(referenceProofOf(null)).toBeNull();
	});
});
