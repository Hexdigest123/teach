import { fail } from '@sveltejs/kit';
import {
	courseSettingsFor,
	enrollmentAccents,
	getEnrollmentSettings,
	rebuildSkillStates,
	saveEnrollmentSettings,
	type EnrollmentAccent,
	type EnrollmentSettings
} from '@teach/db';
import { requireMember, type CourseEvent } from '../courses/access.ts';
import { dateIn, daysUntil, parseDateOnly } from '../courses/dates.ts';
import type { ProgressDeps } from './progress.ts';

export const RETENTION_MIN_PERCENT = 80;
export const RETENTION_MAX_PERCENT = 95;
export const MINUTES_MIN = 5;
export const MINUTES_MAX = 480;

export type SettingsProblem =
	| 'invalid_exam_date'
	| 'exam_date_past'
	| 'invalid_retention'
	| 'invalid_minutes'
	| 'invalid_accent'
	| 'failed';

/** The values of the form as text, so that a refused form shows what the person typed. */
export interface SettingsValues {
	examDate: string;
	retention: string;
	minutes: string;
	accent: string;
}

/** The form of the settings, as the screen shows them. */
export const toValues = (settings: EnrollmentSettings): SettingsValues => ({
	examDate: settings.examDate ?? '',
	retention: String(Math.round(settings.targetRetention * 100)),
	minutes: String(settings.dailyMinutes),
	accent: settings.accent
});

/** The settings of the signed-in person for a course: every member has their own. */
export async function loadSettings(deps: ProgressDeps, event: CourseEvent, courseId: string) {
	const { user, membership } = await requireMember(deps.db, event, courseId);
	const settings = await getEnrollmentSettings(deps.db, user.id, courseId);
	const moment = (deps.now ?? (() => new Date()))();
	return {
		course: { id: membership.course.id, title: membership.course.title },
		role: membership.role,
		values: toValues(settings),
		today: dateIn(user.timeZone, moment),
		daysRemaining: daysUntil(settings.examDate, moment, user.timeZone),
		limits: {
			retention: [RETENTION_MIN_PERCENT, RETENTION_MAX_PERCENT] as const,
			minutes: [MINUTES_MIN, MINUTES_MAX] as const
		},
		accents: [...enrollmentAccents]
	};
}

const wholeNumber = (text: string): number | null => {
	const trimmed = text.trim();
	return /^\d{1,4}$/.test(trimmed) ? Number(trimmed) : null;
};

/**
 * Reads and checks the form. A date in the past is refused only when it is a new one, so that
 * a person whose exam is over can still change the other settings.
 */
export function checkSettings(
	values: SettingsValues,
	current: EnrollmentSettings,
	today: string
): { settings: EnrollmentSettings } | { problem: SettingsProblem } {
	let examDate: string | null = null;
	if (values.examDate.trim() !== '') {
		examDate = parseDateOnly(values.examDate.trim());
		if (examDate === null) return { problem: 'invalid_exam_date' };
		if (examDate < today && examDate !== current.examDate) return { problem: 'exam_date_past' };
	}
	const retention = wholeNumber(values.retention);
	if (retention === null || retention < RETENTION_MIN_PERCENT || retention > RETENTION_MAX_PERCENT)
		return { problem: 'invalid_retention' };
	const minutes = wholeNumber(values.minutes);
	if (minutes === null || minutes < MINUTES_MIN || minutes > MINUTES_MAX)
		return { problem: 'invalid_minutes' };
	const accent = enrollmentAccents.find((candidate) => candidate === values.accent);
	if (accent === undefined) return { problem: 'invalid_accent' };
	return {
		settings: { examDate, targetRetention: retention / 100, dailyMinutes: minutes, accent }
	};
}

const refuse = (problem: SettingsProblem, values: SettingsValues) =>
	fail(problem === 'failed' ? 500 : 400, { form: 'settings' as const, problem, values });

/** Whether a change of these settings changes what status derivation says. */
export const changesDerivation = (before: EnrollmentSettings, after: EnrollmentSettings) =>
	before.examDate !== after.examDate || before.targetRetention !== after.targetRetention;

/**
 * Saves the exam date, the target retention, the daily minutes and the colour of the signed-in
 * person. A change of the date or the retention derives the person's skill states again from
 * the log, in the same request: it is one learner and one course.
 */
export async function saveSettingsAction(deps: ProgressDeps, event: CourseEvent, courseId: string) {
	const { user } = await requireMember(deps.db, event, courseId);
	let data: FormData;
	try {
		data = await event.request.formData();
	} catch {
		return refuse('failed', { examDate: '', retention: '', minutes: '', accent: '' });
	}
	const text = (name: string) => {
		const value = data.get(name);
		return typeof value === 'string' ? value : '';
	};
	const values: SettingsValues = {
		examDate: text('examDate'),
		retention: text('retention'),
		minutes: text('minutes'),
		accent: text('accent')
	};
	const current = await getEnrollmentSettings(deps.db, user.id, courseId);
	const moment = (deps.now ?? (() => new Date()))();
	const checked = checkSettings(values, current, dateIn(user.timeZone, moment));
	if ('problem' in checked) return refuse(checked.problem, values);
	try {
		await saveEnrollmentSettings(deps.db, user.id, courseId, checked.settings);
		if (changesDerivation(current, checked.settings)) {
			await rebuildSkillStates(deps.db, {
				userId: user.id,
				courseId,
				settings: await courseSettingsFor(deps.db, user.id, courseId)
			});
		}
	} catch {
		return refuse('failed', values);
	}
	return {
		form: 'settings' as const,
		saved: true as const,
		accent: checked.settings.accent as EnrollmentAccent
	};
}
