import type { LearnerStatus, OutcomeSource } from '@teach/core';
import { m } from '#lib/paraglide/messages.js';

// The words of the progress screens for each value of a list, so that no screen has its own copy.

export const statusLabel: Record<LearnerStatus, () => string> = {
	unseen: () => m.progress_status_unseen(),
	provisional: () => m.progress_status_provisional(),
	learning: () => m.progress_status_learning(),
	consolidating: () => m.progress_status_consolidating(),
	mastered: () => m.progress_status_mastered()
};

export const sourceLabel: Record<OutcomeSource, () => string> = {
	cas: () => m.progress_source_cas(),
	tests: () => m.progress_source_tests(),
	lean: () => m.progress_source_lean(),
	key: () => m.progress_source_key(),
	ai: () => m.progress_source_ai(),
	self: () => m.progress_source_self(),
	'ai+self': () => m.progress_source_ai_self()
};

export const modeLabel: Record<string, () => string> = {
	diagnose: () => m.progress_mode_diagnose(),
	introduce: () => m.progress_mode_introduce(),
	practice: () => m.progress_mode_practice(),
	check: () => m.progress_mode_check(),
	mock: () => m.progress_mode_mock()
};

export const outcomeLabel: Record<string, () => string> = {
	correct: () => m.progress_outcome_correct(),
	incorrect: () => m.progress_outcome_incorrect(),
	partial: () => m.progress_outcome_partial(),
	inconclusive: () => m.progress_outcome_inconclusive(),
	pending: () => m.progress_outcome_pending()
};

export const confidenceLabel: Record<number, () => string> = {
	1: () => m.progress_confidence_1(),
	2: () => m.progress_confidence_2(),
	3: () => m.progress_confidence_3(),
	4: () => m.progress_confidence_4()
};

/** When a consolidating or mastered skill comes back, in words. */
export function returnsText(days: number): string {
	if (days <= 0) return m.progress_returns_today();
	if (days === 1) return m.progress_returns_tomorrow();
	return m.progress_returns_in({ days });
}

/** The first missing prerequisite by name, and how many more there are. */
export function needsText(needs: readonly { name: string }[]): string {
	const [first, ...rest] = needs;
	if (first === undefined) return '';
	return rest.length === 0
		? m.progress_needs_first({ name: first.name })
		: m.progress_needs_first_more({ name: first.name, count: rest.length });
}
