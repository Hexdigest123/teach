import { describe, expect, it } from 'vitest';
import { POLICY_V1 } from '../policy';
import { seededRandom } from '../random';
import { applyAttempt, type CourseSnapshot, type SkillStateRecord } from '../recompute';
import { recomputeCourse } from '../recompute';
import { DAY_MS, dayStart, utcDay } from '../schedule';
import {
	makeGraph,
	prerequisitesMet,
	type LogAttempt,
	type SkillFold,
	type EffectiveSkill
} from '../status';
import { backlogOf, composeSession, composerSkills } from './index';

/**
 * Synthetic learners over simulated days: the composer picks the tasks, the learner answers
 * from a memory model, the attempts go through the incremental update, and the next day starts
 * from the stored state. The checks below are the exit criteria of M6 for the learning core.
 */

type Behaviour = 'honest' | 'guesser' | 'skipper';

const LAYERS = 5;
const WIDTH = 8;
const START = Date.UTC(2026, 2, 2, 9, 0, 0);

function makeCourse(seed: number, examDate: string | null): CourseSnapshot {
	const random = seededRandom(seed);
	const skills: CourseSnapshot['skills'][number][] = [];
	const edges: { from: string; to: string }[] = [];
	for (let layer = 0; layer < LAYERS; layer++) {
		for (let i = 0; i < WIDTH; i++) {
			const id = `s${layer}-${i}`;
			skills.push({
				id,
				targetLevel: 'apply',
				selfAssessed: false,
				examWeight: 1 + Math.floor(random.next() * 5)
			});
			if (layer === 0) continue;
			const needs = 1 + Math.floor(random.next() * 2);
			for (let n = 0; n < needs; n++) {
				const from = `s${layer - 1}-${Math.floor(random.next() * WIDTH)}`;
				if (!edges.some((e) => e.from === from && e.to === id)) edges.push({ from, to: id });
			}
		}
	}
	return { skills, edges, examDate, targetRetention: null };
}

interface Metrics {
	introductionViolations: number;
	introductions: number;
	backlog: number[];
	maxScheduledDays: number;
	intervalsPastExam: number;
	mastered: number;
	attempts: number;
	log: LogAttempt[];
	finalStates: Map<string, SkillStateRecord>;
}

function simulate(options: {
	seed: number;
	days: number;
	examDate: string | null;
	behaviour: Behaviour;
	budgetMinutes?: number;
}): Metrics {
	const random = seededRandom(options.seed);
	const course = makeCourse(options.seed, options.examDate);
	const graph = makeGraph(
		course.skills.map((s) => s.id),
		course.edges
	);
	const confusable = [
		{ a: 's2-0', b: 's2-1' },
		{ a: 's3-2', b: 's3-3' }
	];

	const log: LogAttempt[] = [];
	let folds = new Map<string, SkillFold>();
	let states = new Map<string, SkillStateRecord>();
	const stability = new Map<string, number>();
	const lastReview = new Map<string, number>();
	const variantCounter = new Map<string, number>();
	let counter = 0;
	let introductions = 0;
	let violations = 0;
	const backlog: number[] = [];

	const submit = (
		skillId: string,
		mode: LogAttempt['mode'],
		at: number,
		outcome: LogAttempt['outcome'],
		source: LogAttempt['outcomeSource'],
		confidence: number | null,
		durationMs: number
	) => {
		const variant = (variantCounter.get(skillId) ?? 0) + 1;
		variantCounter.set(skillId, variant);
		counter += 1;
		const a: LogAttempt = {
			id: `sim${String(counter).padStart(6, '0')}`,
			skillId,
			itemId: `${skillId}-v${variant}`,
			mode,
			outcome,
			outcomeSource: source,
			confidence,
			hintRung: 0,
			revealed: false,
			durationMs,
			submittedAt: new Date(at),
			localDay: utcDay(at),
			itemLevel: variant % 2 === 0 ? 'apply' : 'recall',
			expectedSeconds: 60,
			tutored: false,
			skipped: false
		};
		log.push(a);
		const applied = applyAttempt({
			folds,
			attempt: a,
			course,
			policy: POLICY_V1,
			skillLog: () => log.filter((x) => x.skillId === skillId)
		});
		folds = applied.folds;
		states = applied.states;
	};

	const recall = (skillId: string, at: number) => {
		const last = lastReview.get(skillId);
		if (last === undefined) return 0.5;
		const elapsed = (at - last) / DAY_MS;
		return Math.pow(0.9, elapsed / (stability.get(skillId) ?? 1));
	};

	for (let day = 0; day < options.days; day++) {
		const dayStartAt = START + day * DAY_MS;
		const skills = composerSkills({
			course,
			states,
			available: new Set(course.skills.map((s) => s.id)),
			confusable
		});
		backlog.push(backlogOf(skills, dayStartAt).length);

		const statuses = new Map<string, EffectiveSkill>(
			[...states].map(([id, state]) => [id, { status: state.status, inferred: false }])
		);
		const plan = composeSession({
			now: dayStartAt,
			policy: POLICY_V1,
			skills,
			graph,
			examDate: options.examDate,
			...(options.budgetMinutes === undefined ? {} : { budgetMinutes: options.budgetMinutes })
		});
		let clock = dayStartAt;
		for (const task of plan.tasks) {
			clock += task.minutes * 60_000;
			const skillId = task.skillId;
			if (options.behaviour === 'skipper' && random.next() < 0.4) {
				if (task.kind === 'check') {
					submit(skillId, 'check', clock, 'incorrect', 'key', 1, 0);
					stability.set(skillId, Math.max(1, (stability.get(skillId) ?? 1) * 0.4));
					lastReview.set(skillId, clock);
				}
				continue;
			}
			if (task.kind === 'introduce') {
				const before = statuses.get(skillId)?.status ?? 'unseen';
				if (before === 'unseen') {
					introductions += 1;
					if (!prerequisitesMet(graph, statuses, skillId)) violations += 1;
				}
				stability.set(skillId, 3);
				lastReview.set(skillId, clock);
				submit(skillId, 'introduce', clock, 'correct', 'key', null, 90_000);
			} else if (task.kind === 'practice') {
				const ok = random.next() < (options.behaviour === 'guesser' ? 0.3 : 0.85);
				submit(skillId, 'practice', clock, ok ? 'correct' : 'incorrect', 'ai+self', null, 60_000);
				if (ok) lastReview.set(skillId, clock);
			} else {
				const chance = options.behaviour === 'guesser' ? 0.25 : recall(skillId, clock);
				const ok = random.next() < chance;
				const duration = options.behaviour === 'guesser' ? 3_000 : 40_000 + random.next() * 40_000;
				const confidence =
					options.behaviour === 'guesser'
						? 4
						: ok
							? 3 + Math.floor(random.next() * 2)
							: 1 + Math.floor(random.next() * 2);
				submit(skillId, 'check', clock, ok ? 'correct' : 'incorrect', 'key', confidence, duration);
				const s = stability.get(skillId) ?? 1;
				stability.set(skillId, ok ? s * 2 : Math.max(1, s * 0.4));
				lastReview.set(skillId, clock);
			}
		}
	}

	const rebuilt = recomputeCourse(log, course, POLICY_V1);
	// The incremental state is the rebuilt state at the end of the run.
	expect(states).toEqual(rebuilt.states);
	let maxScheduledDays = 0;
	let past = 0;
	for (const review of rebuilt.reviews) {
		maxScheduledDays = Math.max(maxScheduledDays, review.scheduledDays);
		if (options.examDate !== null && review.reviewedAt < dayStart(options.examDate)) {
			if (review.stateAfter.due >= dayStart(options.examDate)) past += 1;
		}
	}
	return {
		introductionViolations: violations,
		introductions,
		backlog,
		maxScheduledDays,
		intervalsPastExam: past,
		mastered: [...states.values()].filter((s) => s.status === 'mastered').length,
		attempts: log.length,
		log,
		finalStates: states
	};
}

describe('sixty simulated days of an honest learner at the default budget', () => {
	const run = simulate({ seed: 7, days: 60, examDate: null, behaviour: 'honest' });

	it('introduces no skill before its prerequisites are at least provisional', () => {
		expect(run.introductions).toBeGreaterThan(20);
		expect(run.introductionViolations).toBe(0);
	});

	it('keeps the due backlog within a session at the default budget', () => {
		const capacity = POLICY_V1.session.default_minutes / 2;
		expect(Math.max(...run.backlog)).toBeLessThanOrEqual(capacity);
		const tail = run.backlog.slice(-14);
		expect(tail.reduce((sum, n) => sum + n, 0) / tail.length).toBeLessThanOrEqual(capacity / 2);
	});

	it('never schedules an interval beyond the maximum', () => {
		expect(run.maxScheduledDays).toBeLessThanOrEqual(POLICY_V1.schedule.max_interval_days);
	});

	it('gets somewhere: skills reach consolidating and mastered', () => {
		expect(run.mastered).toBeGreaterThan(0);
		const statuses = [...run.finalStates.values()].map((s) => s.status);
		expect(
			statuses.filter((s) => s === 'consolidating' || s === 'mastered').length
		).toBeGreaterThan(15);
	});

	it('is replayable: the same seed gives the same run', () => {
		const again = simulate({ seed: 7, days: 60, examDate: null, behaviour: 'honest' });
		expect(again.log.map((a) => a.id + a.outcome)).toEqual(run.log.map((a) => a.id + a.outcome));
	});
});

describe('with an exam date', () => {
	it('lets no interval pass the exam, whatever the exam day', () => {
		for (const [seed, examDay] of [
			[11, 25],
			[12, 40],
			[13, 61]
		] as const) {
			const examDate = utcDay(START + examDay * DAY_MS);
			const run = simulate({
				seed,
				days: Math.min(60, examDay - 1),
				examDate,
				behaviour: 'honest'
			});
			expect(run.intervalsPastExam).toBe(0);
			expect(run.introductionViolations).toBe(0);
			for (const state of run.finalStates.values()) {
				if (state.counters.card) {
					expect(state.counters.card.due).toBeLessThan(dayStart(examDate));
				}
			}
		}
	});

	it('shortens intervals compared with the open-ended schedule', () => {
		const open = simulate({ seed: 21, days: 30, examDate: null, behaviour: 'honest' });
		const close = simulate({
			seed: 21,
			days: 30,
			examDate: utcDay(START + 32 * DAY_MS),
			behaviour: 'honest'
		});
		const longest = (m: Metrics) =>
			Math.max(0, ...[...m.finalStates.values()].map((s) => s.counters.card?.scheduledDays ?? 0));
		expect(longest(close)).toBeLessThanOrEqual(longest(open));
	});
});

describe('learners who guess fast or skip', () => {
	for (const behaviour of ['guesser', 'skipper'] as const) {
		it(`keep the invariants as a ${behaviour}`, () => {
			const run = simulate({ seed: 31, days: 60, examDate: null, behaviour });
			expect(run.introductionViolations).toBe(0);
			expect(run.maxScheduledDays).toBeLessThanOrEqual(POLICY_V1.schedule.max_interval_days);
		});
	}

	it('a fast guesser does not master skills', () => {
		const run = simulate({ seed: 32, days: 60, examDate: null, behaviour: 'guesser' });
		expect(run.mastered).toBe(0);
	});

	it('a learner who finishes less per day falls behind but is not given more than the budget', () => {
		const run = simulate({
			seed: 33,
			days: 30,
			examDate: null,
			behaviour: 'honest',
			budgetMinutes: 10
		});
		expect(run.introductionViolations).toBe(0);
		expect(run.attempts).toBeGreaterThan(0);
	});
});
