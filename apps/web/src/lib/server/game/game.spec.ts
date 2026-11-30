import { isRedirect } from '@sveltejs/kit';
import { rebuildGame, rebuildSkillStates, schema, setGameMode, setSoundEffects } from '@teach/db';
import {
	createCourseWithOwner,
	createItem,
	createItemTemplate,
	createSkill,
	setCourseStatus
} from '@teach/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { eventFor, thrownBy } from '../settings/testing.ts';
import { loadProfileScreen } from './profile.ts';
import {
	loadGameSettings,
	loadSetting,
	saveGameModeAction,
	saveGameSettingsAction,
	type GameDeps
} from './setting.ts';
import { loadToday } from './today.ts';

const DAY = 86_400_000;
// A Tuesday, so that the week of "today" has a goal day before it.
const TODAY = Date.UTC(2026, 2, 10, 10, 0, 0);

/** The words of the game layer that must not appear anywhere in what the server sends with it off. */
const GAME_KEYS = /"(xp|streak|quests?|badges?|mascot|goal|weekly|strip|freezes?)[A-Za-z]*"/i;

/**
 * The integration test of the game screens, against the real database: a learner with attempts
 * and finished sessions gets the data of Today and Profile with the setting at full, calm and off.
 * With off the server sends no XP, streak, quest, badge or mascot data at all.
 */
describe('the game screens', () => {
	let t: TestAuth;
	let deps: GameDeps;
	let ada: TestPerson;
	let bo: TestPerson;
	let courseId: string;

	const today = (person: TestPerson | null, now = TODAY) => {
		const at: GameDeps = { ...deps, now: () => new Date(now) };
		return eventFor(t, { person, path: '/' }).then((event) => loadToday(at, event));
	};
	const profile = (person: TestPerson | null) =>
		eventFor(t, { person, path: '/profile' }).then((event) =>
			loadProfileScreen({ ...deps, now: () => new Date(TODAY) }, event)
		);

	beforeAll(async () => {
		t = await createTestAuth();
		deps = { db: t.database.db };
		ada = await createPerson(t, { name: 'Ada' });
		bo = await createPerson(t, { name: 'Bo' });
		const db = t.database.db;

		const course = await createCourseWithOwner(db, {
			ownerId: ada.id,
			title: 'Linear algebra',
			subject: '',
			locale: 'en',
			examDate: null
		});
		courseId = course.id;
		await setCourseStatus(db, courseId, 'active');

		const items: string[] = [];
		for (let s = 0; s < 2; s++) {
			const skill = await createSkill(db, { courseId, slug: `skill-${s}`, name: `Skill ${s}` });
			const template = await createItemTemplate(db, {
				courseId,
				answerType: 'choice',
				promptTemplateMd: 'Is it?',
				skills: [{ skillId: skill.id, role: 'primary' }]
			});
			for (let v = 0; v < 8; v++) {
				const made = await createItem(db, {
					templateId: template.id,
					variantKey: `s${s}v${v}`,
					promptMd: 'Is it?',
					expected: { schema_version: 1, correct: ['yes'] },
					checkerSpec: { schema_version: 1, primitive: 'key' },
					choices: {
						schema_version: 1,
						options: [
							{ id: 'yes', text_md: 'Yes' },
							{ id: 'no', text_md: 'No' }
						]
					},
					status: 'active'
				});
				items.push(made.id);
			}
		}

		// Four days of checks, each a finished session, the last one the day before today.
		let next = 0;
		for (let back = 4; back >= 1; back--) {
			const at = new Date(TODAY - back * DAY);
			const [session] = await db
				.insert(schema.studySession)
				.values({
					userId: ada.id,
					courseId,
					mode: 'check',
					startedAt: at,
					endedAt: new Date(at.getTime() + 600_000),
					finishedAt: new Date(at.getTime() + 600_000)
				})
				.returning();
			for (let n = 0; n < 4; n++) {
				await db.insert(schema.attempt).values({
					userId: ada.id,
					courseId,
					itemId: items[next++],
					studySessionId: session.id,
					mode: 'check',
					answer: { schema_version: 1, choice: 'yes' },
					modality: 'choice',
					confidence: 3,
					outcome: back === 2 && n === 0 ? 'incorrect' : 'correct',
					outcomeSource: 'key',
					submittedAt: new Date(at.getTime() + n * 60_000),
					policyVersion: 1
				});
			}
		}
		await rebuildSkillStates(db, { userId: ada.id, courseId });
		await rebuildGame(db, ada.id, { facts: { due: new Set(), introducible: new Set() } });
	}, 120_000);
	afterAll(() => t.cleanup());

	it('gives the learner counters, quests and badges at full, and the same at calm', async () => {
		await setGameMode(deps.db, ada.id, 'full');
		const full = await today(ada);
		expect(full.setting.mode).toBe('full');
		expect(full.game).not.toBeNull();
		expect(full.game!.xp.total).toBeGreaterThan(0);
		expect(full.game!.streak.best).toBeGreaterThan(0);
		expect(full.courses.map((course) => course.id)).toEqual([courseId]);

		const fullProfile = await profile(ada);
		expect(fullProfile.game!.badges.length).toBe(9);
		expect(fullProfile.game!.badges.find((b) => b.kind === 'first_session')!.tier).toBe(1);
		expect(fullProfile.game!.strip).toHaveLength(7);
		expect(fullProfile.game!.strip.at(-1)!.day).toBe('2026-03-10');

		await setGameMode(deps.db, ada.id, 'calm');
		const calm = await today(ada);
		expect(calm.setting.mode).toBe('calm');
		expect(calm.game).toEqual({ ...full.game });
		expect((await profile(ada)).game).toEqual(fullProfile.game);
	});

	it('gives nothing of the game layer with the setting at off, in Today and in the profile', async () => {
		await setGameMode(deps.db, ada.id, 'off');
		const off = await today(ada);
		expect(off.setting.mode).toBe('off');
		expect(off.game).toBeNull();
		// The forecast stays: it is what the plain line says.
		expect(off.courses).toHaveLength(1);
		expect(JSON.stringify(off)).not.toMatch(GAME_KEYS);

		const offProfile = await profile(ada);
		expect(offProfile.setting.mode).toBe('off');
		expect(offProfile.game).toBeNull();
		expect(JSON.stringify(offProfile)).not.toMatch(GAME_KEYS);
		// The layout still knows the setting, so that every screen can follow it.
		expect(await loadSetting(deps, { locals: { user: { id: ada.id } } } as never)).toEqual({
			mode: 'off',
			sound: false
		});
	});

	it('forecasts what comes back: checks due later, minutes and skills', async () => {
		await setGameMode(deps.db, ada.id, 'full');
		const later = await today(ada, TODAY + 60 * DAY);
		expect(later.totals.dueCount).toBeGreaterThan(0);
		expect(later.totals.dueMinutes).toBeGreaterThan(0);
		expect(later.primaryCourseId).toBe(courseId);
		// With checks due the day is not a rest day.
		expect(later.game!.goal.rest).toBe(false);
	});

	it('sends a person who is not signed in to sign in, everywhere', async () => {
		for (const run of [
			() => today(null),
			() => profile(null),
			async () =>
				loadGameSettings(deps, await eventFor(t, { person: null, path: '/settings/game' })),
			async () =>
				saveGameModeAction(
					deps,
					await eventFor(t, { person: null, path: '/profile', form: { mode: 'off' } })
				),
			async () =>
				saveGameSettingsAction(
					deps,
					await eventFor(t, { person: null, path: '/settings/game', form: { mode: 'off' } })
				)
		]) {
			const thrown = await thrownBy(async () => {
				await run();
			});
			expect(isRedirect(thrown)).toBe(true);
		}
	});

	it('shows a second person nothing of the first, and changes only their own setting', async () => {
		await setGameMode(deps.db, ada.id, 'full');
		const own = await today(bo);
		expect(own.courses).toEqual([]);
		expect(own.game!.xp).toEqual({ week: 0, total: 0 });
		expect(own.game!.streak.days).toBe(0);
		const theirProfile = await profile(bo);
		expect(theirProfile.person.name).toBe('Bo');
		expect(theirProfile.game!.badges.every((badge) => badge.tier === 0)).toBe(true);
		expect(JSON.stringify(theirProfile)).not.toContain(ada.id);

		const saved = await saveGameModeAction(
			deps,
			await eventFor(t, { person: bo, path: '/profile', form: { mode: 'off' } })
		);
		expect(saved).toEqual({ saved: true });
		expect((await today(bo)).setting.mode).toBe('off');
		expect((await today(ada)).setting.mode).toBe('full');
	});

	it('saves the mode and the sound, and refuses what is not a setting', async () => {
		const ok = await saveGameSettingsAction(
			deps,
			await eventFor(t, {
				person: ada,
				path: '/settings/game',
				form: { mode: 'calm', sound: 'on' }
			})
		);
		expect(ok).toEqual({ saved: true });
		expect(
			await loadGameSettings(deps, await eventFor(t, { person: ada, path: '/settings/game' }))
		).toEqual({
			setting: { mode: 'calm', sound: true }
		});
		// A form without the sound box switches sound off again; sound is off unless it is sent.
		await saveGameSettingsAction(
			deps,
			await eventFor(t, { person: ada, path: '/settings/game', form: { mode: 'calm' } })
		);
		expect((await loadSetting(deps, { locals: { user: { id: ada.id } } } as never)).sound).toBe(
			false
		);

		for (const mode of ['loud', '', 'FULL']) {
			const refused = await saveGameSettingsAction(
				deps,
				await eventFor(t, { person: ada, path: '/settings/game', form: { mode } })
			);
			expect(refused).toMatchObject({ status: 400 });
		}
		expect((await loadSetting(deps, { locals: { user: { id: ada.id } } } as never)).mode).toBe(
			'calm'
		);
		await setSoundEffects(deps.db, ada.id, false);
	});
});
