import { fail, redirect } from '@sveltejs/kit';
import {
	canDoInCourse,
	locales,
	sourceKinds,
	type CourseMemberRole,
	type CourseStatus,
	type Locale,
	type SourceKind
} from '@teach/core';
import {
	createCourseWithOwner,
	listCoursesOf,
	listSourceDocuments,
	setCourseArchived,
	setExamDate,
	updateCourseDetails,
	type Db,
	type EnrollmentAccent
} from '@teach/db';
import { SUBJECT_MAX_LENGTH, TITLE_MAX_LENGTH } from '#lib/courses/limits.ts';
import { requireUser } from '../auth/guard.ts';
import { requireMember, requireOwner, type CourseEvent } from './access.ts';
import { daysUntil, parseDateOnly } from './dates.ts';

export interface CourseDeps {
	db: Db;
	now?: () => Date;
}

const now = (deps: CourseDeps): Date => (deps.now ?? (() => new Date()))();

/** What a course looks like in a list and in a header. Nothing of its files. */
export interface CourseSummary {
	id: string;
	title: string;
	subject: string;
	locale: Locale;
	status: CourseStatus;
	role: CourseMemberRole;
	examDate: string | null;
	daysRemaining: number | null;
	sourceCount: number;
	/** The colour the person gave the course: identity only. */
	accent: EnrollmentAccent;
}

/** The courses of the signed-in person, and their archived ones. */
export async function loadCourseList(deps: CourseDeps, event: CourseEvent) {
	const user = requireUser(event);
	const today = now(deps);
	const [active, archived] = await Promise.all([
		listCoursesOf(deps.db, user.id),
		listCoursesOf(deps.db, user.id, { archived: true })
	]);
	const summary = (entry: (typeof active)[number]): CourseSummary => ({
		id: entry.course.id,
		title: entry.course.title,
		subject: entry.course.subject,
		locale: entry.course.locale,
		status: entry.course.status,
		role: entry.role,
		examDate: entry.examDate,
		daysRemaining: daysUntil(entry.examDate, today, user.timeZone),
		// A learner sees what the course teaches, not what was uploaded to build it.
		sourceCount: canDoInCourse(entry.role, 'manage_sources') ? entry.sourceCount : 0,
		accent: entry.accent
	});
	return { courses: active.map(summary), archived: archived.map(summary) };
}

export type CourseProblem =
	'invalid_title' | 'invalid_subject' | 'invalid_locale' | 'invalid_exam_date' | 'failed';

export interface CourseValues {
	title: string;
	subject: string;
	locale: string;
	examDate: string;
}

function text(data: FormData, name: string, max: number): string {
	const value = data.get(name);
	return typeof value === 'string' ? value.slice(0, max + 50) : '';
}

function readCourseForm(data: FormData): { values: CourseValues } {
	return {
		values: {
			title: text(data, 'title', TITLE_MAX_LENGTH),
			subject: text(data, 'subject', SUBJECT_MAX_LENGTH),
			locale: text(data, 'locale', 10),
			examDate: text(data, 'examDate', 10)
		}
	};
}

/** The problem with the values of the course form, or the values as they are stored. */
function checkCourseForm(values: CourseValues):
	| { problem: CourseProblem }
	| {
			title: string;
			subject: string;
			locale: Locale;
			examDate: string | null;
	  } {
	const title = values.title.normalize('NFC').trim();
	const subject = values.subject.normalize('NFC').trim();
	if (title === '' || title.length > TITLE_MAX_LENGTH || /\p{Cc}/u.test(title))
		return { problem: 'invalid_title' };
	if (subject.length > SUBJECT_MAX_LENGTH || /\p{Cc}/u.test(subject))
		return { problem: 'invalid_subject' };
	const locale = locales.find((code) => code === values.locale);
	if (locale === undefined) return { problem: 'invalid_locale' };
	let examDate: string | null = null;
	if (values.examDate !== '') {
		examDate = parseDateOnly(values.examDate);
		if (examDate === null) return { problem: 'invalid_exam_date' };
	}
	return { title, subject, locale, examDate };
}

function refuse(problem: CourseProblem, values: CourseValues, form: 'create' | 'update') {
	return fail(problem === 'failed' ? 500 : 400, { form, problem, values });
}

/** The values the creation form starts with: the language of the person. */
export function loadNewCourse(event: CourseEvent) {
	const user = requireUser(event);
	return { defaultLocale: user.locale };
}

/** Creates the course for the signed-in person, who becomes its owner, and goes to its sources. */
export async function createCourseAction(deps: CourseDeps, event: CourseEvent) {
	const user = requireUser(event);
	let data: FormData;
	try {
		data = await event.request.formData();
	} catch {
		return refuse(
			'failed',
			{ title: '', subject: '', locale: user.locale, examDate: '' },
			'create'
		);
	}
	const { values } = readCourseForm(data);
	const checked = checkCourseForm(values);
	if ('problem' in checked) return refuse(checked.problem, values, 'create');

	let id: string;
	try {
		const created = await createCourseWithOwner(deps.db, {
			ownerId: user.id,
			title: checked.title,
			subject: checked.subject,
			locale: checked.locale,
			examDate: checked.examDate
		});
		id = created.id;
	} catch {
		return refuse('failed', values, 'create');
	}
	redirect(303, `/courses/${id}/sources`);
}

/** The overview of a course for a member. A learner is not told what was uploaded. */
export async function loadOverview(deps: CourseDeps, event: CourseEvent, courseId: string) {
	const { user, membership, role } = await requireMember(deps.db, event, courseId);
	const { course, examDate } = membership;

	let sources: {
		total: number;
		bytes: number;
		waiting: number;
		byKind: Record<SourceKind, number>;
	} | null = null;
	if (canDoInCourse(role, 'manage_sources')) {
		const documents = await listSourceDocuments(deps.db, courseId);
		const byKind = Object.fromEntries(sourceKinds.map((kind) => [kind, 0])) as Record<
			SourceKind,
			number
		>;
		for (const document of documents) byKind[document.kind] += 1;
		sources = {
			total: documents.length,
			bytes: documents.reduce((sum, document) => sum + document.bytes, 0),
			waiting: documents.filter((document) => document.parseStatus === 'uploaded').length,
			byKind
		};
	}

	return {
		course: {
			id: course.id,
			title: course.title,
			subject: course.subject,
			locale: course.locale,
			status: course.status
		},
		role,
		can: {
			members: canDoInCourse(role, 'manage_members'),
			statistics: canDoInCourse(role, 'view_statistics')
		},
		examDate,
		daysRemaining: daysUntil(examDate, now(deps), user.timeZone),
		sources,
		saved: event.url.searchParams.get('saved') === 'course'
	};
}

/** Renames the course and changes its subject, language and the owner's exam date. */
export async function updateCourseAction(deps: CourseDeps, event: CourseEvent, courseId: string) {
	const { user } = await requireOwner(deps.db, event, courseId);
	let data: FormData;
	try {
		data = await event.request.formData();
	} catch {
		return refuse(
			'failed',
			{ title: '', subject: '', locale: user.locale, examDate: '' },
			'update'
		);
	}
	const { values } = readCourseForm(data);
	const checked = checkCourseForm(values);
	if ('problem' in checked) return refuse(checked.problem, values, 'update');
	try {
		await updateCourseDetails(deps.db, courseId, {
			title: checked.title,
			subject: checked.subject,
			locale: checked.locale
		});
		await setExamDate(deps.db, user.id, courseId, checked.examDate);
	} catch {
		return refuse('failed', values, 'update');
	}
	return { form: 'update' as const, saved: true as const };
}

/** Archives a course, or takes it out of the archive. */
export async function archiveCourseAction(deps: CourseDeps, event: CourseEvent, courseId: string) {
	await requireOwner(deps.db, event, courseId);
	const data = await event.request.formData().catch(() => new FormData());
	const archived = data.get('archived') !== 'false';
	try {
		await setCourseArchived(deps.db, courseId, archived);
	} catch {
		return fail(500, { form: 'archive' as const, problem: 'failed' as const });
	}
	return { form: 'archive' as const, archived };
}
