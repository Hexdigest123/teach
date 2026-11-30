import type {
	CourseMemberRole,
	CourseStatus,
	ExamRole,
	Locale,
	ParseStatus,
	SourceKind
} from '@teach/core';
import { m } from '#lib/paraglide/messages.js';
import { formatDay } from '#lib/format.ts';

// The words of the course screens for each value of a list, so that no screen has its own copy.

export const roleLabel: Record<CourseMemberRole, () => string> = {
	owner: () => m.courses_role_owner(),
	editor: () => m.courses_role_editor(),
	learner: () => m.courses_role_learner()
};

export const statusLabel: Record<CourseStatus, () => string> = {
	draft: () => m.courses_status_draft(),
	processing: () => m.courses_status_processing(),
	review: () => m.courses_status_review(),
	active: () => m.courses_status_active(),
	archived: () => m.courses_status_archived()
};

export const kindLabel: Record<SourceKind, () => string> = {
	lecture: () => m.courses_kind_lecture(),
	sheet: () => m.courses_kind_sheet(),
	solution: () => m.courses_kind_solution(),
	exam: () => m.courses_kind_exam(),
	code: () => m.courses_kind_code(),
	other: () => m.courses_kind_other()
};

export const examRoleLabel: Record<ExamRole, () => string> = {
	mock: () => m.courses_exam_role_mock(),
	calibration: () => m.courses_exam_role_calibration(),
	practice: () => m.courses_exam_role_practice()
};

export const parseLabel: Record<ParseStatus, () => string> = {
	uploaded: () => m.courses_parse_uploaded(),
	queued: () => m.courses_parse_queued(),
	parsing: () => m.courses_parse_parsing(),
	parsed: () => m.courses_parse_parsed(),
	failed: () => m.courses_parse_failed()
};

/** "Exam 15 Feb 2027", from a day that has no time zone of its own. */
export function examDateText(examDate: string, locale: Locale): string {
	return m.courses_exam_on({ date: formatDay(`${examDate}T00:00:00Z`, locale, 'UTC') });
}

/** How far the exam is: "in 12 days", "tomorrow", "today", "passed". */
export function daysText(days: number): string {
	if (days < 0) return m.courses_exam_over();
	if (days === 0) return m.courses_exam_today();
	if (days === 1) return m.courses_exam_tomorrow();
	return m.courses_exam_in({ days });
}
