import type { VerdictOutcome, VerdictSource } from '../learning';
import { resolveOutcome, type ResolutionRules, type VerdictInput } from '../verdict';

export const flagKinds = [
	'wrong_answer',
	'ambiguous',
	'off_topic',
	'verdict_appeal',
	'other'
] as const;
export type FlagKind = (typeof flagKinds)[number];

export const flagStatuses = ['open', 'accepted', 'dismissed'] as const;
export type FlagStatus = (typeof flagStatuses)[number];

export const FLAG_NOTE_MAX_LENGTH = 1000;

/** The kinds a learner picks from when no verdict is in question. An appeal is made from a verdict. */
export const plainFlagKinds = ['wrong_answer', 'ambiguous', 'off_topic', 'other'] as const;

/**
 * The numbers of the suspension rules of docs/06 ("After publication"), kept together so that
 * they can move into the policy later.
 */
export interface FlagRules {
	/** Different learners whose flags, not dismissed, suspend an item. */
	suspendItemAtLearners: number;
	/** A template needs at least this many flagged variants before its rate counts. */
	templateMinFlaggedVariants: number;
	/** The template's share of flagged variants must be this many times the average of the other templates. */
	templateRateFactor: number;
	/** And at least this share, so that a course without any flags does not suspend on one. */
	templateMinRate: number;
}

export const FLAG_RULES_V1: FlagRules = {
	suspendItemAtLearners: 2,
	templateMinFlaggedVariants: 3,
	templateRateFactor: 3,
	templateMinRate: 0.2
};

/** What the suspension rules read of a flag. */
export interface FlagFact {
	userId: string;
	kind: FlagKind;
	status: FlagStatus;
	/** Set by the editor when accepting: the checker, not the learner, was wrong. */
	checkerAtFault?: boolean;
}

export type SuspensionReason = 'accepted' | 'learners';

/**
 * Whether an item is suspended because of its flags, and why. One accepted flag suspends it,
 * except an accepted appeal, which says the verdict was wrong and suspends only when the editor
 * names the checker as the fault. Otherwise flags of different learners that are not dismissed
 * suspend it at the threshold: two flags of one learner count once.
 */
export function suspensionReason(
	flags: readonly FlagFact[],
	rules: FlagRules = FLAG_RULES_V1
): SuspensionReason | null {
	const accepted = flags.some(
		(flag) =>
			flag.status === 'accepted' && (flag.kind !== 'verdict_appeal' || flag.checkerAtFault === true)
	);
	if (accepted) return 'accepted';
	const learners = new Set(
		flags.filter((flag) => flag.status !== 'dismissed').map((flag) => flag.userId)
	);
	return learners.size >= rules.suspendItemAtLearners ? 'learners' : null;
}

export interface TemplateFlagCount {
	templateId: string;
	/** Variants of the template that are served or were. */
	variants: number;
	/** Variants with a flag that is not dismissed. */
	flaggedVariants: number;
	/** Different learners behind those flags: one learner alone does not suspend a template. */
	learners: number;
}

/**
 * The templates whose share of flagged variants is much higher than the average of the other
 * templates of the course. Pure: the caller suspends them.
 */
export function templatesToSuspend(
	counts: readonly TemplateFlagCount[],
	rules: FlagRules = FLAG_RULES_V1
): string[] {
	const suspended: string[] = [];
	for (const template of counts) {
		if (template.variants === 0) continue;
		if (template.flaggedVariants < rules.templateMinFlaggedVariants) continue;
		if (template.learners < rules.suspendItemAtLearners) continue;
		const rate = template.flaggedVariants / template.variants;
		if (rate < rules.templateMinRate) continue;
		const others = counts.filter((other) => other.templateId !== template.templateId);
		const otherVariants = others.reduce((sum, other) => sum + other.variants, 0);
		const otherFlagged = others.reduce((sum, other) => sum + other.flaggedVariants, 0);
		const average = otherVariants === 0 ? 0 : otherFlagged / otherVariants;
		if (rate >= rules.templateRateFactor * average) suspended.push(template.templateId);
	}
	return suspended;
}

export type AppealOutcome = Extract<VerdictOutcome, 'correct' | 'incorrect'>;

export interface CorrectionVerdict {
	source: VerdictSource;
	outcome: VerdictOutcome;
	score: number;
}

/**
 * The verdicts to add so that an attempt resolves to the outcome an editor decided on. The log
 * is append-only: nothing is changed, a later verdict of a source replaces its earlier ones in
 * `resolveOutcome`. Every source whose latest conclusive verdict disagrees is corrected; when
 * that does not carry the decision (the attempt was inconclusive, or only one side of `ai+self`
 * spoke) the editor's own verdict is added as an answer key. Returns an empty list when the
 * attempt resolves to the decision already.
 */
export function correctionVerdicts(
	verdicts: readonly VerdictInput[],
	decided: AppealOutcome,
	rules: ResolutionRules
): CorrectionVerdict[] {
	const score = decided === 'correct' ? 1 : 0;
	if (resolveOutcome(verdicts, rules).outcome === decided) return [];

	const latest = new Map<VerdictSource, VerdictInput>();
	for (const verdict of verdicts) latest.set(verdict.source, verdict);
	const plan: CorrectionVerdict[] = [...latest.values()]
		.filter((verdict) => verdict.outcome !== 'inconclusive' && verdict.outcome !== decided)
		.map((verdict) => ({ source: verdict.source, outcome: decided, score }));

	const resolves = (extra: readonly CorrectionVerdict[]) =>
		resolveOutcome([...verdicts, ...extra], rules).outcome === decided;
	if (!resolves(plan) && !plan.some((verdict) => verdict.source === 'key')) {
		plan.push({ source: 'key', outcome: decided, score });
	}
	return plan;
}
