import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import {
	addCourseMember,
	createCourseWithOwner,
	createItem,
	createItemTemplate,
	createSkill,
	listSkillStates,
	resolveAttemptAndUpdateState,
	listVerdicts,
	saveValidationReport,
	findCourse,
	setCourseStatus,
	updateSkill,
	schema,
	type Db
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthorEvent } from '../author/access.ts';
import { memberRole } from '../author/access.ts';
import { loadFlag, loadFlags, reinstateItemAction, resolveFlagAction } from '../flags/review.ts';
import type { FlagDeps } from '../flags/review.ts';
import { submitFlag } from '../flags/learner.ts';
import type { SessionUser } from '../auth/types.ts';
import { reviewTemplateAction } from '../author/templates.ts';
import { loadCoverage } from './coverage.ts';
import { approvalFollowUp } from './follow-up.ts';
import {
	approveBatchAction,
	loadBulk,
	loadReviewDetail,
	loadReviewTemplates,
	reinstateAction,
	sampleAction,
	startBulkAction
} from './review.ts';

const routes = resolve(import.meta.dirname, '../../../routes/courses/[id]');

function files(directory: string): string[] {
	return readdirSync(directory).flatMap((name) => {
		const path = join(directory, name);
		return statSync(path).isDirectory() ? files(path) : [path];
	});
}

/** The route files of this package only call the guarded handlers: no database, no session. */
describe('the routes of the review screens', () => {
	const serverFiles = ['review/templates', 'review/flags', 'review/coverage', 'flag']
		.flatMap((directory) => files(join(routes, directory)))
		.filter((path) => /\+(page|layout)?\.?server\.ts$|\+server\.ts$/.test(path));

	it('are all found', () => {
		expect(serverFiles.length).toBeGreaterThanOrEqual(7);
	});

	it.each(serverFiles.map((path) => [relative(routes, path), path]))(
		'%s only calls the guarded handlers',
		(_name, path) => {
			const text = readFileSync(path, 'utf8');
			expect(text).toMatch(/from '#lib\/server\//);
			expect(text).not.toMatch(/locals\.|from '@teach\/db'/);
			expect(
				[...text.matchAll(/(?:load[A-Za-z]+|[a-z]+Action|submitFlag)\(/g)].length
			).toBeGreaterThan(0);
		}
	);
});

const sessionUser = (id: string, name: string): SessionUser => ({
	id,
	email: `${name}@example.org`,
	name,
	role: 'member',
	locale: 'de',
	timeZone: 'Europe/Berlin'
});

describe('the review of a course', () => {
	let database: TestDatabase;
	let db: Db;
	let courseId: string;
	let owner: SessionUser;
	let editor: SessionUser;
	let learner: SessionUser;
	let stranger: SessionUser;
	let deps: FlagDeps;
	let templateId: string;
	let skillId: string;
	let itemId: string;
	let attemptId: string;
	let flagId: string;
	let batchId: string;
	const recomputes: { userId: string; flagId: string }[] = [];
	let counter = 0;

	const person = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name}${++counter}@example.org` })
			.returning();
		return sessionUser(row.id, name);
	};

	const event = (
		user: SessionUser | null,
		fields?: Record<string, string>,
		search = ''
	): AuthorEvent => {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields ?? {})) body.append(name, value);
		return {
			locals: { theme: 'system', user, session: null },
			url: new URL(`http://localhost/courses/${courseId}/review${search}`),
			request: new Request(`http://localhost/courses/${courseId}/review${search}`, {
				method: fields === undefined ? 'GET' : 'POST',
				body: fields === undefined ? undefined : body
			}),
			isDataRequest: false,
			getClientAddress: () => '127.0.0.1'
		};
	};

	const jsonEvent = (user: SessionUser | null) => ({
		locals: { theme: 'system' as const, user, session: null },
		url: new URL(`http://localhost/courses/${courseId}/flag`),
		request: new Request(`http://localhost/courses/${courseId}/flag`, {
			method: 'POST',
			headers: { accept: 'application/json' }
		}),
		isDataRequest: false
	});

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		owner = await person('owner');
		editor = await person('editor');
		learner = await person('learner');
		stranger = await person('stranger');
		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Linear algebra' });
		courseId = course.id;
		await addCourseMember(db, courseId, editor.id, 'editor');
		await addCourseMember(db, courseId, learner.id, 'learner');
		deps = {
			db,
			roleOf: memberRole(db),
			gatePorts: () => Promise.reject(new Error('unused')),
			actorOf: (e) => ({ id: e.locals.user?.id ?? null }),
			enqueueRecompute: ({ userId, flagId: id }) => {
				recomputes.push({ userId, flagId: id });
				return Promise.resolve();
			}
		};
		const skill = await createSkill(db, { courseId, slug: 's', name: 'Roots' });
		const template = await createItemTemplate(db, {
			courseId,
			answerType: 'choice',
			promptTemplateMd: 'Pick the root.',
			generatorCode: 'def generate(rng): return {}',
			status: 'approved',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		templateId = template.id;
		skillId = skill.id;
		await updateSkill(db, skill.id, { examWeight: 1, status: 'approved' });
		const item = await createItem(db, {
			templateId,
			variantKey: 'v1',
			promptMd: 'Pick the root.',
			expected: { schema_version: 1, correct: ['yes'] },
			checkerSpec: { schema_version: 1, primitive: 'choice' },
			status: 'active'
		});
		itemId = item.id;
		const [attempt] = await db
			.insert(schema.attempt)
			.values({
				userId: learner.id,
				courseId,
				itemId,
				mode: 'check',
				confidence: 3,
				answer: { schema_version: 1, choice: ['yes'] },
				modality: 'choice',
				policyVersion: 1
			})
			.returning();
		attemptId = attempt.id;
		await db
			.insert(schema.verdict)
			.values({ attemptId, source: 'key', outcome: 'incorrect', engineVersion: 'key-1' });
		await resolveAttemptAndUpdateState(db, attemptId);
		const created = await submitFlag(db, jsonEvent(learner), courseId, {
			attemptId,
			kind: 'verdict_appeal',
			note: 'I did answer yes'
		});
		expect(created.created).toBe(true);
		const [row] = await db.select().from(schema.itemFlag);
		flagId = row.id;
		batchId = '00000000-0000-4000-8000-000000000000';
	});
	afterAll(() => database.drop());

	async function outcome(call: () => Promise<unknown>): Promise<string> {
		try {
			await call();
			return 'ok';
		} catch (error) {
			if (isRedirect(error)) return `redirect ${error.status} ${error.location}`;
			if (isHttpError(error)) return `http ${error.status}`;
			throw error;
		}
	}

	type Call = (user: SessionUser | null) => Promise<unknown>;
	const calls = (): [string, Call][] => [
		['template queue', (u) => loadReviewTemplates(deps, event(u), courseId)],
		['bulk start', (u) => startBulkAction(deps, event(u, {}), courseId)],
		['bulk page', (u) => loadBulk(deps, event(u), courseId, batchId)],
		['bulk looked', (u) => sampleAction(deps, event(u, {}), courseId, batchId, 'looked')],
		['bulk reject', (u) => sampleAction(deps, event(u, {}), courseId, batchId, 'reject')],
		['bulk approve', (u) => approveBatchAction(deps, event(u, {}), courseId, batchId)],
		['template detail', (u) => loadReviewDetail(deps, event(u), courseId, templateId)],
		['template reinstate', (u) => reinstateAction(deps, event(u, {}), courseId, templateId)],
		['flags list', (u) => loadFlags(deps, event(u), courseId)],
		['flag page', (u) => loadFlag(deps, event(u), courseId, flagId)],
		['flag accept', (u) => resolveFlagAction(deps, event(u, {}), courseId, flagId, 'accept')],
		['flag dismiss', (u) => resolveFlagAction(deps, event(u, {}), courseId, flagId, 'dismiss')],
		['item reinstate', (u) => reinstateItemAction(deps, event(u, { itemId }), courseId)],
		['coverage', (u) => loadCoverage(deps, event(u), courseId)]
	];

	describe('who may open it', () => {
		it('sends a person who is not signed in to sign in, on every route', async () => {
			for (const [name, call] of calls()) {
				expect(await outcome(() => call(null)), name).toMatch(/^redirect 303 \/sign-in/);
			}
		});

		it('refuses a member who only learns, on every route', async () => {
			for (const [name, call] of calls()) {
				expect(await outcome(() => call(learner)), name).toBe('http 403');
			}
		});

		it('answers a person of another course as if the course did not exist', async () => {
			for (const [name, call] of calls()) {
				expect(await outcome(() => call(stranger)), name).toBe('http 404');
			}
		});

		it('lets the owner and an editor in, and nobody sees a flag of another course', async () => {
			expect(await outcome(() => loadFlags(deps, event(owner), courseId))).toBe('ok');
			expect(await outcome(() => loadFlags(deps, event(editor), courseId))).toBe('ok');
			expect(await outcome(() => loadCoverage(deps, event(editor), courseId))).toBe('ok');
			const other = await createCourseWithOwner(db, { ownerId: stranger.id, title: 'Other' });
			expect(await outcome(() => loadFlag(deps, event(stranger), other.id, flagId))).toBe(
				'http 404'
			);
		});
	});

	describe('the flag of a learner', () => {
		const post = (user: SessionUser | null, body: unknown, id = courseId) =>
			outcome(() => submitFlag(db, jsonEvent(user), id, body));

		it('needs a person who is signed in and belongs to the course', async () => {
			const body = { attemptId, kind: 'ambiguous' };
			expect(await post(null, body)).toBe('http 401');
			expect(await post(stranger, body)).toBe('http 404');
		});

		it('names an attempt of the person themself and nothing else', async () => {
			expect(await post(editor, { attemptId, kind: 'ambiguous' })).toBe('http 404');
			expect(await post(learner, { attemptId: 'nope', kind: 'ambiguous' })).toBe('http 400');
			expect(await post(learner, { attemptId, kind: 'nonsense' })).toBe('http 400');
			expect(await post(learner, { attemptId, kind: 'other', note: 'x'.repeat(1001) })).toBe(
				'http 400'
			);
		});

		it('stores one plain report once and keeps no attempt on it', async () => {
			expect(await post(learner, { attemptId, kind: 'ambiguous' })).toBe('ok');
			expect(await post(learner, { attemptId, kind: 'ambiguous' })).toBe('ok');
			const rows = (await db.select().from(schema.itemFlag)).filter(
				(row) => row.kind === 'ambiguous' && row.userId === learner.id
			);
			expect(rows).toHaveLength(1);
			expect(rows[0].attemptId).toBeNull();
		});
	});

	describe('the bulk approval of the editor', () => {
		it('cannot be approved before the whole sample was looked at', async () => {
			for (let i = 0; i < 5; i++) {
				const template = await createItemTemplate(db, {
					courseId,
					answerType: 'choice',
					promptTemplateMd: `Clean ${i}`,
					generatorCode: 'def generate(rng): return {}',
					status: 'validated',
					skills: [{ skillId, role: 'primary' }]
				});
				await saveValidationReport(
					db,
					template.id,
					{
						schema_version: 1,
						ran_at: new Date().toISOString(),
						overall: 'passed',
						isolation: null,
						engine: null,
						fingerprint: `f${i}`,
						gates: [],
						samples: []
					},
					'validated',
					template.updatedAt
				);
			}
			let location = '';
			try {
				await startBulkAction(deps, event(editor, {}), courseId);
			} catch (cause) {
				if (isRedirect(cause)) location = cause.location;
			}
			expect(location).toMatch(/\/bulk\/[0-9a-f-]{36}$/);
			const id = location.split('/').pop()!;
			const page = await loadBulk(deps, event(editor), courseId, id);
			expect(page.sample).toHaveLength(3);
			expect(page.ready).toBe(false);

			// Somebody else cannot see or approve the batch.
			expect(await outcome(() => loadBulk(deps, event(owner), courseId, id))).toBe('http 404');
			const refused = await approveBatchAction(deps, event(editor, {}), courseId, id);
			expect(refused).toMatchObject({ data: { refusal: 'sample_open' } });

			for (const entry of page.sample) {
				await sampleAction(deps, event(editor, { templateId: entry.id }), courseId, id, 'looked');
			}
			const approved = await approveBatchAction(deps, event(editor, {}), courseId, id);
			expect(approved).toMatchObject({ done: true, approved: 5, skipped: 0 });
		});
	});

	describe('an accepted appeal', () => {
		it('corrects the verdict and recomputes the learner, and the numbers of coverage match', async () => {
			// The learner's state before: one failed check.
			const [before] = await listSkillStates(db, learner.id, courseId);
			expect(before.counters).toBeDefined();

			// A second learner makes the same flag: the item has now two learners behind flags.
			const second = await person('second');
			await addCourseMember(db, courseId, second.id, 'learner');
			const [attemptRow] = await db
				.insert(schema.attempt)
				.values({
					userId: second.id,
					courseId,
					itemId,
					mode: 'practice',
					answer: { schema_version: 1, choice: ['no'] },
					modality: 'choice',
					policyVersion: 1
				})
				.returning();
			await submitFlag(db, jsonEvent(second), courseId, {
				attemptId: attemptRow.id,
				kind: 'ambiguous'
			});
			const [suspended] = (await db.select().from(schema.item)).filter((i) => i.id === itemId);
			expect(suspended.status).toBe('suspended');

			const done = await resolveFlagAction(
				deps,
				event(editor, { outcome: 'correct', note: 'the key was wrong' }),
				courseId,
				flagId,
				'accept'
			);
			expect(done).toMatchObject({ done: true, corrected: true });
			expect(recomputes).toEqual([{ userId: learner.id, flagId }]);

			const [after] = (await db.select().from(schema.attempt)).filter((a) => a.id === attemptId);
			expect(after.outcome).toBe('correct');
			expect((await listVerdicts(db, attemptId)).map((v) => [v.source, v.outcome])).toEqual([
				['key', 'incorrect'],
				['key', 'correct']
			]);
			const [now] = await listSkillStates(db, learner.id, courseId);
			expect(JSON.stringify(now.counters)).not.toBe(JSON.stringify(before.counters));

			// A second decision on the same flag is refused.
			expect(
				await resolveFlagAction(deps, event(editor, {}), courseId, flagId, 'dismiss')
			).toMatchObject({ data: { refusal: 'already_resolved' } });

			// The coverage report counts what is in the database: six approved templates (one, and the five
			// the bulk approval took), no active variant, one suspended.
			const coverage = await loadCoverage(deps, event(editor), courseId);
			const [row] = coverage.rows;
			expect(row).toMatchObject({ approvedTemplates: 6, variants: 0, suspended: 1 });
			expect(coverage.summary.coveredShare).toBe(1);
			expect(coverage.summary.suppliedShare).toBe(0);
			expect(coverage.summary.thresholdReached).toBe(true);
			const served = (await db.select().from(schema.item)).filter(
				(i) => i.courseId === courseId && i.status === 'active'
			);
			expect(served).toHaveLength(0);
		});
	});
	describe('what follows an approval', () => {
		it('queues the first variants and publishes the course once the threshold is reached', async () => {
			const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Statistics' });
			await addCourseMember(db, course.id, editor.id, 'editor');
			await addCourseMember(db, course.id, learner.id, 'learner');
			await setCourseStatus(db, course.id, 'review');
			const heavy = await createSkill(db, { courseId: course.id, slug: 'h', name: 'Heavy' });
			const light = await createSkill(db, { courseId: course.id, slug: 'l', name: 'Light' });
			await updateSkill(db, heavy.id, { examWeight: 0.7, status: 'approved' });
			await updateSkill(db, light.id, { examWeight: 0.3, status: 'approved' });
			const template = await createItemTemplate(db, {
				courseId: course.id,
				answerType: 'choice',
				promptTemplateMd: 'Pick.',
				generatorCode: 'def generate(rng): return {}',
				checkerSpec: { schema_version: 1, primitive: 'choice' },
				skills: [{ skillId: heavy.id, role: 'primary' }]
			});
			await saveValidationReport(
				db,
				template.id,
				{
					schema_version: 1,
					ran_at: new Date().toISOString(),
					overall: 'passed',
					isolation: null,
					engine: null,
					fingerprint: 'f',
					gates: [],
					samples: []
				},
				'validated',
				template.updatedAt
			);
			const queued: { kind: string; input: unknown }[] = [];
			const jobs = () => ({
				enqueue: (kind: string, input: unknown) => {
					queued.push({ kind, input });
					return Promise.resolve({
						jobRunId: 'run',
						outcome: 'queued' as const,
						status: 'queued' as const
					});
				}
			});
			const withFollowUp: FlagDeps = { ...deps, afterApprove: approvalFollowUp(db, jobs) };

			// A learner cannot approve, and nothing is queued for it.
			expect(
				await outcome(() =>
					reviewTemplateAction(withFollowUp, event(learner, {}), course.id, template.id, 'approve')
				)
			).toBe('http 403');
			expect(queued).toEqual([]);

			const done = await reviewTemplateAction(
				withFollowUp,
				event(editor, {}),
				course.id,
				template.id,
				'approve'
			);
			expect(done).toMatchObject({ done: true, action: 'approve' });
			expect(queued.map((entry) => entry.kind)).toEqual(['factory.variants']);
			expect(queued[0].input).toMatchObject({ courseId: course.id, templateId: template.id });
			// 0.7 of the exam weight is covered: the threshold of 0.6 is reached.
			expect((await findCourse(db, course.id))!.status).toBe('active');
		});
	});
});
