import { dayDistance, type PolicyParams, type SkillFold } from '@teach/core';

/**
 * One rule of status that is still unmet for a skill, as data. The screen turns each into a
 * sentence in the language of the person; the numbers are what is still missing.
 */
export type UnmetRule =
	| { code: 'introduce' }
	| { code: 'confirm' }
	| { code: 'attempts'; missing: number }
	| { code: 'recent'; missing: number }
	| { code: 'practice_variants'; missing: number }
	| { code: 'correct'; missing: number }
	| { code: 'days'; missing: number }
	| { code: 'variants'; missing: number }
	| { code: 'level' }
	| { code: 'confidence' }
	| { code: 'gap'; days: number };

type Gate = Pick<PolicyParams, 'entry_gate' | 'mastery'>;

/**
 * What the skill still needs for its next status, read from the same fold and the same rules
 * that derive the status (`entryGatePassed`, `masteryPassed`). Empty when the rule is met, and
 * for a mastered skill, which stays mastered until a failed check.
 */
export function unmetRules(
	fold: SkillFold,
	status: SkillFold['status'],
	policy: Gate,
	context: { examDate: string | null }
): UnmetRule[] {
	if (status === 'unseen') return [{ code: 'introduce' }];
	if (status === 'provisional') return [{ code: 'confirm' }];
	if (status === 'learning') {
		const gate = policy.entry_gate;
		const rules: UnmetRule[] = [];
		if (fold.practiceCount < gate.min_attempts) {
			rules.push({ code: 'attempts', missing: gate.min_attempts - fold.practiceCount });
		}
		const correct = fold.practice.slice(-gate.window).filter((entry) => entry.ok);
		if (correct.length < gate.min_correct_in_window) {
			rules.push({ code: 'recent', missing: gate.min_correct_in_window - correct.length });
		}
		const variants = new Set(correct.map((entry) => entry.item)).size;
		if (variants < gate.min_variants) {
			rules.push({ code: 'practice_variants', missing: gate.min_variants - variants });
		}
		return rules;
	}
	if (status === 'mastered') return [];

	const rule = policy.mastery;
	const evidence = fold.evidence;
	const rules: UnmetRule[] = [];
	if (evidence.correct < rule.min_correct) {
		rules.push({ code: 'correct', missing: rule.min_correct - evidence.correct });
	}
	if (evidence.days.length < rule.min_days) {
		rules.push({ code: 'days', missing: rule.min_days - evidence.days.length });
	}
	if (evidence.items.length < rule.min_variants) {
		rules.push({ code: 'variants', missing: rule.min_variants - evidence.items.length });
	}
	if (!evidence.atTarget) rules.push({ code: 'level' });
	if (
		evidence.lastCorrectConfidence === null ||
		evidence.lastCorrectConfidence < rule.high_confidence
	) {
		rules.push({ code: 'confidence' });
	}
	const { lastCorrectDay, prevCorrectDay } = evidence;
	let required = rule.min_gap_days;
	if (context.examDate !== null && prevCorrectDay !== null) {
		const allowed = dayDistance(prevCorrectDay, context.examDate) - 1;
		required = Math.min(required, Math.max(1, allowed));
	}
	if (
		lastCorrectDay === null ||
		prevCorrectDay === null ||
		dayDistance(prevCorrectDay, lastCorrectDay) < required
	) {
		rules.push({ code: 'gap', days: required });
	}
	return rules;
}
