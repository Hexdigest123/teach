import { deterministicSources, type PolicyParams } from '../policy';
import type { TargetLevel } from '../learning';
import {
	gradeCheck,
	expectedSeconds,
	reviewCard,
	scheduleParams,
	daysBetween,
	ALGORITHM,
	type FsrsGrade,
	type SerialCard
} from '../schedule';
import { compareAttempts, type LearnerStatus, type LogAttempt, type SkillContext } from './types';

/** Own check durations kept for the median that replaces the template's estimate. */
export const DURATION_WINDOW = 25;
/** The expertise level moves by at most this many steps from where the diagnosis put it. */
export const MAX_LEVEL_SHIFT = 2;

const levelRank: Record<TargetLevel, number> = { recall: 0, apply: 1, analyse: 2 };

export interface PracticeEntry {
	item: string;
	ok: boolean;
}

/** Counted check evidence since the last failed check. */
export interface Evidence {
	correct: number;
	days: string[];
	items: string[];
	atTarget: boolean;
	lastCorrectDay: string | null;
	prevCorrectDay: string | null;
	lastCorrectConfidence: number | null;
}

/**
 * Everything status derivation remembers of one skill's log: a left fold over the attempts in log
 * order. Applying `foldAttempt` to the attempts one by one gives the same value as folding the
 * whole log, which is what keeps the incremental update and the full recompute equal. Plain data,
 * so that it can be stored in `skill_state.counters`.
 */
export interface SkillFold {
	schema_version: 1;
	status: LearnerStatus;
	fragile: boolean;
	/** Checks still owed after a correct answer with low confidence. */
	fragileOwed: number;
	/** Resolved attempts folded so far, of any mode and outcome. */
	attempts: number;
	/** The last attempt folded; an attempt that sorts before it needs a full recompute. */
	watermark: { at: number; id: string } | null;
	/** When the skill last became provisional or consolidating, in milliseconds. */
	since: number | null;
	/** Counted practice attempts, and the last `entry_gate.window` of them. */
	practiceCount: number;
	practice: PracticeEntry[];
	evidence: Evidence;
	/** Signed run of hint-free practice attempts: positive correct, negative failed. */
	streak: number;
	levelShift: number;
	/** Seconds of the learner's own counted checks, newest last. */
	durations: number[];
	card: SerialCard | null;
	/** The ordinary checks that fed the schedule, for the "self-assessed" marker. */
	selfAssessedChecks: number;
}

const emptyEvidence = (): Evidence => ({
	correct: 0,
	days: [],
	items: [],
	atTarget: false,
	lastCorrectDay: null,
	prevCorrectDay: null,
	lastCorrectConfidence: null
});

export const emptyFold = (): SkillFold => ({
	schema_version: 1,
	status: 'unseen',
	fragile: false,
	fragileOwed: 0,
	attempts: 0,
	watermark: null,
	since: null,
	practiceCount: 0,
	practice: [],
	evidence: emptyEvidence(),
	streak: 0,
	levelShift: 0,
	durations: [],
	card: null,
	selfAssessedChecks: 0
});

/** One scheduled review, written to the review log by the caller. */
export interface ReviewEvent {
	attemptId: string;
	grade: FsrsGrade;
	stateBefore: SerialCard | null;
	stateAfter: SerialCard;
	elapsedDays: number;
	scheduledDays: number;
	algorithm: string;
	reviewedAt: number;
}

const conclusive = (a: LogAttempt) =>
	a.outcome === 'correct' || a.outcome === 'incorrect' || a.outcome === 'partial';

/** A check or mock attempt whose verdict counts toward mastery and the schedule. */
export function countsAsCheck(
	a: LogAttempt,
	policy: Pick<PolicyParams, 'resolution'>,
	context: Pick<SkillContext, 'selfAssessed'>
): boolean {
	if ((a.mode !== 'check' && a.mode !== 'mock') || !conclusive(a) || a.outcomeSource === null) {
		return false;
	}
	if (a.outcomeSource === 'ai+self') return context.selfAssessed;
	return deterministicSources(policy).includes(a.outcomeSource);
}

/** A practice attempt that counts toward the entry gate: no revealed solution, at most hint rung 1. */
export function countsAsPractice(a: LogAttempt, policy: Pick<PolicyParams, 'entry_gate'>): boolean {
	return (
		a.mode === 'practice' &&
		conclusive(a) &&
		!a.revealed &&
		a.hintRung <= policy.entry_gate.max_hint_rung
	);
}

/** Learning to consolidating. The caller has appended the attempt to `practice` already. */
export function entryGatePassed(
	fold: Pick<SkillFold, 'practiceCount' | 'practice'>,
	policy: Pick<PolicyParams, 'entry_gate'>
): boolean {
	const gate = policy.entry_gate;
	if (fold.practiceCount < gate.min_attempts) return false;
	const recent = fold.practice.slice(-gate.window);
	const correct = recent.filter((entry) => entry.ok);
	if (correct.length < gate.min_correct_in_window) return false;
	return new Set(correct.map((entry) => entry.item)).size >= gate.min_variants;
}

const isHigh = (confidence: number | null, policy: Pick<PolicyParams, 'mastery'>) =>
	confidence !== null && confidence >= policy.mastery.high_confidence;

/**
 * Consolidating to mastered, over the evidence since the last failed check. The gap rule: the
 * latest correct check came at least `min_gap_days` after the previous one, or, when the exam is
 * closer than that, after the longest wait the schedule allowed (the days up to the eve of the
 * exam, and at least one day).
 */
export function masteryPassed(
	evidence: Evidence,
	policy: Pick<PolicyParams, 'mastery'>,
	context: Pick<SkillContext, 'examDate'>
): boolean {
	const rule = policy.mastery;
	if (evidence.correct < rule.min_correct) return false;
	if (evidence.days.length < rule.min_days) return false;
	if (evidence.items.length < rule.min_variants) return false;
	if (!evidence.atTarget) return false;
	if (!isHigh(evidence.lastCorrectConfidence, policy)) return false;
	const { lastCorrectDay, prevCorrectDay } = evidence;
	if (lastCorrectDay === null || prevCorrectDay === null) return false;
	let required = rule.min_gap_days;
	if (context.examDate !== null) {
		const allowed = daysBetween(prevCorrectDay, context.examDate) - 1;
		required = Math.min(required, Math.max(1, allowed));
	}
	return daysBetween(prevCorrectDay, lastCorrectDay) >= required;
}

const insertSorted = (values: string[], value: string): string[] =>
	values.includes(value) ? values : [...values, value].sort();

/**
 * The FSRS grade the attempt gets when it is folded next: null when it is not a counted check or
 * says nothing (inconclusive). Used by the resolving transaction to write `attempt.fsrs_grade`
 * with the outcome, from the same fold that the state update then applies.
 */
export function gradeOf(
	fold: Pick<SkillFold, 'durations'>,
	a: LogAttempt,
	policy: PolicyParams,
	context: Pick<SkillContext, 'selfAssessed'> = { selfAssessed: false }
): FsrsGrade | null {
	if (!countsAsCheck(a, policy, context)) return null;
	return gradeCheck(
		{
			outcome: a.outcome,
			confidence: a.confidence,
			durationMs: a.durationMs,
			expectedSeconds: expectedSeconds(policy, fold.durations, a.expectedSeconds)
		},
		policy
	);
}

export interface Folded {
	fold: SkillFold;
	review: ReviewEvent | null;
}

/**
 * Applies one attempt, which must not sort before the fold's watermark (see `isInOrder`).
 * Pending attempts are not part of the log yet and change nothing.
 *
 * - diagnose: a correct probe makes an unseen skill `provisional` (fragile when not confident).
 * - introduce, practice: an unseen skill becomes `learning`. Counted practice attempts feed the
 *   entry gate, which makes a learning skill `consolidating`.
 * - check, mock (counted): feed the schedule. On a provisional or untested skill, a correct check
 *   makes it `consolidating` and a failed one makes it `unseen`. On a consolidating skill the
 *   mastery rule can make it `mastered`; a failed check on a mastered skill makes it
 *   `consolidating`. A failed check clears the evidence for mastery.
 *
 * `partial` counts as failed: the answer was not right, and the grade is Again.
 */
export function foldAttempt(
	previous: SkillFold,
	a: LogAttempt,
	policy: PolicyParams,
	context: SkillContext
): Folded {
	if (a.outcome === 'pending') return { fold: previous, review: null };
	const fold: SkillFold = {
		...previous,
		practice: previous.practice,
		evidence: previous.evidence,
		durations: previous.durations,
		attempts: previous.attempts + 1,
		watermark: { at: a.submittedAt.getTime(), id: a.id }
	};
	const at = a.submittedAt.getTime();
	let review: ReviewEvent | null = null;

	switch (a.mode) {
		case 'diagnose': {
			if (conclusive(a) && fold.status === 'unseen' && a.outcome === 'correct') {
				fold.status = 'provisional';
				fold.since = at;
				fold.fragile = a.confidence !== null && !isHigh(a.confidence, policy);
			}
			break;
		}
		case 'introduce': {
			if (fold.status === 'unseen') fold.status = 'learning';
			break;
		}
		case 'practice': {
			if (fold.status === 'unseen') fold.status = 'learning';
			if (countsAsPractice(a, policy)) {
				if (fold.status === 'learning') {
					fold.practiceCount += 1;
					fold.practice = [...fold.practice, { item: a.itemId, ok: a.outcome === 'correct' }].slice(
						-Math.max(policy.entry_gate.window, 1)
					);
					if (entryGatePassed(fold, policy)) {
						fold.status = 'consolidating';
						fold.since = at;
					}
				}
				if (a.revealed === false && a.hintRung === 0) {
					const ok = a.outcome === 'correct';
					fold.streak = ok ? Math.max(fold.streak, 0) + 1 : Math.min(fold.streak, 0) - 1;
					if (fold.streak >= 2) {
						fold.levelShift = Math.min(MAX_LEVEL_SHIFT, fold.levelShift + 1);
						fold.streak = 0;
					} else if (fold.streak <= -2) {
						fold.levelShift = Math.max(-MAX_LEVEL_SHIFT, fold.levelShift - 1);
						fold.streak = 0;
					}
				}
			}
			break;
		}
		case 'check':
		case 'mock': {
			if (!countsAsCheck(a, policy, context)) break;
			const correct = a.outcome === 'correct';
			const grade = gradeOf(fold, a, policy, context);
			if (grade !== null) {
				const params = scheduleParams(policy, context);
				const reviewed = reviewCard(fold.card, grade, at, params);
				review = {
					attemptId: a.id,
					grade,
					stateBefore: fold.card,
					stateAfter: reviewed.card,
					elapsedDays: reviewed.elapsedDays,
					scheduledDays: reviewed.scheduledDays,
					algorithm: ALGORITHM,
					reviewedAt: at
				};
				fold.card = reviewed.card;
			}
			if (a.durationMs !== null) {
				fold.durations = [...fold.durations, a.durationMs / 1000].slice(-DURATION_WINDOW);
			}
			if (a.outcomeSource === 'ai+self') fold.selfAssessedChecks += 1;

			const wasOwed = fold.fragileOwed;
			if (correct) {
				const evidence = fold.evidence;
				fold.evidence = {
					correct: evidence.correct + 1,
					days: insertSorted(evidence.days, a.localDay),
					items: insertSorted(evidence.items, a.itemId),
					atTarget:
						evidence.atTarget ||
						(a.itemLevel !== null && levelRank[a.itemLevel] >= levelRank[context.targetLevel]),
					prevCorrectDay: evidence.lastCorrectDay,
					lastCorrectDay: a.localDay,
					lastCorrectConfidence: a.confidence
				};
			} else {
				fold.evidence = emptyEvidence();
			}
			fold.fragile = correct && a.confidence !== null && !isHigh(a.confidence, policy);
			fold.fragileOwed = fold.fragile
				? policy.mastery.extra_checks_when_fragile
				: Math.max(0, wasOwed - 1);

			if (fold.status === 'unseen' || fold.status === 'provisional') {
				if (correct) {
					fold.status = 'consolidating';
					fold.since = at;
				} else {
					fold.status = 'unseen';
					fold.since = null;
					fold.fragile = false;
					fold.fragileOwed = 0;
				}
			} else if (fold.status === 'consolidating') {
				if (correct && masteryPassed(fold.evidence, policy, context)) fold.status = 'mastered';
			} else if (fold.status === 'mastered') {
				if (!correct) fold.status = 'consolidating';
			}
			break;
		}
	}
	return { fold, review };
}

/** True when the attempt sorts after everything folded so far, so that folding it is exact. */
export function isInOrder(fold: SkillFold, a: LogAttempt): boolean {
	if (fold.watermark === null) return true;
	const at = a.submittedAt.getTime();
	return at > fold.watermark.at || (at === fold.watermark.at && a.id > fold.watermark.id);
}

export interface Derived {
	fold: SkillFold;
	reviews: ReviewEvent[];
}

/**
 * The status derivation of one skill from its log: the fold of the attempts in log order. A
 * function of the attempts, the policy and the context, and of nothing else. The order of the
 * array does not matter; the attempts are sorted first.
 */
export function deriveSkill(
	attempts: readonly LogAttempt[],
	policy: PolicyParams,
	context: SkillContext
): Derived {
	let fold = emptyFold();
	const reviews: ReviewEvent[] = [];
	for (const a of [...attempts].sort(compareAttempts)) {
		const folded = foldAttempt(fold, a, policy, context);
		fold = folded.fold;
		if (folded.review) reviews.push(folded.review);
	}
	return { fold, reviews };
}

/** When the skill is due again, in milliseconds; null when no check is planned for it. */
export function dueAtOf(fold: SkillFold): number | null {
	if (fold.status === 'consolidating' || fold.status === 'mastered') {
		return fold.card ? fold.card.due : fold.since;
	}
	if (fold.status === 'provisional') return fold.since;
	return null;
}
