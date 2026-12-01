import { principleChoices, readWorkedSteps, type ServerItem } from '@teach/core';
import {
	findServerItem,
	findStudySession,
	listSkills,
	rebuildGameOf,
	rebuildSkillStates
} from '@teach/db';
import {
	enrollForSeed,
	ensureSeedLearner,
	moveLearnerDay,
	practicableSkills
} from '@teach/db/seeds';
import {
	advanceIntroduction,
	explainIntroStep,
	startIntroduction,
	submitIntroAnswer
} from '../diagnose/introduce.ts';
import { loadSessionSummary } from '../summary/service.ts';
import { startTodaySession } from '../study/compose.ts';
import { startPracticeSession } from '../study/practice.ts';
import { completeSession, loadStudyPage, submitAnswer, type StudyDeps } from '../study/service.ts';
import type { AttemptState } from '#lib/study/types.ts';

/**
 * Simulated learners for a seeded course: each simulated day runs through the real services of
 * the study route (today's session as the composer plans it, the answers checked by the real
 * verifier, relearning and practice as the session goes on, the summary that counts the day in
 * the game), and then the rows the day wrote are moved onto that day. The database stamps most
 * rows itself, so a day runs in real time first; the skill states and the game are rebuilt from
 * the moved log afterwards, the way the app rebuilds them after a policy change.
 */

export interface Persona {
	name: string;
	email: string;
	/** The chance of a right answer on a first encounter, 0 to 1; practice raises it. */
	ability: number;
	/** The chance of studying on a given day. */
	diligence: number;
	dailyMinutes: number;
	/** The chance of a practice session of one's own after the composed day. */
	extraPractice: number;
	/** The chance of opening a new skill from its page on a day the composer introduced none. */
	curiosity: number;
	/** The first simulated day, counted back from today. */
	startDaysAgo: number;
	/** The hour (UTC) the day's study starts. */
	hourUtc: number;
	board: boolean;
}

export const defaultPersonas: Persona[] = [
	{
		name: 'Anna Seed',
		email: 'anna.seed@example.test',
		ability: 0.82,
		diligence: 0.9,
		dailyMinutes: 30,
		extraPractice: 0.5,
		curiosity: 0.8,
		startDaysAgo: 28,
		hourUtc: 6,
		board: true
	},
	{
		name: 'Ben Seed',
		email: 'ben.seed@example.test',
		ability: 0.6,
		diligence: 0.55,
		dailyMinutes: 15,
		extraPractice: 0.15,
		curiosity: 0.4,
		startDaysAgo: 28,
		hourUtc: 17,
		board: true
	},
	{
		name: 'Clara Seed',
		email: 'clara.seed@example.test',
		ability: 0.72,
		diligence: 1,
		dailyMinutes: 20,
		extraPractice: 0.4,
		curiosity: 0.7,
		startDaysAgo: 7,
		hourUtc: 11,
		board: false
	}
];

/** A small seeded generator, so that a run can be repeated. */
export function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

type Body = { answer: unknown } | { skipped: true };

const math = (json: unknown) => ({ latex: 'x', json });

/**
 * What the answer input of the item holds for a right or a wrong answer, built from the item's
 * expected answer the way the browser sends it. Kinds that need a person to write (derivations,
 * code, proofs) and items without a usable key are skipped.
 */
export function answerFor(item: ServerItem, right: boolean, pick: () => number): Body {
	const expected = (item.key.checkerSpec as { expected?: unknown }).expected;
	const ids = (list: { id: string }[] | undefined) => (list ?? []).map((entry) => entry.id);
	switch (item.answerType) {
		case 'choice': {
			const options = ids(item.choices?.options);
			const wanted = Array.isArray(expected) ? (expected as string[]) : [expected];
			if (!wanted.every((id) => typeof id === 'string' && options.includes(id))) {
				return { skipped: true };
			}
			if (right) return { answer: wanted };
			const others = options.filter((id) => !wanted.includes(id));
			if (others.length === 0) return { skipped: true };
			return { answer: [others[Math.floor(pick() * others.length)]] };
		}
		case 'ordering': {
			if (!Array.isArray(expected) || expected.length < 2) return { skipped: true };
			const order = [...(expected as string[])];
			if (!right) [order[0], order[1]] = [order[1], order[0]];
			return { answer: order };
		}
		case 'gaps': {
			const gaps = item.choices?.gaps ?? [];
			if (!Array.isArray(expected) || expected.length !== gaps.length || gaps.length === 0) {
				return { skipped: true };
			}
			const values = (expected as unknown[]).map((value) => String(value));
			if (!right) values[0] = `${values[0]}x`;
			return { answer: Object.fromEntries(gaps.map((gap, index) => [gap.id, values[index]])) };
		}
		case 'math':
			if (expected === undefined || expected === null) return { skipped: true };
			return { answer: math(right ? expected : ['Add', expected, 1]) };
		case 'set': {
			if (!Array.isArray(expected) || expected.length === 0) return { skipped: true };
			const all = expected as unknown[];
			const elements = right ? all : all.slice(1);
			return { answer: math(['Set', ...(elements.length > 0 ? elements : ['x'])]) };
		}
		case 'matrix': {
			if (!Array.isArray(expected) || !expected.every((row) => Array.isArray(row))) {
				return { skipped: true };
			}
			const rows = (expected as unknown[][]).map((row) => [...row]);
			if (!right) rows[0][0] = ['Add', rows[0][0], 1];
			return { answer: { cells: rows.map((row) => row.map((cell) => math(cell))) } };
		}
		default:
			return { skipped: true };
	}
}

/** A thrown SvelteKit error or redirect: what the route would have answered. */
const httpStatus = (caught: unknown): number | undefined =>
	typeof caught === 'object' && caught !== null && 'status' in caught
		? Number((caught).status)
		: undefined;

const DAY = 86_400_000;
/** Enough for the longest day the composer plans. */
const MAX_STEPS = 400;

export interface DayReport {
	answers: number;
	right: number;
	sessions: number;
}

interface Learner {
	deps: StudyDeps;
	user: { id: string };
	courseId: string;
	ability: number;
	seen: Map<string, number>;
	/** Skills whose introduction this learner went through. */
	introduced: Set<string>;
	/** When each skill was last met, in simulated time, and the simulated time of today. */
	lastMet: Map<string, number>;
	today: number;
	pick: () => number;
}

/** A practice session of five tasks on one skill, as the start screen opens it; null when none can start. */
async function startPractice(
	learner: Learner,
	skills: string[],
	count = 5
): Promise<string | null> {
	if (skills.length === 0) return null;
	const skillId = skills[Math.floor(learner.pick() * skills.length)];
	try {
		const session = await startPracticeSession(learner.deps, learner.user, learner.courseId, {
			skillId,
			difficulty: 'auto',
			count
		});
		return session.id;
	} catch (caught) {
		if (httpStatus(caught) === undefined) throw caught;
		return null;
	}
}

/** An answer to an item, right with the learner's chance on its skill, and what it was worth. */
async function answerItem(
	learner: Learner,
	item: ServerItem,
	submit: (body: Record<string, unknown>) => Promise<AttemptState>
): Promise<boolean> {
	const { seen, pick, lastMet, today } = learner;
	const skill = item.skillIds[0] ?? '';
	const practice = seen.get(skill) ?? 0;
	// Practice makes a right answer likelier, and every day without the skill a little less.
	const away = (today - (lastMet.get(skill) ?? today)) / DAY;
	const chance = Math.min(0.97, learner.ability + 0.04 * practice) - Math.min(0.25, 0.02 * away);
	const right = pick() < chance;
	const confidence = (right ? (pick() < 0.7 ? 4 : 3) : pick() < 0.6 ? 2 : 1);
	const durationMs = Math.round(item.expectedSeconds * 1000 * (0.5 + pick()));
	let result: AttemptState;
	try {
		result = await submit({ confidence, durationMs, ...answerFor(item, right, pick) });
	} catch (caught) {
		if (httpStatus(caught) !== 422) throw caught;
		// The answer did not fit the task: skip it, as a person who cannot answer does.
		result = await submit({ confidence: 1, skipped: true });
	}
	seen.set(skill, practice + 1);
	lastMet.set(skill, today);
	return result.status === 'resolved' && result.verdict.outcome === 'correct';
}

/**
 * The introduction of a skill as its skill page opens it: the worked examples are read with
 * every step explained, the tasks answered. The card of the composed day records nothing, so a
 * learner who wants the skill to count goes through this. Does nothing when it cannot start.
 */
async function introduceSkill(
	learner: Learner,
	skillId: string,
	report: DayReport
): Promise<boolean> {
	const { deps, user, courseId, pick } = learner;
	let sessionId: string;
	try {
		sessionId = (await startIntroduction(deps, user, courseId, skillId, true)).id;
	} catch (caught) {
		if (httpStatus(caught) === undefined) throw caught;
		return false;
	}
	learner.introduced.add(skillId);
	for (let step = 0; step < 20; step += 1) {
		const session = await findStudySession(deps.db, sessionId);
		if (session === undefined || session.endedAt !== null) return true;
		const plan = session.plan as { steps?: { kind: string; itemId: string }[]; cursor?: number };
		const current = plan.steps?.[plan.cursor ?? 0];
		if (current === undefined) return true;
		const item = await findServerItem(deps.db, current.itemId);
		if (item === undefined) return true;
		try {
			if (current.kind === 'example') {
				const steps = readWorkedSteps(item.key.workedSteps);
				const choices = principleChoices(steps);
				for (const [index, worked] of steps.entries()) {
					if (choices === null) break;
					const principle =
						pick() < 0.8 ? worked.principle : choices[Math.floor(pick() * choices.length)];
					await explainIntroStep(deps, user, courseId, { sessionId, step: index, principle });
				}
			} else {
				const right = await answerItem(learner, item, (body) =>
					submitIntroAnswer(deps, user, courseId, { sessionId, itemId: item.id, ...body })
				);
				report.answers += 1;
				if (right) report.right += 1;
			}
			if ((await advanceIntroduction(deps, user, courseId, sessionId)).done) return true;
		} catch (caught) {
			if (httpStatus(caught) === undefined) throw caught;
			return true;
		}
	}
	return true;
}

/** Works through a session and the ones that follow it, answering every task. */
async function runChain(
	learner: Learner,
	first: string,
	report: DayReport,
	sessionIds: string[]
): Promise<void> {
	const { deps, user, courseId } = learner;
	let sessionId: string | null = first;
	for (let step = 0; step < MAX_STEPS && sessionId !== null; step += 1) {
		if (!sessionIds.includes(sessionId)) sessionIds.push(sessionId);
		const page = await loadStudyPage(deps, user, courseId, sessionId);
		if (page.state === 'mode') {
			sessionId = (await completeSession(deps, user, courseId, sessionId)).next;
			if (page.mode === 'introduce' && page.skill !== null) {
				await introduceSkill(learner, page.skill.id, report);
			}
			continue;
		}
		if (page.state !== 'session') break;
		if (page.current === null) {
			sessionId = page.next;
			continue;
		}
		// A check the verifier could not decide in time waits for the queue, which a seed has not.
		if (page.current.attempt?.status === 'pending') break;
		const item = await findServerItem(deps.db, page.current.item.id);
		if (item === undefined) break;
		const current = sessionId;
		const right = await answerItem(learner, item, (body) =>
			submitAnswer(deps, user, courseId, { sessionId: current, itemId: item.id, ...body })
		);
		report.answers += 1;
		if (right) report.right += 1;
	}
}

/**
 * One simulated day of one learner, run through the services of the study route: today's
 * session as the composer plans it (or practice when nothing can start), and sometimes extra
 * practice on a skill met before, as the start screen offers.
 */
async function studyDay(
	learner: Learner,
	simNow: number,
	persona: Pick<Persona, 'extraPractice' | 'curiosity'>,
	practicable: string[]
): Promise<{ report: DayReport; sessionIds: string[] }> {
	const report: DayReport = { answers: 0, right: 0, sessions: 0 };
	const sessionIds: string[] = [];
	let first: string | null;
	try {
		first = (await startTodaySession(learner.deps, learner.user, learner.courseId, simNow)).id;
	} catch (caught) {
		if (httpStatus(caught) === undefined) throw caught;
		first = await startPractice(learner, practicable);
	}
	const introducedBefore = learner.introduced.size;
	if (first !== null) await runChain(learner, first, report, sessionIds);
	// The composer introduced nothing today, often because a skill in progress has no practice
	// tasks of its own: a curious learner opens the next new skill from its page and practises it.
	if (learner.introduced.size === introducedBefore && learner.pick() < persona.curiosity) {
		for (const skillId of practicable.filter((id) => !learner.introduced.has(id)).slice(0, 3)) {
			if (!(await introduceSkill(learner, skillId, report))) continue;
			const practice = await startPractice(learner, [skillId], 3);
			if (practice !== null) await runChain(learner, practice, report, sessionIds);
			break;
		}
	}
	const met = [...learner.seen.keys()].filter((id) => practicable.includes(id));
	if (learner.pick() < persona.extraPractice) {
		const extra = await startPractice(learner, met);
		if (extra !== null) await runChain(learner, extra, report, sessionIds);
	}
	report.sessions = sessionIds.length;
	return { report, sessionIds };
}

/** A course the seed cannot give learners to; nothing was changed. */
export class SeedRefused extends Error {
	override readonly name = 'SeedRefused';
}

export interface SimulationOptions {
	courseId: string;
	personas: Persona[];
	/** People who are members already (the owner) and get a history too. */
	members?: { id: string; persona: Omit<Persona, 'email' | 'name'> }[];
	/** Days from today to the exam. */
	examInDays: number;
	seed: number;
	now?: Date;
	log?: (line: string) => void;
}

export interface SimulationReport {
	learners: { id: string; days: number; answers: number; right: number; sessions: number }[];
}

export async function simulateLearners(
	deps: StudyDeps,
	options: SimulationOptions
): Promise<SimulationReport> {
	const { db } = deps;
	const now = options.now ?? new Date();
	const examDate = new Date(now.getTime() + options.examInDays * DAY).toISOString().slice(0, 10);
	const pick = random(options.seed);
	const log = options.log ?? (() => undefined);

	const skills = new Set((await listSkills(db, options.courseId)).map((skill) => skill.id));
	const practicable = (await practicableSkills(db, options.courseId)).filter((id) =>
		skills.has(id)
	);
	// A course without a task to practise (one not made ready by `teach seed import`) would get
	// learners who can do nothing; it is refused before anyone is added.
	if (practicable.length === 0) {
		throw new SeedRefused(
			'The course has no task to study. Give learners to a course made ready by `teach seed import`.'
		);
	}

	const learners: { id: string; persona: Omit<Persona, 'email' | 'name'> }[] = [];
	for (const persona of options.personas) {
		learners.push({
			id: await ensureSeedLearner(db, options.courseId, persona, examDate),
			persona
		});
	}
	for (const member of options.members ?? []) {
		await enrollForSeed(db, options.courseId, member.id, { ...member.persona, examDate });
		learners.push(member);
	}

	const report: SimulationReport = { learners: [] };
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	for (const learner of learners) {
		const user = { id: learner.id };
		const seen = new Map<string, number>();
		const introduced = new Set<string>();
		const lastMet = new Map<string, number>();
		const total = { id: learner.id, days: 0, answers: 0, right: 0, sessions: 0 };
		for (let back = learner.persona.startDaysAgo; back >= 0; back -= 1) {
			if (pick() > learner.persona.diligence) continue;
			let base = new Date(today - back * DAY + learner.persona.hourUtc * 3_600_000);
			// Today's study is over before now.
			if (base.getTime() > now.getTime() - 2 * 3_600_000) {
				base = new Date(now.getTime() - 2 * 3_600_000);
			}
			const t0 = new Date();
			const { report: day, sessionIds } = await studyDay(
				{
					deps,
					user,
					courseId: options.courseId,
					ability: learner.persona.ability,
					seen,
					introduced,
					lastMet,
					today: base.getTime(),
					pick
				},
				base.getTime(),
				learner.persona,
				practicable
			);
			await moveLearnerDay(db, learner.id, t0, base, 'log');
			await rebuildSkillStates(db, { userId: learner.id, courseId: options.courseId });
			const t1 = new Date();
			for (const id of sessionIds) {
				await loadSessionSummary(db, user, options.courseId, id, base).catch(() => undefined);
			}
			await moveLearnerDay(db, learner.id, t1, base, 'game');
			if (day.answers > 0) total.days += 1;
			total.answers += day.answers;
			total.right += day.right;
			total.sessions += day.sessions;
			log(
				`${learner.id.slice(0, 8)} ${base.toISOString().slice(0, 10)}: ${day.answers} answers, ${day.right} right`
			);
		}
		await rebuildGameOf(db, learner.id, {}, now);
		report.learners.push(total);
	}
	return report;
}
