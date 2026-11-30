import {
	approveFormalStatement,
	findFormalStatement,
	saveAuthoredStatement,
	type AuthoredStatement
} from '@teach/db';
import { createAttemptFixture } from '@teach/db/fixtures';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { engine, fakeLean, proveResult } from '@teach/lean/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recompileStatements } from './lean-upgrade';

const base = (templateId: string, proof: string | null): AuthoredStatement => ({
	templateId,
	statementMd: 'x',
	meantTrivial: false,
	status: 'verified',
	reason: 'ok',
	leanSource: 'theorem t (x : ℤ) : x = x',
	imports: ['Mathlib.Tactic.Linarith'],
	opens: [],
	toolchain: '4.35.0',
	mathlibRev: 'old',
	referenceProof: proof,
	backTranslationMd: 'x',
	checks: { schema_version: 1 }
});

describe('the recompilation of the upgrade procedure', () => {
	let database: TestDatabase;
	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('stores the new versions of what compiles and withdraws what does not', async () => {
		const db = database.db;
		const good = await createAttemptFixture(db);
		const bad = await createAttemptFixture(db);
		const nothing = await createAttemptFixture(db);
		await saveAuthoredStatement(db, base(good.item.templateId, 'rfl'));
		await saveAuthoredStatement(db, base(bad.item.templateId, 'simp'));
		await saveAuthoredStatement(db, base(nothing.item.templateId, null));
		for (const fixture of [good, bad]) {
			const row = await findFormalStatement(db, fixture.item.templateId);
			await approveFormalStatement(db, row!.id, fixture.learner.id);
		}
		const lean = fakeLean();
		lean.prove = (_statement, proof) => Promise.resolve(proveResult(proof === 'rfl'));
		const report = await recompileStatements(db, lean);
		expect(report).toMatchObject({
			checked: 2,
			compiled: 1,
			toolchain: '4.36.0',
			mathlibRev: 'abcdef0123456789'
		});
		expect(report.broken).toEqual([
			expect.objectContaining({ templateId: bad.item.templateId, was: 'approved', reason: 'error' })
		]);
		expect(await findFormalStatement(db, good.item.templateId)).toMatchObject({
			status: 'approved',
			toolchain: '4.36.0',
			mathlibRev: 'abcdef0123456789'
		});
		expect(await findFormalStatement(db, bad.item.templateId)).toMatchObject({
			status: 'unavailable',
			reason: 'no_longer_compiles',
			approvedBy: null
		});
		expect((await findFormalStatement(db, nothing.item.templateId))?.toolchain).toBe('4.35.0');
	});

	it('refuses to run against the fake kernel', async () => {
		const lean = fakeLean();
		lean.version = () => Promise.resolve({ ...engine, kernel: 'fake' });
		await expect(recompileStatements(database.db, lean)).rejects.toThrow('real kernel');
	});
});
