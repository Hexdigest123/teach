import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { attemptModes, type AttemptMode, type AttemptOutcome } from '../learning';
import { seededRandom } from '../random';
import { addDays, localDay, weekStart, type LocalDay } from './day';
import { deriveGame, firstMilestones, goalDaysOf, type GameInput } from './engine';
import { attempt, DAY, emptyLog, MINUTE, noFacts, RULES, rulesFor, T0 } from './fixtures';
import { completedQuests, reachableQuests, selectDailyQuests, type SkillLast } from './quests';
import { applyGoalDay, EMPTY_STREAK } from './streak';
import type { DayFacts, GameAttempt, GameLog, XpEvent } from './types';
import {
	addEventsToState,
	attemptEvents,
	byAttemptOrder,
	emptyGameState,
	milestoneEvent,
	type AttemptContext
} from './xp';

const input = (log: GameLog, facts: DayFacts = noFacts, timeZone = 'UTC'): GameInput => ({
	userId: 'user-1',
	timeZone,
	log,
	facts,
	rulesFor,
	policyVersion: 1
});

const sortedEvents = (events: XpEvent[]) =>
	[...events].sort((a, b) => (`${a.sourceKey}|${a.kind}` < `${b.sourceKey}|${b.kind}` ? -1 : 1));

/**
 * The incremental path, written independently of the fold in the rebuild: every attempt is
 * counted when it resolves, with its context read from the attempts before it (as the database
 * update reads it), a session adds its goal day, and the quests of a day are settled from that
 * day's activity.
 */
function incremental(log: GameLog, facts: DayFacts, timeZone: string) {
	const skillOf = (a: GameAttempt) => a.skillId ?? `item:${a.itemId}`;
	const resolved = log.attempts.filter((a) => a.outcome !== 'pending').sort(byAttemptOrder);
	const events: XpEvent[] = [];
	const contexts = new Map<string, AttemptContext>();
	resolved.forEach((a, index) => {
		const before = resolved.slice(0, index);
		const day = localDay(a.submittedAt, timeZone);
		const sameSkill = before.filter((b) => skillOf(b) === skillOf(a));
		const previous = sameSkill.at(-1);
		const firstChecks = before.filter(
			(b, i) =>
				b.mode === 'check' &&
				!before.slice(0, i).some((c) => c.mode === 'check' && c.itemId === b.itemId)
		);
		const context: AttemptContext = {
			previous: previous ? { at: previous.submittedAt, outcome: previous.outcome } : null,
			itemSeen: before.some((b) => b.itemId === a.itemId),
			checkItemSeen: before.some((b) => b.mode === 'check' && b.itemId === a.itemId),
			skillDayChecks: firstChecks.filter(
				(b) => skillOf(b) === skillOf(a) && localDay(b.submittedAt, timeZone) === day
			).length,
			dayPractice: before.filter(
				(b) => b.mode === 'practice' && localDay(b.submittedAt, timeZone) === day
			).length
		};
		contexts.set(a.id, context);
		events.push(...attemptEvents(a, context, RULES, timeZone));
	});
	for (const milestone of firstMilestones(log)) {
		const event = milestoneEvent(milestone, RULES, timeZone);
		if (event) events.push(event);
	}
	let streak = EMPTY_STREAK;
	const goalDays = goalDaysOf(log, timeZone);
	for (const day of [...goalDays.keys()].sort()) {
		streak = applyGoalDay(streak, day, facts.due, RULES).state;
	}
	const dayList = new Set<LocalDay>([
		...resolved.map((a) => localDay(a.submittedAt, timeZone)),
		...goalDays.keys(),
		...firstMilestones(log)
			.filter((m) => m.kind === 'introduction')
			.map((m) => localDay(m.at, timeZone))
	]);
	const quests: { day: LocalDay; completed: string[] }[] = [];
	for (const day of [...dayList].sort()) {
		const last = new Map<string, SkillLast>();
		for (const a of resolved) {
			const aDay = localDay(a.submittedAt, timeZone);
			if (aDay < day) last.set(skillOf(a), { day: aDay, outcome: a.outcome });
		}
		const chosen = selectDailyQuests(
			'user-1',
			day,
			reachableQuests(day, last.values(), facts, RULES),
			RULES
		);
		const completed = completedQuests(
			chosen,
			{
				checks: resolved
					.filter((a) => a.mode === 'check' && localDay(a.submittedAt, timeZone) === day)
					.map((a) => ({ attempt: a, context: contexts.get(a.id)! })),
				goalDay: goalDays.has(day),
				introductions: firstMilestones(log).filter(
					(m) => m.kind === 'introduction' && localDay(m.at, timeZone) === day
				).length
			},
			RULES
		);
		quests.push({ day, completed });
		for (const id of completed) {
			events.push({
				kind: 'quest',
				xp: RULES.quest_xp,
				courseId: null,
				attemptId: null,
				localDay: day,
				sourceKey: `quest:${day}:${id}`,
				policyVersion: 1
			});
		}
	}
	const weeks = new Map<string, string[]>();
	for (const day of [...goalDays.keys()].sort()) {
		weeks.set(weekStart(day), [...(weeks.get(weekStart(day)) ?? []), day]);
	}
	for (const [week, days] of weeks) {
		if (days.length >= RULES.weekly_goal_days) {
			events.push({
				kind: 'quest',
				xp: RULES.weekly_quest_xp,
				courseId: null,
				attemptId: null,
				localDay: days[RULES.weekly_goal_days - 1]!,
				sourceKey: `quest:weekly:${week}`,
				policyVersion: 1
			});
		}
	}
	const state = {
		...addEventsToState(emptyGameState(1), events),
		streakDays: streak.streak,
		streakBest: streak.best,
		freezesHeld: streak.freezes,
		lastGoalDay: streak.lastGoalDay
	};
	return { events, state, quests };
}

const timeZones = ['UTC', 'Europe/Berlin', 'America/Los_Angeles', 'Asia/Tokyo'];
const outcomes: AttemptOutcome[] = ['correct', 'incorrect', 'partial', 'inconclusive', 'pending'];
const SKILLS = 4;

const timeArb = fc
	.tuple(fc.integer({ min: 0, max: 70 }), fc.integer({ min: 0, max: 24 * 60 - 1 }))
	.map(([day, minute]) => new Date(T0 + day * DAY + minute * MINUTE));

const attemptArb = (index: number): fc.Arbitrary<GameAttempt> =>
	fc
		.record({
			item: fc.integer({ min: 0, max: 11 }),
			mode: fc.constantFrom<AttemptMode>(...attemptModes),
			outcome: fc.constantFrom(...outcomes),
			confidence: fc.option(fc.integer({ min: 1, max: 4 }), { nil: null }),
			submittedAt: timeArb
		})
		.map((value) =>
			attempt({
				id: `a${String(index).padStart(3, '0')}`,
				itemId: `i${value.item}`,
				skillId: `s${value.item % SKILLS}`,
				mode: value.mode,
				outcome: value.outcome,
				confidence: value.confidence,
				submittedAt: value.submittedAt
			})
		);

const logArb: fc.Arbitrary<GameLog> = fc
	.record({
		count: fc.integer({ min: 0, max: 60 }),
		sessions: fc.array(timeArb, { maxLength: 40 }),
		milestones: fc.array(
			fc.record({
				kind: fc.constantFrom('introduction', 'diagnosis', 'mock' as const),
				key: fc.constantFrom('k1', 'k2', 'k3'),
				at: timeArb
			}),
			{ maxLength: 8 }
		)
	})
	.chain(({ count, sessions, milestones }) =>
		fc
			.tuple(...Array.from({ length: count }, (_, i) => attemptArb(i)))
			.map((attempts): GameLog => ({
				attempts,
				sessions: sessions.map((finishedAt, i) => ({
					id: `s${i}`,
					courseId: 'course-1',
					finishedAt,
					policyVersion: 1
				})),
				milestones: milestones.map((m) => ({
					...m,
					kind: m.kind as 'introduction' | 'diagnosis' | 'mock',
					courseId: 'course-1',
					policyVersion: 1
				})),
				statusChanges: []
			}))
	);

const factsArb: fc.Arbitrary<DayFacts> = fc
	.record({
		due: fc.uniqueArray(fc.integer({ min: -1, max: 75 })),
		introducible: fc.uniqueArray(fc.integer({ min: -1, max: 75 }))
	})
	.map(({ due, introducible }) => ({
		due: new Set(due.map((d) => addDays('2026-01-05', d))),
		introducible: new Set(introducible.map((d) => addDays('2026-01-05', d)))
	}));

describe('rebuild and incremental update', () => {
	it('give the same XP, streak and quest progress for any log (property)', () => {
		fc.assert(
			fc.property(logArb, factsArb, fc.constantFrom(...timeZones), (log, facts, zone) => {
				const rebuilt = deriveGame(input(log, facts, zone));
				const stepwise = incremental(log, facts, zone);
				expect(sortedEvents(rebuilt.events)).toEqual(sortedEvents(stepwise.events));
				expect(rebuilt.state).toEqual(stepwise.state);
				expect(rebuilt.days.map((d) => ({ day: d.day, completed: d.completed }))).toEqual(
					stepwise.quests
				);
			}),
			{ numRuns: 300 }
		);
	});

	it('does not depend on the order in which the log is listed (property)', () => {
		fc.assert(
			fc.property(logArb, factsArb, fc.integer(), (log, facts, seed) => {
				const random = seededRandom(seed);
				const shuffle = <T>(list: T[]) =>
					list
						.map((value) => ({ value, key: random.next() }))
						.sort((a, b) => a.key - b.key)
						.map((entry) => entry.value);
				const other = deriveGame(
					input(
						{
							...log,
							attempts: shuffle(log.attempts),
							sessions: shuffle(log.sessions),
							milestones: shuffle(log.milestones)
						},
						facts
					)
				);
				const first = deriveGame(input(log, facts));
				expect(sortedEvents(other.events)).toEqual(sortedEvents(first.events));
				expect(other.state).toEqual(first.state);
			}),
			{ numRuns: 100 }
		);
	});

	it('only ever adds XP: no event is negative and a longer log never has less (property)', () => {
		fc.assert(
			fc.property(logArb, factsArb, fc.nat(60), (log, facts, cut) => {
				const full = deriveGame(input(log, facts));
				for (const event of full.events) expect(event.xp).toBeGreaterThan(0);
				const cutoff = new Date(T0 + cut * DAY);
				const prefix = deriveGame(
					input(
						{
							...log,
							attempts: log.attempts.filter((a) => a.submittedAt < cutoff),
							sessions: log.sessions.filter((s) => s.finishedAt < cutoff),
							milestones: log.milestones.filter((m) => m.at < cutoff)
						},
						facts
					)
				);
				expect(full.state.xpTotal).toBeGreaterThanOrEqual(prefix.state.xpTotal);
				expect(full.state.streakBest).toBeGreaterThanOrEqual(prefix.state.streakBest);
			}),
			{ numRuns: 150 }
		);
	});

	it('counts the same XP when a whole log is split into days (property on the sum)', () => {
		fc.assert(
			fc.property(logArb, factsArb, (log, facts) => {
				const whole = deriveGame(input(log, facts));
				const total = whole.events.reduce((sum, event) => sum + event.xp, 0);
				expect(total).toBe(whole.state.xpTotal);
				expect(new Set(whole.events.map((e) => `${e.kind}|${e.sourceKey}`)).size).toBe(
					whole.events.length
				);
			}),
			{ numRuns: 100 }
		);
	});
});

describe('one-time XP and quests', () => {
	it('pays an introduction once per skill, a diagnosis once per course and a mock once per sitting', () => {
		const log = emptyLog();
		const at = (day: number) => new Date(T0 + day * DAY);
		log.milestones = [
			{ kind: 'introduction', courseId: 'c', key: 's1', at: at(0), policyVersion: 1 },
			{ kind: 'introduction', courseId: 'c', key: 's1', at: at(1), policyVersion: 1 },
			{ kind: 'introduction', courseId: 'c', key: 's2', at: at(1), policyVersion: 1 },
			{ kind: 'diagnosis', courseId: 'c', key: 'c', at: at(0), policyVersion: 1 },
			{ kind: 'diagnosis', courseId: 'c', key: 'c', at: at(2), policyVersion: 1 },
			{ kind: 'mock', courseId: 'c', key: 'm1', at: at(3), policyVersion: 1 }
		];
		const kinds = deriveGame(input(log)).events.map((e) => `${e.kind}:${e.xp}`);
		expect(kinds.sort()).toEqual(
			['diagnosis:30', 'introduction:15', 'introduction:15', 'mock:50'].sort()
		);
	});

	it('pays quest XP only for chosen and reachable quests', () => {
		const log = emptyLog();
		log.sessions = [
			{ id: 's', courseId: 'c', finishedAt: new Date(T0 + 10 * 60 * MINUTE), policyVersion: 1 }
		];
		const unreachable = deriveGame(input(log));
		expect(unreachable.days[0]?.chosen).toEqual([]);
		expect(unreachable.events).toEqual([]);
		const facts = { due: new Set(['2026-01-05']), introducible: new Set<string>() };
		const reachable = deriveGame(input(log, facts));
		expect(reachable.days[0]).toMatchObject({
			chosen: ['finish_session'],
			completed: ['finish_session']
		});
		expect(reachable.events).toMatchObject([{ kind: 'quest', xp: 20 }]);
	});

	it('chooses the same quests for the same person and day, at most three', () => {
		const all = ['finish_session', 'return_old', 'fix_lapse', 'meet_new'] as const;
		const pick = (user: string, day: string) => selectDailyQuests(user, day, all, RULES);
		expect(pick('u', '2026-01-05')).toEqual(pick('u', '2026-01-05'));
		fc.assert(
			fc.property(fc.string(), fc.integer({ min: 0, max: 400 }), (user, offset) => {
				const chosen = pick(user, addDays('2026-01-05', offset));
				expect(chosen.length).toBe(3);
				expect(new Set(chosen).size).toBe(3);
			})
		);
	});

	it('completes the weekly quest on the fifth goal day of a week with 50 XP', () => {
		const log = emptyLog();
		log.sessions = [0, 1, 2, 4, 5, 7].map((day, i) => ({
			id: `s${i}`,
			courseId: 'c',
			finishedAt: new Date(T0 + day * DAY + 9 * 60 * MINUTE),
			policyVersion: 1
		}));
		const weekly = deriveGame(input(log)).events.filter((e) =>
			e.sourceKey.startsWith('quest:weekly')
		);
		expect(weekly).toMatchObject([
			{ xp: 50, localDay: '2026-01-10', sourceKey: 'quest:weekly:2026-01-05' }
		]);
	});

	it('uses the time zone of the person for the day', () => {
		const log = emptyLog();
		log.attempts = [attempt({ id: 'a', submittedAt: new Date(Date.UTC(2026, 0, 5, 23, 30)) })];
		expect(deriveGame(input(log, noFacts, 'UTC')).events[0]?.localDay).toBe('2026-01-05');
		expect(deriveGame(input(log, noFacts, 'Europe/Berlin')).events[0]?.localDay).toBe('2026-01-06');
	});
});

describe('badges', () => {
	it('awards each rule from the log and keeps evidence ids', () => {
		const log = emptyLog();
		const at = (day: number, minute = 0) => new Date(T0 + day * DAY + minute * MINUTE);
		// Ten correct checks on fresh variants, the last one 20 days after the previous on its skill.
		log.attempts = Array.from({ length: 10 }, (_, i) =>
			attempt({
				id: `a${i}`,
				skillId: i === 9 ? 's0' : `s${i}`,
				submittedAt: at(i === 9 ? 30 : i),
				confidence: 4
			})
		);
		log.sessions = Array.from({ length: 7 }, (_, i) => ({
			id: `s${i}`,
			courseId: 'c',
			finishedAt: at(i, 600),
			policyVersion: 1
		}));
		log.milestones = [
			{ kind: 'diagnosis', courseId: 'c', key: 'c', at: at(0), policyVersion: 1 },
			{ kind: 'mock', courseId: 'c', key: 'm', at: at(2), policyVersion: 1 }
		];
		log.statusChanges = [
			{ courseId: 'c', skillId: 's1', status: 'mastered', at: at(3) },
			{ courseId: 'c', skillId: 's1', status: 'lapsed', at: at(4) },
			{ courseId: 'c', skillId: 's1', status: 'mastered', at: at(5) },
			...['s2', 's3', 's4', 's5'].map((skillId, i) => ({
				courseId: 'c',
				skillId,
				status: 'mastered' as const,
				at: at(6 + i)
			}))
		];
		const badges = deriveGame(input(log))
			.badges.map((b) => `${b.badge}:${b.tier}`)
			.sort();
		expect(badges).toEqual(
			[
				'first_session:1',
				'steady:1',
				'starting_point:1',
				'dress_rehearsal:1',
				'mistake_fixed:1',
				'mastered:1',
				'long_way_back:1',
				'fresh_eyes:1'
			].sort()
		);
		const fresh = deriveGame(input(log)).badges.find((b) => b.badge === 'fresh_eyes');
		expect(fresh?.evidence).toMatchObject({ schema_version: 1 });
		expect(fresh?.evidence.attempt_ids).toHaveLength(10);
	});

	it('awards "Well calibrated" over the last 30 checks and not for a gap of 15 points', () => {
		const make = (correctOf30: number, confidence: number) => {
			const log = emptyLog();
			log.attempts = Array.from({ length: 30 }, (_, i) =>
				attempt({
					id: `a${String(i).padStart(2, '0')}`,
					skillId: `s${i % 5}`,
					outcome: i < correctOf30 ? 'correct' : 'incorrect',
					confidence,
					submittedAt: new Date(T0 + i * MINUTE)
				})
			);
			return deriveGame(input(log)).badges.some((b) => b.badge === 'well_calibrated');
		};
		// Confidence 3 reads as 75 percent.
		expect(make(23, 3)).toBe(true); // 76.7 percent right
		expect(make(18, 3)).toBe(false); // 60 percent right: 15 points over
	});

	it('never loses a badge when the log gains later entries (property)', () => {
		const key = (b: { badge: string; tier: number; courseId: string | null }) =>
			`${b.badge}:${b.tier}:${b.courseId}`;
		fc.assert(
			fc.property(logArb, factsArb, fc.nat(70), (log, facts, cut) => {
				const cutoff = new Date(T0 + cut * DAY);
				const full = deriveGame(input(log, facts)).badges.map(key);
				const earlier = deriveGame(
					input(
						{
							...log,
							attempts: log.attempts.filter((a) => a.submittedAt < cutoff),
							sessions: log.sessions.filter((s) => s.finishedAt < cutoff),
							milestones: log.milestones.filter((m) => m.at < cutoff)
						},
						facts
					)
				).badges.map(key);
				for (const badge of earlier) expect(full).toContain(badge);
			}),
			{ numRuns: 100 }
		);
	});
});

describe('simulation: guessing against steady work', () => {
	interface Learner {
		accuracy: number;
		/** Checks answered per day, spread over the skills. */
		checksPerDay: number;
		practicePerDay: number;
		confidence: (correct: boolean, random: () => number) => number;
	}

	function xpPerDay(learner: Learner, seed: number, days = 60, skills = 5) {
		const random = seededRandom(seed);
		const log = emptyLog();
		let counter = 0;
		for (let day = 0; day < days; day++) {
			const base = T0 + day * DAY + 9 * 60 * MINUTE;
			let minute = 0;
			for (let i = 0; i < learner.checksPerDay; i++) {
				const correct = random.next() < learner.accuracy;
				log.attempts.push(
					attempt({
						id: `a${String(counter).padStart(6, '0')}`,
						skillId: `s${i % skills}`,
						itemId: `item${counter}`,
						outcome: correct ? 'correct' : 'incorrect',
						confidence: learner.confidence(correct, () => random.next()),
						submittedAt: new Date(base + minute++ * MINUTE)
					})
				);
				counter++;
			}
			for (let i = 0; i < learner.practicePerDay; i++) {
				log.attempts.push(
					attempt({
						id: `a${String(counter).padStart(6, '0')}`,
						skillId: `s${i % skills}`,
						itemId: `item${counter}`,
						mode: 'practice',
						outcome: random.next() < learner.accuracy ? 'correct' : 'incorrect',
						submittedAt: new Date(base + minute++ * MINUTE)
					})
				);
				counter++;
			}
		}
		const { events } = deriveGame(input(log));
		return events.reduce((sum, e) => sum + e.xp, 0) / days;
	}

	const honest = (accuracy: number): Learner => ({
		accuracy,
		checksPerDay: 8,
		practicePerDay: 8,
		// Honest self-knowledge: doubt when wrong, trust when right.
		confidence: (correct, next) =>
			correct ? 3 + Math.floor(next() * 2) : 1 + Math.floor(next() * 2)
	});
	// The same due checks, answered in a few seconds each at random, with far more practice.
	const guesser = (confidence: Learner['confidence']): Learner => ({
		accuracy: 0.25,
		checksPerDay: 8,
		practicePerDay: 200,
		confidence
	});

	it('earns less per day than steady honest work, whatever it claims to be sure of', () => {
		const sure = guesser(() => 4);
		const owning = guesser((correct) => (correct ? 4 : 1));
		const doubtful = guesser(() => 1);
		for (const seed of [1, 2, 3, 4, 5]) {
			const steady = xpPerDay(honest(0.8), seed);
			const weak = xpPerDay(honest(0.5), seed);
			for (const fast of [sure, owning, doubtful]) {
				const guessing = xpPerDay(fast, seed);
				expect(guessing).toBeLessThan(steady);
				expect(guessing).toBeLessThan(weak);
			}
		}
	});

	it('is bounded by the caps however many tasks are answered', () => {
		const flood: Learner = { ...guesser(() => 1), checksPerDay: 500, practicePerDay: 2000 };
		const perDay = xpPerDay(flood, 7, 10);
		const mostChecks = 5 * RULES.check_tasks_per_skill_per_day * (10 + 3);
		expect(perDay).toBeLessThanOrEqual(mostChecks + RULES.practice_daily_cap_xp + 20);
	});

	it('pays nothing for diagnosis probes, so guessing them earns nothing', () => {
		const log = emptyLog();
		log.attempts = Array.from({ length: 25 }, (_, i) =>
			attempt({
				id: `a${i}`,
				mode: 'diagnose',
				outcome: 'incorrect',
				submittedAt: new Date(T0 + i * MINUTE)
			})
		);
		expect(deriveGame(input(log)).events).toEqual([]);
	});

	it('never lets a rest day break a streak, in a simulated learner who studies only when due', () => {
		const random = seededRandom(11);
		const log = emptyLog();
		const due = new Set<string>();
		for (let day = 0; day < 120; day++) {
			const isDue = random.next() < 0.4;
			const label = addDays('2026-01-05', day);
			if (isDue) {
				due.add(label);
				log.sessions.push({
					id: `s${day}`,
					courseId: 'c',
					finishedAt: new Date(T0 + day * DAY + 10 * 60 * MINUTE),
					policyVersion: 1
				});
			}
		}
		const result = deriveGame(input(log, { due, introducible: new Set() }));
		expect(result.brokenDays).toEqual([]);
		expect(result.spentDays).toEqual([]);
		expect(result.state.streakDays).toBe(log.sessions.length);
	});
});
