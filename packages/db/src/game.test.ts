import { addDays, seededRandom, type DayFacts } from '@teach/core';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCourse } from './queries/course';
import { violatedConstraint } from './queries/errors';
import {
	applyFinishedSession,
	getGameState,
	listBadges,
	listXpEvents,
	rebuildGame,
	recordResolvedAttempt,
	refreshBadges,
	setGameMode,
	setSoundEffects
} from './queries/game';
import { createItem } from './queries/item';
import { createItemTemplate } from './queries/item-template';
import { createSkill } from './queries/skill';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const DAY = 86_400_000;
const MINUTE = 60_000;
const T0 = Date.UTC(2026, 0, 5);
const START = '2026-01-05';
const DAYS = 36;

/**
 * The integration test of the game layer: a month of a learner's attempts is written to the real
 * database, counted one by one the way the app counts them, and then rebuilt from the log. Both
 * must leave the same XP events, XP total, streak and quest progress.
 */
describe('game tables', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let userId: string;
	let courseId: string;
	const sessionIds: string[] = [];
	const attemptIds: string[] = [];
	let facts: DayFacts;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const [person] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org', timeZone: 'Europe/Berlin' })
			.returning();
		userId = person!.id;
		const course = await createCourse(db, { ownerId: userId, title: 'Linear algebra' });
		courseId = course.id;

		const items: string[] = [];
		for (let s = 0; s < 3; s++) {
			const skill = await createSkill(db, { courseId, slug: `skill-${s}`, name: `Skill ${s}` });
			const template = await createItemTemplate(db, {
				courseId,
				answerType: 'choice',
				promptTemplateMd: 'Is it?',
				skills: [{ skillId: skill.id, role: 'primary' }]
			});
			for (let v = 0; v < 30; v++) {
				const item = await createItem(db, {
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
					}
				});
				items.push(item.id);
			}
		}

		const random = seededRandom(2026);
		const pick = (count: number) => {
			const pool = [...items];
			const chosen: string[] = [];
			while (chosen.length < count)
				chosen.push(pool.splice(Math.floor(random.next() * pool.length), 1)[0]!);
			return chosen;
		};
		const due = new Set<string>();
		const introducible = new Set<string>();
		let minuteOfDay = 0;
		const write = async (
			mode: 'check' | 'practice' | 'diagnose' | 'introduce' | 'mock',
			itemIds: string[],
			day: number,
			sessionId: string | null,
			startMinute: number
		) => {
			let last = new Date(T0 + day * DAY);
			for (const [index, itemId] of itemIds.entries()) {
				last = new Date(T0 + day * DAY + (startMinute + index) * MINUTE);
				const correct = random.next() < 0.65;
				const [row] = await db
					.insert(schema.attempt)
					.values({
						userId,
						courseId,
						itemId,
						studySessionId: sessionId,
						mode,
						answer: { schema_version: 1, choice: 'yes' },
						modality: 'choice',
						confidence: 1 + Math.floor(random.next() * 4),
						outcome: correct ? 'correct' : 'incorrect',
						outcomeSource: 'key',
						submittedAt: last,
						policyVersion: 1
					})
					.returning({ id: schema.attempt.id });
				attemptIds.push(row!.id);
			}
			return last;
		};
		const session = async (
			mode: 'check' | 'practice' | 'diagnose' | 'introduce' | 'mock',
			count: number,
			day: number,
			startMinute: number,
			finish: boolean
		) => {
			const [row] = await db
				.insert(schema.studySession)
				.values({
					userId,
					courseId,
					mode,
					startedAt: new Date(T0 + day * DAY + startMinute * MINUTE)
				})
				.returning();
			const last = await write(mode, pick(count), day, row!.id, startMinute);
			await db
				.update(schema.studySession)
				.set({ endedAt: last, finishedAt: finish ? new Date(last.getTime() + MINUTE) : null })
				.where(eq(schema.studySession.id, row!.id));
			if (finish) sessionIds.push(row!.id);
		};

		for (let day = 0; day < DAYS; day++) {
			const label = addDays(START, day);
			if (random.next() < 0.6) due.add(label);
			if (day % 5 === 1) introducible.add(label);
			minuteOfDay = 8 * 60;
			// A break of nine days, so that a skill is left alone for longer than the gap bonus needs.
			if (day >= 9 && day <= 17) continue;
			if (day === 0) await session('diagnose', 3, day, minuteOfDay, true);
			if (day === 3) await session('introduce', 2, day, minuteOfDay, true);
			if (day === 20) await session('mock', 4, day, minuteOfDay, true);
			if (random.next() < 0.7)
				await session(
					'check',
					3 + Math.floor(random.next() * 2),
					day,
					minuteOfDay + 10,
					random.next() < 0.85
				);
			const practice = Math.floor(random.next() * 14);
			if (practice > 0)
				await write(
					'practice',
					pick(practice).slice(0, Math.min(practice, items.length)),
					day,
					null,
					minuteOfDay + 60
				);
			// Late in the evening UTC: already the next day in Berlin.
			if (random.next() < 0.2) await write('check', pick(1), day, null, 23 * 60 + 30);
		}
		facts = { due, introducible };
	});
	afterAll(() => database.drop());

	async function snapshot() {
		const events = (await listXpEvents(db, userId, 10_000))
			.map((e) => `${e.kind}|${e.sourceKey}|${e.xp}|${e.localDay}|${e.courseId ?? '-'}`)
			.sort();
		const state = await getGameState(db, userId);
		const { updatedAt: _ignored, ...rest } = state ?? ({} as Record<string, unknown>);
		void _ignored;
		return { events, state: rest };
	}

	/** Counts the log the way the app does: each attempt as it resolves, each session as it finishes. */
	async function replayIncrementally() {
		const attempts = await db
			.select({
				id: schema.attempt.id,
				day: sql<string>`(${schema.attempt.submittedAt} at time zone 'Europe/Berlin')::date::text`
			})
			.from(schema.attempt)
			.orderBy(schema.attempt.submittedAt, schema.attempt.id);
		const sessions = await db
			.select({ id: schema.studySession.id, finishedAt: schema.studySession.finishedAt })
			.from(schema.studySession)
			.where(sql`${schema.studySession.finishedAt} is not null`)
			.orderBy(schema.studySession.finishedAt);
		const berlinDay = (d: Date) =>
			new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(d);
		const days = [
			...new Set([...attempts.map((a) => a.day), ...sessions.map((s) => berlinDay(s.finishedAt!))])
		].sort();
		for (const day of days) {
			for (const a of attempts.filter((x) => x.day === day))
				await recordResolvedAttempt(db, a.id, facts);
			for (const s of sessions.filter((x) => berlinDay(x.finishedAt!) === day)) {
				await applyFinishedSession(db, s.id, facts);
			}
		}
	}

	it('gives the same XP events, XP, streak and quest progress incrementally and by rebuild', async () => {
		await replayIncrementally();
		const incremental = await snapshot();
		expect(incremental.state).toMatchObject({ userId });
		expect(incremental.events.length).toBeGreaterThan(50);
		expect(incremental.events.some((e) => e.startsWith('quest|'))).toBe(true);
		expect(incremental.events.some((e) => e.startsWith('gap|'))).toBe(true);
		expect((incremental.state as { streakBest: number }).streakBest).toBeGreaterThan(2);

		// Counting everything a second time changes nothing.
		await replayIncrementally();
		expect(await snapshot()).toEqual(incremental);

		const rebuilt = await rebuildGame(db, userId, { facts });
		expect(rebuilt.events.length).toBe(incremental.events.length);
		expect(await snapshot()).toEqual(incremental);
	}, 240_000);

	it('rebuilds the same rows from empty game tables', async () => {
		const before = await snapshot();
		await db.delete(schema.xpEvent).where(eq(schema.xpEvent.userId, userId));
		await db.delete(schema.gameState).where(eq(schema.gameState.userId, userId));
		await rebuildGame(db, userId, { facts });
		expect(await snapshot()).toEqual(before);
	});

	it('never changes the log: attempts, verdicts and sessions are the same with the game tables empty or filled', async () => {
		const log = async () =>
			JSON.stringify([
				await db.select().from(schema.attempt).orderBy(schema.attempt.id),
				await db.select().from(schema.studySession).orderBy(schema.studySession.id),
				await db.select().from(schema.verdict).orderBy(schema.verdict.id)
			]);
		const filled = await log();
		await db.delete(schema.xpEvent).where(eq(schema.xpEvent.userId, userId));
		await db.delete(schema.gameState).where(eq(schema.gameState.userId, userId));
		await db.delete(schema.badgeAward).where(eq(schema.badgeAward.userId, userId));
		expect(await log()).toBe(filled);
		await rebuildGame(db, userId, { facts });
		expect(await log()).toBe(filled);
	});

	it('keeps an awarded badge when the rebuild would not award it again', async () => {
		await refreshBadges(db, userId, { facts });
		const awarded = await listBadges(db, userId);
		expect(awarded.map((b) => b.badge)).toEqual(
			expect.arrayContaining(['first_session', 'starting_point'])
		);
		expect(awarded.every((b) => b.evidence.schema_version === 1)).toBe(true);
		await db.insert(schema.badgeAward).values({
			userId,
			badge: 'steady',
			tier: 3,
			evidence: { schema_version: 1, note: 'kept after a policy change' }
		});
		await rebuildGame(db, userId, { facts });
		const after = await listBadges(db, userId);
		expect(after.length).toBe(awarded.length + 1);
		expect(after.some((b) => b.badge === 'steady' && b.tier === 3)).toBe(true);
		const again = await refreshBadges(db, userId, { facts });
		expect(again.length).toBe(after.length);
	});

	it('refuses an XP event that would remove XP, and a second badge of the same tier', async () => {
		const event = {
			userId,
			kind: 'task' as const,
			localDay: START,
			sourceKey: 'x',
			policyVersion: 1
		};
		expect(
			violatedConstraint(
				await db
					.insert(schema.xpEvent)
					.values({ ...event, xp: -5 })
					.catch((e: unknown) => e)
			)
		).toBe('xp_event_positive');
		expect(
			violatedConstraint(
				await db
					.insert(schema.xpEvent)
					.values({ ...event, xp: 0 })
					.catch((e: unknown) => e)
			)
		).toBe('xp_event_positive');
		expect(
			violatedConstraint(
				await db
					.insert(schema.badgeAward)
					.values({ userId, badge: 'steady', tier: 3, evidence: { schema_version: 1 } })
					.catch((e: unknown) => e)
			)
		).toBe('badge_award_unique');
	});

	it('stores the game mode and the sound setting of a person', async () => {
		const read = async () => {
			const [row] = await db
				.select({ mode: schema.user.gameMode, sound: schema.user.soundEffects })
				.from(schema.user)
				.where(eq(schema.user.id, userId));
			return row;
		};
		expect(await read()).toEqual({ mode: 'full', sound: false });
		await setGameMode(db, userId, 'calm');
		await setSoundEffects(db, userId, true);
		expect(await read()).toEqual({ mode: 'calm', sound: true });
		await setGameMode(db, userId, 'off');
		expect((await read())?.mode).toBe('off');
		await expect(
			db.execute(sql`update "user" set game_mode = 'loud' where id = ${userId}`)
		).rejects.toThrow();
	});
});
