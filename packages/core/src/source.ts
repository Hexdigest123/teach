/**
 * The vocabulary of a course's sources and of who may read them (docs 05 and 06). The
 * database keeps each list as a check constraint; the rules here decide what a member of a
 * course is shown.
 */

import { canDoInCourse } from './course-policy';

export const courseMemberRoles = ['owner', 'editor', 'learner'] as const;
export type CourseMemberRole = (typeof courseMemberRoles)[number];

export const sourceKinds = ['lecture', 'sheet', 'solution', 'exam', 'code', 'other'] as const;
export type SourceKind = (typeof sourceKinds)[number];

/** What an old exam is used for. Each has exactly one use (docs 06, "Exam roles"). */
export const examRoles = ['mock', 'calibration', 'practice'] as const;
export type ExamRole = (typeof examRoles)[number];

/** Where a source is in the pipeline. Upload leaves it at `uploaded`; the parser moves it on. */
export const parseStatuses = ['uploaded', 'queued', 'parsing', 'parsed', 'failed'] as const;
export type ParseStatus = (typeof parseStatuses)[number];

/** The limits of an upload. The server enforces them, and the form tells the person. */
export const UPLOAD_LIMITS = {
	/** The largest single file. */
	maxFileBytes: 50 * 1024 * 1024,
	/** The most files in one upload. */
	maxFiles: 20,
	/** The most bytes in one upload request. The server of the app must accept a body this large. */
	maxRequestBytes: 200 * 1024 * 1024,
	/** The most bytes of all sources of one course. */
	maxCourseBytes: 500 * 1024 * 1024,
	/** The most entries of one zip archive, folders included. Each file of it becomes a source. */
	maxArchiveEntries: 1000
} as const;

export function isSourceKind(value: unknown): value is SourceKind {
	return typeof value === 'string' && (sourceKinds as readonly string[]).includes(value);
}

export function isExamRole(value: unknown): value is ExamRole {
	return typeof value === 'string' && (examRoles as readonly string[]).includes(value);
}

/**
 * The role to suggest for the next old exam, given the roles that the exams of the course
 * already have: one `mock` first, then one `practice`, then one `calibration`, and `practice`
 * for the rest. One exam gives `mock`; two give `mock` and `practice`; three give one of each.
 */
export function recommendExamRole(existing: readonly ExamRole[]): ExamRole {
	if (!existing.includes('mock')) return 'mock';
	if (!existing.includes('practice')) return 'practice';
	if (!existing.includes('calibration')) return 'calibration';
	return 'practice';
}

const patterns: readonly [RegExp, SourceKind][] = [
	[/klausur|pr(ü|ue?)fung|exam|altklausur/i, 'exam'],
	[/l(ö|oe?)sung|solution|musterl|answers?\b/i, 'solution'],
	[/blatt|(ü|ue?)bung|aufgabe|sheet|exercise|homework|problem/i, 'sheet'],
	[/\.(py|ipynb)$/i, 'code']
];

/** A first guess at the kind of a file from its name. The owner has the last word. */
export function guessSourceKind(filename: string): SourceKind {
	for (const [pattern, kind] of patterns) if (pattern.test(filename)) return kind;
	return 'lecture';
}

/**
 * The kind of a file inside a zip archive: what its path inside the archive says when it says
 * exam, solution or sheet (`solution/run.py`, `Aufgabenstellung.pdf`), else the kind of the
 * archive. A Python file of a solution archive is a solution, not just code.
 */
export function guessArchiveMemberKind(path: string, archiveKind: SourceKind): SourceKind {
	const guessed = guessSourceKind(path);
	return guessed === 'exam' || guessed === 'solution' || guessed === 'sheet'
		? guessed
		: archiveKind;
}

/** What decides whether a source may be read: the two columns the owner set. */
export interface SourceAccess {
	kind: SourceKind;
	examRole: ExamRole | null;
}

/** Who may add, classify and remove sources. */
export function canManageSources(role: CourseMemberRole): boolean {
	return canDoInCourse(role, 'manage_sources');
}

/**
 * Whether a member with `role` may be served the content of a source.
 *
 * - The held-out mock exam (and an exam without a role, which counts as one) is served to
 *   nobody: it is content of an exam that a learner has not yet sat.
 * - Calibration and practice exams are for the people who build the course, not for learners.
 * - A learner is served no exam at all, whatever its role says.
 */
export function canReadSource(role: CourseMemberRole, source: SourceAccess): boolean {
	if (source.kind === 'exam' || source.examRole !== null) {
		if (source.examRole === null || source.examRole === 'mock') return false;
		return canManageSources(role);
	}
	return true;
}
