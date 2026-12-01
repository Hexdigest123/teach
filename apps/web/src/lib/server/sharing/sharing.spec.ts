import { isHttpError, isRedirect } from '@sveltejs/kit';
import { unsubscribeKey, signUnsubscribeToken } from '@teach/mail';
import {
	disableDailyReminder,
	getNotificationSettings,
	schema,
	setModelSlot,
	type Db
} from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { requireCourseAction } from '../courses/access.ts';
import { rawAnswer } from '../study/raw-answers.ts';
import {
	loadAttemptState,
	loadStudyPage,
	startCheckSession,
	submitAnswer,
	type StudyDeps
} from '../study/service.ts';
import { eventFor, thrownBy } from '../settings/testing.ts';
import { joinBoardAction, leaveBoardAction, loadBoardPage } from '../board/board.ts';
import {
	loadNotificationSettings,
	loadUnsubscribe,
	saveNotificationSettings,
	unsubscribe
} from '../reminders/settings.ts';
import {
	acceptJoin,
	changeRole,
	inviteMember,
	leaveCourse,
	loadJoin,
	loadMembers,
	removeFromCourse,
	revokeInvitation,
	type SharingDeps
} from './members.ts';
import { loadStatistics } from './statistics.ts';
import { loadTransparency } from './transparency.ts';

type Outcome = number | 'redirect' | 'ok';

async function outcomeOf(run: () => unknown): Promise<Outcome> {
	let result: unknown;
	const thrown = await thrownBy(async () => {
		result = await run();
	});
	if (thrown === undefined) {
		const failed = result as { status?: number } | undefined;
		return typeof failed?.status === 'number' && failed.status >= 400 ? failed.status : 'ok';
	}
	if (isRedirect(thrown)) return 'redirect';
	if (isHttpError(thrown)) return thrown.status;
	throw thrown instanceof Error ? thrown : new Error('Unexpected throw', { cause: thrown });
}

const correct: CheckResult = {
	verdict: 'correct',
	score: 1,
	reason: null,
	message: null,
	details: {},
	primitive: 'number',
	source: 'cas',
	engine: 'fake-1',
	elapsed_ms: 1
};
const verifier: VerifierClient = {
	check: () => Promise.resolve(correct),
	health: () => Promise.reject(new VerifierUnavailableError('network', 'unused')),
	primitives: () => Promise.reject(new VerifierUnavailableError('network', 'unused'))
};

describe('sharing: roles, isolation, the board, reminders', () => {
	let t: TestAuth;
	let db: Db;
	let deps: SharingDeps;
	let studyDeps: StudyDeps;
	let courseId: string;
	let itemIds: string[];

	let owner: TestPerson;
	let editor: TestPerson;
	let learner: TestPerson;
	let learnerTwo: TestPerson;
	let stranger: TestPerson;

	const path = (page: string) => `/courses/${courseId}/${page}`;
	const get = (person: TestPerson | null, page: string) =>
		eventFor(t, { person, path: path(page) });
	const post = (person: TestPerson | null, page: string, form: Record<string, string> = {}) =>
		eventFor(t, { person, path: path(page), form });

	/** Invites a person by mail, reads the link out of the message and accepts it as that person. */
	async function bringIn(person: TestPerson, role: 'editor' | 'learner') {
		const before = t.mailer.sent.length;
		const sent = await inviteMember(
			deps,
			await post(owner, 'members', { email: person.email, role, locale: 'en' }),
			courseId
		);
		expect(sent).toMatchObject({ done: true });
		const [message] = t.mailer.sent.slice(before);
		expect(message).toMatchObject({ kind: 'course-invitation', to: person.email });
		const token = /\/courses\/join\/([\w-]+)/.exec((message.data as { link: string }).link)![1];
		const page = await loadJoin(
			deps,
			await eventFor(t, { person, path: `/courses/join/${token}` }),
			token
		);
		expect(page).toMatchObject({ state: 'ready', role });
		expect(
			await outcomeOf(async () =>
				acceptJoin(
					deps,
					await eventFor(t, { person, path: `/courses/join/${token}`, form: {} }),
					token
				)
			)
		).toBe('redirect');
		return token;
	}

	beforeAll(async () => {
		t = await createTestAuth();
		db = t.database.db;
		deps = {
			db,
			mailer: t.mailer,
			origin: 'https://teach.example.org',
			actorOf: (event) => t.auditor.actorOf(event)
		};
		studyDeps = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve()
		};
		owner = await createPerson(t, { name: 'Olga Owner' });
		editor = await createPerson(t, { name: 'Edda Editor' });
		learner = await createPerson(t, { name: 'Lena Learner' });
		learnerTwo = await createPerson(t, { name: 'Lars Learner' });
		stranger = await createPerson(t, { name: 'Sam Stranger' });
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
		await bringIn(editor, 'editor');
		await bringIn(learner, 'learner');
		await bringIn(learnerTwo, 'learner');
	});
	afterAll(async () => {
		await t.cleanup();
	});

	describe('the central guard', () => {
		const actions = [
			['view', 'ok', 'ok', 'ok'],
			['study', 'ok', 'ok', 'ok'],
			['edit_content', 'ok', 'ok', 403],
			['manage_sources', 'ok', 'ok', 403],
			['view_statistics', 'ok', 'ok', 403],
			['manage_members', 'ok', 403, 403],
			['manage_course', 'ok', 403, 403],
			['delete_course', 'ok', 403, 403],
			['leave', 403, 'ok', 'ok'],
			['use_board', 'ok', 'ok', 'ok']
		] as const;
		for (const [action, asOwner, asEditor, asLearner] of actions) {
			it(`${action}: owner ${asOwner}, editor ${asEditor}, learner ${asLearner}, others 404`, async () => {
				const run = async (person: TestPerson | null) =>
					outcomeOf(async () =>
						requireCourseAction(db, await get(person, 'members'), courseId, action)
					);
				expect(await run(owner)).toBe(asOwner);
				expect(await run(editor)).toBe(asEditor);
				expect(await run(learner)).toBe(asLearner);
				expect(await run(stranger)).toBe(404);
				expect(await run(null)).toBe('redirect');
			});
		}

		it('answers a course that is not there as one that belongs to somebody else', async () => {
			const missing = await outcomeOf(async () =>
				requireCourseAction(db, await get(owner, 'members'), crypto.randomUUID(), 'view')
			);
			expect(missing).toBe(404);
			expect(
				await outcomeOf(async () =>
					requireCourseAction(db, await get(owner, 'members'), 'not-an-id', 'view')
				)
			).toBe(404);
		});
	});

	describe('invitations', () => {
		it('sends a mail with the course and the role, stores no token, and audits the invitation', async () => {
			const guest = await createPerson(t, { name: 'Gwen Guest' });
			await bringIn(guest, 'learner');
			const rows = await db.select().from(schema.courseInvitation);
			const mine = rows.filter((row) => row.email === guest.email);
			expect(mine).toHaveLength(1);
			expect(mine[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
			const sent = t.mailer.sent.at(-1)!;
			expect(JSON.stringify(rows)).not.toContain(
				(sent.data as { link: string }).link.split('/').at(-1)!
			);
			const actions = (await db.select().from(schema.auditLog)).map((row) => row.action);
			expect(actions).toContain('course.invitation_create');
			expect(actions).toContain('course.invitation_accept');
		});

		it('is for the owner alone: editors, learners and others cannot invite, revoke, change roles or remove', async () => {
			const form = { email: 'someone@example.test', role: 'learner', locale: 'en' };
			for (const [person, status] of [
				[editor, 403],
				[learner, 403],
				[stranger, 404]
			] as const) {
				expect(
					await outcomeOf(async () =>
						inviteMember(deps, await post(person, 'members', form), courseId)
					)
				).toBe(status);
				expect(
					await outcomeOf(async () =>
						revokeInvitation(
							deps,
							await post(person, 'members', { id: crypto.randomUUID() }),
							courseId
						)
					)
				).toBe(status);
				expect(
					await outcomeOf(async () =>
						changeRole(
							deps,
							await post(person, 'members', { userId: learner.id, role: 'editor' }),
							courseId
						)
					)
				).toBe(status);
				expect(
					await outcomeOf(async () =>
						removeFromCourse(deps, await post(person, 'members', { userId: learner.id }), courseId)
					)
				).toBe(status);
			}
			expect(t.mailer.sent.some((message) => message.to === 'someone@example.test')).toBe(false);
		});

		it('can be accepted only by the address it was made for', async () => {
			const guest = await createPerson(t, { name: 'Hal Guest' });
			const before = t.mailer.sent.length;
			await inviteMember(
				deps,
				await post(owner, 'members', { email: guest.email, role: 'learner', locale: 'de' }),
				courseId
			);
			const sent = t.mailer.sent[before];
			expect(sent.locale).toBe('de');
			const token = /\/courses\/join\/([\w-]+)/.exec((sent.data as { link: string }).link)![1];
			const asOther = await eventFor(t, {
				person: stranger,
				path: `/courses/join/${token}`,
				form: {}
			});
			expect(await loadJoin(deps, asOther, token)).toEqual({ state: 'wrong_account' });
			expect(await outcomeOf(() => acceptJoin(deps, asOther, token))).toBe(409);
			expect(
				await outcomeOf(async () =>
					requireCourseAction(db, await get(stranger, 'members'), courseId, 'view')
				)
			).toBe(404);
			expect(
				await loadJoin(
					deps,
					await eventFor(t, { person: stranger, path: '/courses/join/nope' }),
					'nope'
				)
			).toEqual({ state: 'unknown' });
		});

		it('shows the owner the people and the invitations, and the others only their own role', async () => {
			const asOwner = await loadMembers(deps, await get(owner, 'members'), courseId);
			expect(asOwner.canManage).toBe(true);
			expect(asOwner.members.map((member) => member.role).sort()).toEqual(
				expect.arrayContaining(['owner', 'editor', 'learner'])
			);
			for (const person of [editor, learner]) {
				const view = await loadMembers(deps, await get(person, 'members'), courseId);
				expect(view.canManage).toBe(false);
				expect(view.members).toEqual([]);
				expect(view.invitations).toEqual([]);
				const sent = JSON.stringify(view);
				for (const other of [owner, editor, learner, learnerTwo]) {
					expect(sent).not.toContain(other.email);
				}
			}
			expect(
				await outcomeOf(async () => loadMembers(deps, await get(stranger, 'members'), courseId))
			).toBe(404);
		});
	});

	describe('a second member cannot reach the first member’s data', () => {
		it('studies the shared course and sees nothing of the other’s sessions, attempts or answers', async () => {
			const key = m2Items[0].key;
			const session = await startCheckSession(studyDeps, owner, courseId);
			const first = await submitAnswer(studyDeps, owner, courseId, {
				sessionId: session.id,
				itemId: itemIds[0],
				confidence: 3,
				answer: rawAnswer(key, true)
			});
			if (first.status !== 'resolved') throw new Error('expected a verdict');
			const attemptId = first.verdict.attemptId;

			// The second member studies the same course with their own session.
			const own = await startCheckSession(studyDeps, learner, courseId);
			expect(own.id).not.toBe(session.id);
			const page = await loadStudyPage(studyDeps, learner, courseId, own.id);
			if (page.state !== 'session') throw new Error('expected a session');
			expect(page.answered).toBe(0);
			expect(JSON.stringify(page)).not.toContain(attemptId);

			// The first member's session, attempt and the verdict of it are not theirs.
			for (const second of [learner, learnerTwo, editor]) {
				const status = async (call: Promise<unknown>) => outcomeOf(() => call);
				expect(await status(loadStudyPage(studyDeps, second, courseId, session.id))).toBe(404);
				expect(await status(loadAttemptState(studyDeps, second, courseId, attemptId))).toBe(404);
				expect(
					await status(
						submitAnswer(studyDeps, second, courseId, {
							sessionId: session.id,
							itemId: itemIds[1],
							confidence: 3,
							answer: rawAnswer(m2Items[1].key, true)
						})
					)
				).toBe(404);
			}
			// A person of no role in the course has no way in at all.
			expect(await outcomeOf(() => loadStudyPage(studyDeps, stranger, courseId, null))).toBe(404);
			expect(await outcomeOf(() => startCheckSession(studyDeps, stranger, courseId))).toBe(404);
		});

		it('gives learners no item statistics, and editors only counts', async () => {
			expect(
				await outcomeOf(async () => loadStatistics(db, await get(learner, 'statistics'), courseId))
			).toBe(403);
			expect(
				await outcomeOf(async () => loadStatistics(db, await get(stranger, 'statistics'), courseId))
			).toBe(404);
			for (const person of [owner, editor]) {
				const statistics = await loadStatistics(db, await get(person, 'statistics'), courseId);
				expect(statistics.items).toHaveLength(m2Items.length);
				const sent = JSON.stringify(statistics);
				for (const other of [owner, editor, learner, learnerTwo]) {
					expect(sent).not.toContain(other.id);
					expect(sent).not.toContain(other.email);
				}
				// One answer is below the minimum, so no row shows a number of it.
				for (const row of statistics.items) {
					expect(Object.keys(row).sort()).toEqual([
						'answers',
						'correctPercent',
						'itemId',
						'medianSeconds',
						'prompt'
					]);
					expect(row.answers === null || row.answers >= statistics.minimum).toBe(true);
				}
			}
		});
	});

	describe('the weekly board', () => {
		const loadBoard = async (person: TestPerson) =>
			loadBoardPage({ db }, await get(person, 'board'), courseId);

		it('is open to every role, and shows nobody to a member who has not joined', async () => {
			for (const person of [owner, editor, learner, learnerTwo]) {
				expect(await loadBoard(person)).toMatchObject({ state: 'not_joined' });
			}
			expect(await outcomeOf(async () => loadBoard(stranger))).toBe(404);
			expect(await outcomeOf(async () => loadBoard(null as never))).toBe('redirect');
		});

		it('lists only those who joined, with display name and weekly XP, and drops them at once on leaving', async () => {
			// Everyone has XP today; the person who does not join must appear nowhere.
			const today = new Date().toISOString().slice(0, 10);
			const xp = (userId: string, source: string, points: number) => ({
				userId,
				courseId,
				kind: 'task' as const,
				xp: points,
				localDay: today,
				sourceKey: source,
				policyVersion: 1
			});
			await db
				.insert(schema.xpEvent)
				.values([
					xp(owner.id, 'b-owner', 40),
					xp(editor.id, 'b-editor', 30),
					xp(learner.id, 'b-learner', 20),
					xp(learnerTwo.id, 'b-learner-two', 999)
				]);
			for (const person of [owner, editor, learner]) {
				expect(await joinBoardAction({ db }, await post(person, 'board'), courseId)).toEqual({
					done: 'joined'
				});
			}

			for (const person of [owner, editor, learner]) {
				const view = await loadBoard(person);
				if (view.state !== 'joined') throw new Error('expected the board');
				const rows = [...view.board.top, ...view.board.nearby];
				expect(rows.map((row) => row.name).sort()).toEqual(
					['Edda Editor', 'Lena Learner', 'Olga Owner'].sort()
				);
				for (const row of rows) {
					expect(Object.keys(row).sort()).toEqual(['name', 'rank', 'weeklyXp', 'you']);
				}
				const sent = JSON.stringify(view);
				// The member who did not join, whatever they earned, is nowhere in it.
				expect(sent).not.toContain('Lars Learner');
				expect(sent).not.toContain('999');
				expect(sent).not.toContain(learnerTwo.id);
				// And nothing identifies anybody: no id, no address.
				for (const other of [owner, editor, learner]) {
					expect(sent).not.toContain(other.id);
					expect(sent).not.toContain(other.email);
				}
				expect(rows.find((row) => row.you)?.name).toBeDefined();
			}

			// The one who did not join still sees no board.
			expect(await loadBoard(learnerTwo)).toMatchObject({ state: 'not_joined' });
			expect(JSON.stringify(await loadBoard(learnerTwo))).not.toContain('Olga');

			// Leaving takes effect at once, for the others and for the one who left.
			expect(await leaveBoardAction({ db }, await post(learner, 'board'), courseId)).toEqual({
				done: 'left'
			});
			const afterwards = await loadBoard(owner);
			if (afterwards.state !== 'joined') throw new Error('expected the board');
			expect(JSON.stringify(afterwards)).not.toContain('Lena Learner');
			expect(await loadBoard(learner)).toMatchObject({ state: 'not_joined' });
		});

		it('counts at most 300 XP of a day', async () => {
			const view = await loadBoard(owner);
			if (view.state !== 'joined') throw new Error('expected the board');
			expect(view.cap).toBe(300);
			const today = new Date().toISOString().slice(0, 10);
			await db.insert(schema.xpEvent).values({
				userId: editor.id,
				courseId,
				kind: 'task',
				xp: 5000,
				localDay: today,
				sourceKey: 'burst',
				policyVersion: 1
			});
			const capped = await loadBoard(editor);
			if (capped.state !== 'joined') throw new Error('expected the board');
			const mine = [...capped.board.top, ...capped.board.nearby].find((row) => row.you)!;
			expect(mine.weeklyXp).toBeLessThanOrEqual(300 * 7);
			expect(mine.weeklyXp).toBe(300);
		});

		it('takes a removed member off the board and out of the course', async () => {
			await joinBoardAction({ db }, await post(learner, 'board'), courseId);
			expect(
				await outcomeOf(async () =>
					removeFromCourse(deps, await post(owner, 'members', { userId: learner.id }), courseId)
				)
			).toBe('ok');
			const view = await loadBoard(owner);
			if (view.state !== 'joined') throw new Error('expected the board');
			expect(JSON.stringify(view)).not.toContain('Lena Learner');
			expect(await outcomeOf(async () => loadBoard(learner))).toBe(404);
			expect(await outcomeOf(() => loadStudyPage(studyDeps, learner, courseId, null))).toBe(404);
		});

		it('lets a member leave the course, and refuses the owner', async () => {
			expect(
				await outcomeOf(async () => leaveCourse(deps, await post(owner, 'members'), courseId))
			).toBe(403);
			expect(
				await outcomeOf(async () => leaveCourse(deps, await post(learnerTwo, 'members'), courseId))
			).toBe('redirect');
			expect(await outcomeOf(async () => loadBoard(learnerTwo))).toBe(404);
		});
	});

	describe('the provider transparency page', () => {
		it('names providers, models and what they receive to every signed-in person, and holds no key', async () => {
			const keys = { mistral: 'MISTRAL-KEY-THAT-MUST-NOT-APPEAR' };
			await setModelSlot(db, { role: 'explainer', provider: 'mistral', model: 'mistral-large' });
			// Stored on Anthropic, but without its key the default serves the role.
			await setModelSlot(db, { role: 'tutor', provider: 'anthropic', model: 'claude' });
			for (const person of [owner, editor, learner, learnerTwo, stranger]) {
				const page = await loadTransparency(
					db,
					keys,
					await eventFor(t, { person, path: '/transparency' })
				);
				expect(page.none).toBe(false);
				expect(page.allInEu).toBe(true);
				const [entry] = page.providers;
				expect(entry).toMatchObject({ label: 'Mistral', region: 'eu', host: 'api.mistral.ai' });
				const models = Object.fromEntries(entry.slots.map((slot) => [slot.role, slot.model]));
				expect(models).toMatchObject({
					explainer: 'mistral-large',
					tutor: 'mistral-small-2603',
					vision: 'mistral-large-4'
				});
				expect(entry.slots.find((slot) => slot.role === 'vision')!.data).toEqual([
					'handwriting_photos'
				]);
				expect(JSON.stringify(page)).not.toContain('MUST-NOT-APPEAR');
			}
			const page = await loadTransparency(
				db,
				{ ...keys, anthropic: 'ANTHROPIC-KEY-THAT-MUST-NOT-APPEAR' },
				await eventFor(t, { person: owner, path: '/transparency' })
			);
			expect(page.allInEu).toBe(false);
			expect(page.providers.find((entry) => entry.kind === 'anthropic')?.slots).toEqual([
				{ role: 'tutor', model: 'claude', data: ['answer_text'] }
			]);
			expect(JSON.stringify(page)).not.toContain('MUST-NOT-APPEAR');
			expect(
				await outcomeOf(async () =>
					loadTransparency(db, keys, await eventFor(t, { person: null, path: '/transparency' }))
				)
			).toBe('redirect');
		});
	});

	describe('the mail settings', () => {
		it('keeps the mail settings of each person to themselves', async () => {
			const reminderDeps = { db, unsubscribeKey: unsubscribeKey(t.secret) };
			const save = async (person: TestPerson | null, form: Record<string, string>) =>
				outcomeOf(async () =>
					saveNotificationSettings(
						reminderDeps,
						await eventFor(t, { person, path: '/settings/notifications', form })
					)
				);
			expect(await save(null, { time: '07:30' })).toBe('redirect');
			expect(await save(editor, { time: 'not a time' })).toBe(400);
			expect(await save(editor, { time: '07:30', dailyReminder: 'on' })).toBe('ok');
			expect(await save(learner, { time: '21:15' })).toBe('ok');
			const read = async (person: TestPerson) =>
				loadNotificationSettings(reminderDeps, await eventFor(t, { person }));
			expect(await read(editor)).toMatchObject({ dailyReminder: true, time: '07:30' });
			expect(await read(learner)).toMatchObject({ dailyReminder: false, time: '21:15' });
			expect(await read(stranger)).toMatchObject({ dailyReminder: true, time: '18:00' });
		});
	});

	describe('the unsubscribe link', () => {
		it('switches the reminder off for the person it names, only with a valid signature', async () => {
			const reminderDeps = { db, unsubscribeKey: unsubscribeKey(t.secret) };
			const token = signUnsubscribeToken(reminderDeps.unsubscribeKey, learnerTwo.id);
			expect(loadUnsubscribe(reminderDeps, token)).toEqual({ valid: true });
			expect(loadUnsubscribe(reminderDeps, 'garbage')).toEqual({ valid: false });
			expect(
				(await loadNotificationSettings(reminderDeps, await eventFor(t, { person: learnerTwo })))
					.dailyReminder
			).toBe(true);

			const forged = signUnsubscribeToken(
				unsubscribeKey('another-secret-0123456789abcdef'),
				learnerTwo.id
			);
			expect(await outcomeOf(() => unsubscribe(reminderDeps, forged))).toBe(404);
			expect((await getNotificationSettings(db, learnerTwo.id)).dailyReminder).toBe(true);

			expect(await unsubscribe(reminderDeps, token)).toEqual({ done: true });
			expect((await getNotificationSettings(db, learnerTwo.id)).dailyReminder).toBe(false);
			// Again is harmless, and nobody else was touched.
			expect(await unsubscribe(reminderDeps, token)).toEqual({ done: true });
			expect((await getNotificationSettings(db, owner.id)).dailyReminder).toBe(true);
			expect(await disableDailyReminder(db, owner.id)).toBe(true);
		});
	});
});
