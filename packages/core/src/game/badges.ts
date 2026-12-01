import type { LocalDay } from './day';
import type { GameRules } from './rules';
import type { BadgeAward, GameAttempt, GameLog, GameMilestone, GameSession } from './types';
import type { AttemptContext } from './xp';

export interface BadgeInput {
	log: GameLog;
	/** Resolved attempts in attempt order. */
	attempts: readonly GameAttempt[];
	contexts: ReadonlyMap<string, AttemptContext>;
	goalDays: ReadonlyMap<LocalDay, GameSession>;
	/** The streak after each goal day, in order. */
	streakReached: readonly { streak: number; day: LocalDay }[];
	/** The milestones that count: the first of each kind and key. */
	milestones: readonly GameMilestone[];
	rules: GameRules;
}

const DAY_MS = 86_400_000;

/**
 * The badges the log earns. Each is a pure function of the log and the rules, and carries the ids
 * that earned it. A badge once awarded is kept by the caller; a rebuild only adds what is missing.
 */
export function evaluateBadges(input: BadgeInput): BadgeAward[] {
	const { log, attempts, contexts, goalDays, streakReached, milestones, rules } = input;
	const awards: BadgeAward[] = [];
	const award = (
		badge: BadgeAward['badge'],
		tier: number,
		courseId: string | null,
		awardedAt: Date,
		evidence: Omit<BadgeAward['evidence'], 'schema_version'>
	) =>
		awards.push({ badge, tier, courseId, awardedAt, evidence: { schema_version: 1, ...evidence } });

	// First session, and the tiers of a streak.
	const firstDay = [...goalDays.keys()].sort()[0];
	if (firstDay !== undefined) {
		const session = goalDays.get(firstDay)!;
		award('first_session', 1, null, session.finishedAt, { session_ids: [session.id] });
	}
	rules.steady_tiers.forEach((length, index) => {
		const reached = streakReached.find((step) => step.streak >= length);
		const session = reached ? goalDays.get(reached.day) : undefined;
		if (session)
			award('steady', index + 1, null, session.finishedAt, {
				session_ids: [session.id],
				value: length
			});
	});

	// Diagnosis and mock sitting.
	let mockDone = false;
	for (const milestone of milestones) {
		if (milestone.kind === 'diagnosis') {
			award('starting_point', 1, milestone.courseId, milestone.at, {});
		} else if (milestone.kind === 'mock' && !mockDone) {
			mockDone = true;
			award('dress_rehearsal', 1, null, milestone.at, {});
		}
	}

	// Skills mastered in one course, and a lapse that was mastered again.
	const changes = [...log.statusChanges].sort(
		(a, b) => a.at.getTime() - b.at.getTime() || (a.skillId < b.skillId ? -1 : 1)
	);
	const masteredIn = new Map<string, string[]>();
	const lapsed = new Set<string>();
	let fixed = false;
	for (const change of changes) {
		if (change.status === 'lapsed') {
			lapsed.add(change.skillId);
			continue;
		}
		const skills = masteredIn.get(change.courseId) ?? [];
		if (!skills.includes(change.skillId)) {
			skills.push(change.skillId);
			masteredIn.set(change.courseId, skills);
			rules.mastered_tiers.forEach((count, index) => {
				if (skills.length === count) {
					award('mastered', index + 1, change.courseId, change.at, {
						skill_ids: [...skills],
						value: count
					});
				}
			});
		}
		if (lapsed.delete(change.skillId) && !fixed) {
			fixed = true;
			award('mistake_fixed', 1, null, change.at, { skill_ids: [change.skillId] });
		}
	}

	// Checks: a long way back, variants not seen before, calibration.
	let longWayBack = false;
	const fresh: string[] = [];
	let freshDone = false;
	const window: { probability: number; correct: boolean; id: string }[] = [];
	let calibrated = false;
	for (const attempt of attempts) {
		if (attempt.mode !== 'check') continue;
		const context = contexts.get(attempt.id);
		if (!context) continue;
		if (
			!longWayBack &&
			attempt.outcome === 'correct' &&
			context.previous !== null &&
			attempt.submittedAt.getTime() - context.previous.at.getTime() >=
				rules.long_way_back_days * DAY_MS
		) {
			longWayBack = true;
			award('long_way_back', 1, null, attempt.submittedAt, { attempt_ids: [attempt.id] });
		}
		if (!freshDone && attempt.outcome === 'correct' && !context.itemSeen) {
			fresh.push(attempt.id);
			if (fresh.length >= rules.fresh_eyes_checks) {
				freshDone = true;
				award('fresh_eyes', 1, null, attempt.submittedAt, { attempt_ids: [...fresh] });
			}
		}
		if (
			!calibrated &&
			!attempt.skipped &&
			attempt.confidence !== null &&
			(attempt.outcome === 'correct' || attempt.outcome === 'incorrect')
		) {
			window.push({
				probability: rules.confidence_probability[attempt.confidence - 1] ?? 0.5,
				correct: attempt.outcome === 'correct',
				id: attempt.id
			});
			if (window.length > rules.calibration_window) window.shift();
			if (window.length === rules.calibration_window) {
				const confidence = window.reduce((sum, w) => sum + w.probability, 0) / window.length;
				const accuracy = window.filter((w) => w.correct).length / window.length;
				if (Math.abs(confidence - accuracy) <= rules.calibration_tolerance + 1e-9) {
					calibrated = true;
					award('well_calibrated', 1, null, attempt.submittedAt, {
						attempt_ids: window.map((w) => w.id)
					});
				}
			}
		}
	}
	return awards;
}
