import type { BadgeKind, LearnerStatus, XpKind } from '@teach/core';
import { m } from '#lib/paraglide/messages.js';
import type { ReturnDay, SummaryLesson } from '#lib/summary/types.ts';

export const statusText: Record<LearnerStatus, () => string> = {
	unseen: () => m.summary_status_unseen(),
	learning: () => m.summary_status_learning(),
	provisional: () => m.summary_status_provisional(),
	consolidating: () => m.summary_status_consolidating(),
	mastered: () => m.summary_status_mastered()
};

export const xpKindText: Record<XpKind, () => string> = {
	task: () => m.summary_xp_kind_task(),
	correct: () => m.summary_xp_kind_correct(),
	gap: () => m.summary_xp_kind_gap(),
	confidence: () => m.summary_xp_kind_confidence(),
	practice: () => m.summary_xp_kind_practice(),
	introduction: () => m.summary_xp_kind_introduction(),
	diagnosis: () => m.summary_xp_kind_diagnosis(),
	mock: () => m.summary_xp_kind_mock(),
	quest: () => m.summary_xp_kind_quest(),
	chest: () => m.lesson_xp_kind_chest()
};

/** "Tomorrow: 2 skills": the next returns, by the day they come back. */
export function returnText({ days, count }: ReturnDay): string {
	if (days <= 0) {
		return count === 1 ? m.summary_returns_today_one() : m.summary_returns_today_other({ count });
	}
	if (days === 1) {
		return count === 1
			? m.summary_returns_tomorrow_one()
			: m.summary_returns_tomorrow_other({ count });
	}
	return count === 1
		? m.summary_returns_later_one({ days })
		: m.summary_returns_later_other({ days, count });
}

export const lineText = (count: number): string =>
	count === 1 ? m.summary_line_one() : m.summary_line_other({ count });

export const badgeText: Record<BadgeKind, () => string> = {
	first_session: () => m.game_badge_first_session(),
	steady: () => m.game_badge_steady(),
	starting_point: () => m.game_badge_starting_point(),
	mastered: () => m.game_badge_mastered(),
	long_way_back: () => m.game_badge_long_way_back(),
	mistake_fixed: () => m.game_badge_mistake_fixed(),
	fresh_eyes: () => m.game_badge_fresh_eyes(),
	well_calibrated: () => m.game_badge_well_calibrated(),
	dress_rehearsal: () => m.game_badge_dress_rehearsal()
};

/** What the summary says of the lesson of the path a session closed. */
export function lessonText({ nodeLabel, outcome }: SummaryLesson): string {
	switch (outcome) {
		case 'passed':
			return m.lesson_summary_passed({ name: nodeLabel });
		case 'replayed':
			return m.lesson_summary_replayed({ name: nodeLabel });
		case 'test-out-passed':
			return m.lesson_summary_test_out_passed({ name: nodeLabel });
		case 'test-out-failed':
			return m.lesson_summary_test_out_failed({ name: nodeLabel });
	}
}
