import type { PolicyParams } from '@teach/core';

/**
 * Difficulty of practice tasks (docs/03): chosen so that the learner succeeds on a share of
 * attempts inside the band of the course's policy (`policy.practice`: 0.75 to 0.85 over the last
 * 6 under version 1, 0.70 to 0.90 over the last 12 under version 2).
 *
 * How hard a task is comes from how often learners succeed on it (`empiricalSuccess`): the
 * success rate of the item over all learners, shrunk toward the rate of its template, which is
 * shrunk toward the rate of the skill. Only where no learner has answered a task of the skill yet
 * does the time the author expects the task to take (`expectedSeconds`) stand in for it.
 */

/** The practice part of a policy, as the choice of the next task reads it. */
export interface PracticeBand {
	low: number;
	high: number;
	/** Practice attempts on the skill the learner's rate is read from. */
	window: number;
	/** Fewer counted attempts than this leave the difficulty where it is. */
	minAttempts: number;
}

export const bandOf = (policy: Pick<PolicyParams, 'practice'>): PracticeBand => ({
	low: policy.practice.success_low,
	high: policy.practice.success_high,
	window: policy.practice.window,
	minAttempts: policy.practice.min_attempts
});

export type DifficultyChoice = 'auto' | 'easier' | 'harder';
/** -1 easier, 0 as before, 1 harder. */
export type Direction = -1 | 0 | 1;

export const difficultyChoices: readonly DifficultyChoice[] = ['auto', 'easier', 'harder'];

export const isDifficultyChoice = (value: unknown): value is DifficultyChoice =>
	value === 'auto' || value === 'easier' || value === 'harder';

/**
 * Which way the next task moves. The learner's own choice wins; otherwise the success rate of the
 * last attempts is compared with the band.
 */
export function directionFor(
	recent: readonly boolean[],
	band: PracticeBand,
	choice: DifficultyChoice = 'auto'
): Direction {
	if (choice === 'easier') return -1;
	if (choice === 'harder') return 1;
	const window = recent.slice(-band.window);
	if (window.length < band.minAttempts) return 0;
	const rate = window.filter(Boolean).length / window.length;
	if (rate > band.high) return 1;
	if (rate < band.low) return -1;
	return 0;
}

export type TaskKind = 'conceptual' | 'procedural';

const isTaskKind = (value: unknown): value is TaskKind =>
	value === 'conceptual' || value === 'procedural';

/** The fallback only: tasks chosen from given options count as conceptual, worked-out ones as procedural. */
export const kindOfAnswer = (answerType: string): TaskKind =>
	answerType === 'choice' || answerType === 'ordering' || answerType === 'gaps'
		? 'conceptual'
		: 'procedural';

/**
 * The kind of a task: the item's own kind where it states one (`params.kind`), else the kind of
 * its skill where that is conceptual or procedural, and only else its answer type.
 */
export function kindOfTask(task: {
	declaredKind?: unknown;
	skillKind?: unknown;
	answerType: string;
}): TaskKind {
	if (isTaskKind(task.declaredKind)) return task.declaredKind;
	if (isTaskKind(task.skillKind)) return task.skillKind;
	return kindOfAnswer(task.answerType);
}

/** Answers on one item: how many were counted, how many went well. */
export interface ItemAnswers {
	itemId: string;
	templateId: string;
	answers: number;
	successes: number;
}

/** How likely a learner succeeds on an item, and how many answers of others say so beyond the prior. */
export interface SuccessEstimate {
	p: number;
	evidence: number;
}

/**
 * Pseudo-answers of the level above that an item's (or a template's) own answers are weighed
 * against: with few answers the estimate stays near the template, with many it is the item's own.
 */
export const SHRINK_ANSWERS = 8;

const shrink = (successes: number, answers: number, prior: number): number =>
	(successes + SHRINK_ANSWERS * prior) / (answers + SHRINK_ANSWERS);

/**
 * The empirical success rate of each item, shrunk in three levels: the skill's rate toward the
 * middle of the band, each template's toward the skill's, each item's toward its template's. An
 * item no learner answered gets its template's rate; a template no learner answered the skill's.
 */
export function empiricalSuccess(
	items: readonly ItemAnswers[],
	band: Pick<PracticeBand, 'low' | 'high'>
): Map<string, SuccessEstimate> {
	const sum = (rows: readonly ItemAnswers[]) =>
		rows.reduce(
			(total, row) => ({
				answers: total.answers + row.answers,
				successes: total.successes + row.successes
			}),
			{ answers: 0, successes: 0 }
		);
	const skill = sum(items);
	const skillRate = shrink(skill.successes, skill.answers, (band.low + band.high) / 2);
	const templates = new Map<string, ItemAnswers[]>();
	for (const row of items) {
		templates.set(row.templateId, [...(templates.get(row.templateId) ?? []), row]);
	}
	const result = new Map<string, SuccessEstimate>();
	for (const [, rows] of templates) {
		const template = sum(rows);
		const templateRate = shrink(template.successes, template.answers, skillRate);
		for (const row of rows) {
			result.set(row.itemId, {
				p: shrink(row.successes, row.answers, templateRate),
				evidence: row.answers + template.answers
			});
		}
	}
	return result;
}

const clampP = (p: number): number => Math.min(Math.max(p, 0.05), 0.95);
const logit = (p: number): number => Math.log(clampP(p) / (1 - clampP(p)));
const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/**
 * How much better (positive) or worse than the average learner this learner does, in log odds:
 * the learner's success rate over the window against the mean estimate of the items they
 * answered. Zero with fewer answers than the band asks for.
 */
export function learnerOffset(
	recent: readonly { success: boolean; p: number | null }[],
	band: PracticeBand
): number {
	const window = recent.slice(-band.window).filter((entry) => entry.p !== null);
	if (window.length < band.minAttempts) return 0;
	const rate = window.filter((entry) => entry.success).length / window.length;
	const expected = window.reduce((total, entry) => total + entry.p!, 0) / window.length;
	return logit(rate) - logit(expected);
}

export interface PracticeCandidate {
	itemId: string;
	expectedSeconds: number;
	answerType: string;
	/** The learner has attempted this variant before. */
	seen: boolean;
	templateId?: string;
	/** Items of practice templates come before items of check templates. */
	purpose?: 'practice' | 'check';
	/** The kind of the task (`kindOfTask`); the answer type gives it where it is missing. */
	kind?: TaskKind;
	/** From `empiricalSuccess`; missing or without evidence, the expected time stands in. */
	success?: SuccessEstimate;
}

export interface PickOptions {
	direction: Direction;
	/** What the learner chose; with empirical difficulty only an explicit choice moves the target. */
	choice?: DifficultyChoice;
	band?: PracticeBand;
	/** From `learnerOffset`: shifts every item's estimate to this learner. */
	offset?: number;
	lastKind?: TaskKind | null;
	/** After a revealed solution: another variant, of this template where one is left. */
	sameTemplateAs?: string | null;
	/**
	 * How many of the learner's unseen check variants practice leaves for checks: an unseen check
	 * item is a candidate only while more than this many are left.
	 */
	keepUnseenChecks?: number;
}

const kindOf = (candidate: PracticeCandidate): TaskKind =>
	candidate.kind ?? kindOfAnswer(candidate.answerType);

/**
 * The next practice task among the items of a skill. The candidates are taken in tiers:
 * unseen practice items, seen practice items, seen check items, unseen check items, so that
 * practice spends a check variant only when no practice item is left, and then one the learner
 * has seen before a new one. The last `keepUnseenChecks` unseen check variants are never taken:
 * they stay for checks (a course made before practice templates draws practice and relearning
 * from check items).
 *
 * Within the tier, where learners have answered tasks of the skill, the item whose estimated
 * success for this learner is nearest the middle of the band is taken (the top of the band for
 * "easier", the bottom for "harder"). Where nobody has, the candidates are ranked by their
 * expected time and the one nearest the wanted rank is taken, the middle moving a quarter of the
 * range with the direction. The kind alternates where both exist; after a revealed solution
 * another variant of the same template comes first. Deterministic: ties go to the smaller id.
 */
export function pickPracticeItem(
	all: readonly PracticeCandidate[],
	options: PickOptions
): string | null {
	let candidates = all;
	const unseenCheck = (candidate: PracticeCandidate) =>
		candidate.purpose === 'check' && !candidate.seen;
	const reserve = options.keepUnseenChecks ?? 0;
	if (reserve > 0 && all.filter(unseenCheck).length <= reserve) {
		candidates = all.filter((candidate) => !unseenCheck(candidate));
	}
	if (candidates.length === 0) return null;
	const tierOf = (candidate: PracticeCandidate) =>
		candidate.purpose === 'check' ? (candidate.seen ? 2 : 3) : candidate.seen ? 1 : 0;
	const tier = Math.min(...candidates.map(tierOf));
	const ranked = candidates
		.filter((candidate) => tierOf(candidate) === tier)
		.sort((a, b) => a.expectedSeconds - b.expectedSeconds || a.itemId.localeCompare(b.itemId));
	const kinds = new Set(candidates.map(kindOf));
	const alternate = (candidate: PracticeCandidate) =>
		kinds.size > 1 && !!options.lastKind && kindOf(candidate) === options.lastKind;
	const otherTemplate = (candidate: PracticeCandidate) =>
		!!options.sameTemplateAs &&
		ranked.some((entry) => entry.templateId === options.sameTemplateAs) &&
		candidate.templateId !== options.sameTemplateAs;

	const empirical =
		options.band && ranked.some((candidate) => (candidate.success?.evidence ?? 0) > 0);
	let score: (candidate: PracticeCandidate, rank: number) => number;
	if (empirical) {
		const band = options.band!;
		const middle = (band.low + band.high) / 2;
		const target =
			options.choice === 'easier' ? band.high : options.choice === 'harder' ? band.low : middle;
		const offset = options.offset ?? 0;
		// Distances are in shares of success; a kind penalty of 0.1 outweighs a small difference.
		score = (candidate) =>
			Math.abs(sigmoid(logit(candidate.success?.p ?? middle) + offset) - target) +
			(alternate(candidate) ? 0.1 : 0) +
			(otherTemplate(candidate) ? 1 : 0);
	} else {
		const last = ranked.length - 1;
		const wanted = Math.min(Math.max(last * (0.5 + 0.25 * options.direction), 0), last);
		score = (candidate, rank) =>
			Math.abs(rank - wanted) +
			(alternate(candidate) ? 0.75 : 0) +
			(otherTemplate(candidate) ? ranked.length + 1 : 0);
	}
	let best: { id: string; score: number } | null = null;
	ranked.forEach((candidate, rank) => {
		const value = score(candidate, rank);
		if (best === null || value < best.score - 1e-12) best = { id: candidate.itemId, score: value };
	});
	return (best as { id: string } | null)?.id ?? null;
}
