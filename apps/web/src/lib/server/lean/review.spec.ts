import { isHttpError, isRedirect } from '@sveltejs/kit';
import {
	addCourseMember,
	addGoldenRun,
	createCourseWithOwner,
	createItemTemplate,
	findFormalStatement,
	listAuditEntries,
	saveAuthoredStatement
} from '@teach/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { eventFor, thrownBy, type TestEvent } from '../settings/testing.ts';
import {
	authorAgainAction,
	decideStatementAction,
	loadStatementReview,
	type ReviewDeps
} from './review.ts';

async function postEvent(
	t: TestAuth,
	person: TestPerson | null,
	path: string,
	fields: Record<string, string>
): Promise<TestEvent> {
	const base = await eventFor(t, { person, path });
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.append(name, value);
	return {
		...base,
		request: new Request(base.url, {
			method: 'POST',
			headers: new Headers(base.request.headers),
			body
		})
	};
}

async function statusOf(run: () => unknown): Promise<number | 'ok' | 'redirect'> {
	const thrown = await thrownBy(async () => {
		await run();
	});
	if (thrown === undefined) return 'ok';
	if (isRedirect(thrown)) return 'redirect';
	if (isHttpError(thrown)) return thrown.status;
	throw thrown instanceof Error ? thrown : new Error('Unexpected throw', { cause: thrown });
}

describe('the statement review', () => {
	let t: TestAuth;
	let deps: ReviewDeps;
	let queued: { templateId: string; courseId: string; userId: string; locale: string }[];
	let owner: TestPerson;
	let editor: TestPerson;
	let learner: TestPerson;
	let stranger: TestPerson;
	let courseId: string;
	let otherCourseId: string;
	let ownStatement: string;
	let foreignStatement: string;
	let ownTemplate: string;

	const authored = (templateId: string, md: string) => ({
		templateId,
		statementMd: md,
		meantTrivial: false,
		status: 'verified' as const,
		reason: 'flagged',
		leanSource: 'theorem t (x : ℤ) : x = x',
		imports: ['Mathlib.Tactic.Linarith'],
		opens: [],
		toolchain: '4.36.0',
		mathlibRev: 'abcdef0123456789',
		referenceProof: 'rfl',
		backTranslationMd: 'Für jedes $x$ gilt $x = x$.',
		checks: {
			schema_version: 1,
			flags: ['differences_listed'],
			differences: ['Die Ganzzahlen fehlen.']
		}
	});

	beforeAll(async () => {
		t = await createTestAuth();
		queued = [];
		deps = {
			db: t.database.db,
			enqueueAuthoring: (input) => {
				queued.push(input);
				return Promise.resolve();
			}
		};
		owner = await createPerson(t);
		editor = await createPerson(t);
		learner = await createPerson(t);
		stranger = await createPerson(t);
		const db = t.database.db;
		courseId = (
			await createCourseWithOwner(db, { ownerId: owner.id, title: 'Linear algebra', locale: 'de' })
		).id;
		otherCourseId = (await createCourseWithOwner(db, { ownerId: stranger.id, title: 'Biology' }))
			.id;
		await addCourseMember(db, courseId, editor.id, 'editor');
		await addCourseMember(db, courseId, learner.id, 'learner');
		const make = (course: string, prompt: string) =>
			createItemTemplate(db, { courseId: course, answerType: 'math', promptTemplateMd: prompt });
		ownTemplate = (await make(courseId, 'Zeige $x = x$.')).id;
		const foreignTemplate = (await make(otherCourseId, 'Foreign.')).id;
		await saveAuthoredStatement(db, authored(ownTemplate, 'Zeige $x = x$.'));
		await saveAuthoredStatement(db, authored(foreignTemplate, 'Foreign.'));
		ownStatement = (await findFormalStatement(db, ownTemplate))!.id;
		foreignStatement = (await findFormalStatement(db, foreignTemplate))!.id;
	});
	afterAll(() => t.database.drop());

	const load = async (person: TestPerson | null, id = courseId) =>
		loadStatementReview(
			deps,
			await eventFor(t, { person, path: `/courses/${id}/review/statements` }),
			id
		);
	const decide = async (person: TestPerson | null, fields: Record<string, string>, id = courseId) =>
		decideStatementAction(
			deps,
			await postEvent(t, person, `/courses/${id}/review/statements`, fields),
			id
		);

	it('shows the page to the owner and the editor, and to nobody else', async () => {
		expect(await statusOf(() => load(owner))).toBe('ok');
		expect(await statusOf(() => load(editor))).toBe('ok');
		expect(await statusOf(() => load(learner))).toBe(403);
		expect(await statusOf(() => load(stranger))).toBe(404);
		expect(await statusOf(() => load(owner, otherCourseId))).toBe(404);
		expect(await statusOf(() => load(owner, 'not-an-id'))).toBe(404);
	});

	it('shows the statements of this course only, with the flags and the rendered texts', async () => {
		const page = await load(owner);
		expect(page.statements).toHaveLength(1);
		expect(page.statements[0]).toMatchObject({
			status: 'verified',
			flags: ['differences_listed'],
			differences: ['Die Ganzzahlen fehlen.'],
			canDecide: true
		});
		expect(String(page.statements[0]?.backTranslationHtml)).toContain('katex');
		expect(page.coverage).toMatchObject({ proofTemplates: 1, templatesWithApproved: 0 });
	});

	it('says that Lean verdicts do not count until the policy says so, and shows the last run', async () => {
		expect((await load(owner)).gate).toEqual({ counts: false, lastRun: null });
		await addGoldenRun(t.database.db, {
			fingerprintKey: 'k',
			fingerprint: { schema_version: 1 },
			report: { schema_version: 1 },
			kernel: 'fake',
			passes: false,
			reasons: ['kernel_is_not_lean']
		});
		expect((await load(owner)).gate).toMatchObject({
			counts: false,
			lastRun: { passes: false, kernel: 'fake' }
		});
	});

	it('does not let a learner, a stranger or anyone signed out decide or author again', async () => {
		for (const person of [learner, stranger, null]) {
			const status = await statusOf(() =>
				decide(person, { statementId: ownStatement, decision: 'approve' })
			);
			expect([403, 404, 'redirect'], `person ${person?.id}`).toContain(status);
		}
		expect(
			await statusOf(async () =>
				authorAgainAction(
					deps,
					await postEvent(t, learner, '/x', { statementId: ownStatement }),
					courseId
				)
			)
		).toBe(403);
		expect((await findFormalStatement(t.database.db, ownTemplate))?.status).toBe('verified');
		expect(queued).toHaveLength(0);
	});

	it('does not touch the statement of another course through this one', async () => {
		expect(
			await statusOf(() => decide(owner, { statementId: foreignStatement, decision: 'approve' }))
		).toBe(404);
		expect(await statusOf(() => decide(owner, { statementId: 'nope', decision: 'approve' }))).toBe(
			404
		);
		expect(
			await statusOf(() =>
				decide(stranger, { statementId: foreignStatement, decision: 'approve' }, courseId)
			)
		).toBe(404);
	});

	it('queues the statement again with the language of the course and the learner of the page', async () => {
		const result = await authorAgainAction(
			deps,
			await postEvent(t, editor, '/x', { statementId: ownStatement }),
			courseId
		);
		expect(result).toEqual({ form: 'again' });
		expect(queued).toEqual([
			{ templateId: ownTemplate, courseId, userId: editor.id, locale: 'de', meantTrivial: false }
		]);
	});

	it('approves once, records it, and then refuses to approve or author again', async () => {
		expect(await decide(editor, { statementId: ownStatement, decision: 'approve' })).toEqual({
			form: 'decide',
			decision: 'approve'
		});
		const row = await findFormalStatement(t.database.db, ownTemplate);
		expect(row).toMatchObject({ status: 'approved', approvedBy: editor.id });
		const { items: entries } = await listAuditEntries(t.database.db, {
			action: 'lean.statement.approved'
		});
		expect(entries.some((entry) => entry.entityId === ownStatement)).toBe(true);
		expect(await decide(editor, { statementId: ownStatement, decision: 'approve' })).toMatchObject({
			status: 409
		});
		const again = await authorAgainAction(
			deps,
			await postEvent(t, editor, '/x', { statementId: ownStatement }),
			courseId
		);
		expect(again).toMatchObject({ status: 409 });
		expect((await load(owner)).coverage).toMatchObject({ templatesWithApproved: 1 });
	});

	it('withdraws an approval, and refuses a decision it does not know', async () => {
		expect(await decide(owner, { statementId: ownStatement, decision: 'maybe' })).toMatchObject({
			status: 400
		});
		expect(await decide(owner, { statementId: ownStatement, decision: 'reject' })).toEqual({
			form: 'decide',
			decision: 'reject'
		});
		expect(await findFormalStatement(t.database.db, ownTemplate)).toMatchObject({
			status: 'unavailable',
			approvedBy: null
		});
	});
});
