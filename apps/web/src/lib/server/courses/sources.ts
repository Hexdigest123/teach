import { fail } from '@sveltejs/kit';
import {
	canReadSource,
	guessSourceKind,
	isExamRole,
	isSourceKind,
	recommendExamRole,
	UPLOAD_LIMITS,
	type ExamRole,
	type ParseStatus,
	type SourceKind
} from '@teach/core';
import {
	classifySourceDocument,
	deleteSourceDocument,
	findSourceDocument,
	insertSourceDocument,
	listSourceDocuments,
	type Db
} from '@teach/db';
import {
	acceptedExtensions,
	noopScanner,
	prepareUpload,
	sourceKey,
	type StorageDriver,
	type UploadProblem,
	type VirusScanner
} from '@teach/storage';
import { requireSourceManager, isId, type CourseEvent } from './access.ts';
import { notifySourceUploaded } from './parse-hook.ts';

export interface SourceDeps {
	db: Db;
	storage: StorageDriver;
	scanner?: VirusScanner;
}

/** A source as the sources page shows it. The key in storage and the hash stay on the server. */
export interface SourceRow {
	id: string;
	filename: string;
	kind: SourceKind;
	examRole: ExamRole | null;
	mime: string;
	bytes: number;
	parseStatus: ParseStatus;
	pageCount: number | null;
	uploadedAt: string;
	/** Whether the file can be opened: the held-out mock exam cannot, by anyone. */
	openable: boolean;
}

/** The sources of a course, for the people who build it. */
export async function loadSources(deps: SourceDeps, event: CourseEvent, courseId: string) {
	const { membership, role } = await requireSourceManager(deps.db, event, courseId);
	const documents = await listSourceDocuments(deps.db, courseId);
	const sources: SourceRow[] = documents.map((document) => ({
		id: document.id,
		filename: document.filename,
		kind: document.kind,
		examRole: document.examRole,
		mime: document.mime,
		bytes: document.bytes,
		parseStatus: document.parseStatus,
		pageCount: document.pageCount,
		uploadedAt: document.createdAt.toISOString(),
		openable: canReadSource(role, document)
	}));
	return {
		course: { id: membership.course.id, title: membership.course.title },
		sources,
		recommendedExamRole: recommendExamRole(
			documents.flatMap((document) => (document.examRole === null ? [] : [document.examRole]))
		),
		accept: [...acceptedExtensions],
		limits: {
			maxFileBytes: UPLOAD_LIMITS.maxFileBytes,
			maxFiles: UPLOAD_LIMITS.maxFiles,
			maxRequestBytes: UPLOAD_LIMITS.maxRequestBytes,
			maxCourseBytes: UPLOAD_LIMITS.maxCourseBytes
		},
		usedBytes: documents.reduce((sum, document) => sum + document.bytes, 0)
	};
}

/** Why a whole upload did nothing, or why one file of it was not stored. */
export type UploadRefusal =
	'no_files' | 'too_many_files' | 'request_too_large' | 'course_full' | 'unreadable';

export type FileOutcome =
	| { name: string; status: 'stored'; kind: SourceKind; examRole: ExamRole | null }
	| { name: string; status: 'duplicate' }
	| { name: string; status: 'refused'; problem: UploadProblem }
	| { name: string; status: 'failed' };

/** A text field of a form, or an empty string when it is missing or is a file. */
function field(data: FormData, name: string): string {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
}

const hasFileBody = (value: FormDataEntryValue): value is File => typeof value !== 'string';

/**
 * Stores the files of one upload and records each as a source in state `uploaded`. Every file is
 * checked on its own (size, type by its bytes, scan): one that fails does not stop the others.
 * The form carries three lists of the same length, in the same order: `file`, `kind` and
 * `examRole`.
 */
export async function uploadSourcesAction(deps: SourceDeps, event: CourseEvent, courseId: string) {
	const { user } = await requireSourceManager(deps.db, event, courseId);

	// Refuse a body that is far too large before reading any of it.
	const declared = Number(event.request.headers.get('content-length') ?? 0);
	if (declared > UPLOAD_LIMITS.maxRequestBytes + 1024 * 1024)
		return fail(413, { form: 'upload' as const, refusal: 'request_too_large' as const });

	let data: FormData;
	try {
		data = await event.request.formData();
	} catch {
		return fail(400, { form: 'upload' as const, refusal: 'unreadable' as const });
	}
	const files = data.getAll('file').filter(hasFileBody);
	const kinds = data.getAll('kind').map((value) => (typeof value === 'string' ? value : ''));
	const roles = data.getAll('examRole').map((value) => (typeof value === 'string' ? value : ''));

	if (files.length === 0)
		return fail(400, { form: 'upload' as const, refusal: 'no_files' as const });
	if (files.length > UPLOAD_LIMITS.maxFiles)
		return fail(400, { form: 'upload' as const, refusal: 'too_many_files' as const });
	if (files.reduce((sum, file) => sum + file.size, 0) > UPLOAD_LIMITS.maxRequestBytes)
		return fail(413, { form: 'upload' as const, refusal: 'request_too_large' as const });

	const existing = await listSourceDocuments(deps.db, courseId);
	let used = existing.reduce((sum, document) => sum + document.bytes, 0);
	if (used + files.reduce((sum, file) => sum + file.size, 0) > UPLOAD_LIMITS.maxCourseBytes)
		return fail(400, { form: 'upload' as const, refusal: 'course_full' as const });

	const knownHashes = new Set(existing.map((document) => document.sha256));
	const examRoles: ExamRole[] = existing.flatMap((document) =>
		document.examRole === null ? [] : [document.examRole]
	);
	const outcomes: FileOutcome[] = [];

	for (const [index, file] of files.entries()) {
		const name = file.name;
		if (file.size > UPLOAD_LIMITS.maxFileBytes) {
			outcomes.push({ name, status: 'refused', problem: 'too_large' });
			continue;
		}
		try {
			const prepared = await prepareUpload(
				{ filename: name, bytes: new Uint8Array(await file.arrayBuffer()) },
				{ maxBytes: UPLOAD_LIMITS.maxFileBytes, scanner: deps.scanner ?? noopScanner }
			);
			if (!prepared.ok) {
				outcomes.push({ name, status: 'refused', problem: prepared.problem });
				continue;
			}
			const upload = prepared.file;
			if (knownHashes.has(upload.sha256)) {
				outcomes.push({ name, status: 'duplicate' });
				continue;
			}

			const kind = isSourceKind(kinds[index]) ? kinds[index] : guessSourceKind(upload.filename);
			const examRole =
				kind === 'exam'
					? isExamRole(roles[index])
						? roles[index]
						: recommendExamRole(examRoles)
					: null;

			const key = sourceKey(courseId, upload.sha256, upload.type.extension);
			await deps.storage.put(key, upload.bytes);
			try {
				const { document, created } = await insertSourceDocument(deps.db, {
					courseId,
					kind,
					examRole,
					filename: upload.filename,
					mime: upload.type.mime,
					bytes: upload.bytes.length,
					sha256: upload.sha256,
					storageKey: key,
					uploadedBy: user.id
				});
				if (!created) {
					outcomes.push({ name, status: 'duplicate' });
					continue;
				}
				knownHashes.add(upload.sha256);
				used += upload.bytes.length;
				if (examRole !== null) examRoles.push(examRole);
				outcomes.push({ name, status: 'stored', kind, examRole });
				await notifySourceUploaded({
					courseId,
					documentId: document.id,
					kind,
					mime: document.mime,
					storageKey: key
				});
			} catch (error) {
				await deps.storage.delete(key).catch(() => undefined);
				throw error;
			}
		} catch {
			outcomes.push({ name, status: 'failed' });
		}
	}

	const stored = outcomes.some((outcome) => outcome.status === 'stored');
	const duplicated = outcomes.some((outcome) => outcome.status === 'duplicate');
	const result = { form: 'upload' as const, outcomes };
	return stored || duplicated ? result : fail(400, result);
}

export type SourceProblem = 'invalid_source' | 'not_found' | 'failed';

/** Sets what a source is and, for an exam, what it is used for. */
export async function classifySourceAction(deps: SourceDeps, event: CourseEvent, courseId: string) {
	await requireSourceManager(deps.db, event, courseId);
	const data = await event.request.formData().catch(() => new FormData());
	const documentId = field(data, 'documentId');
	const kind = field(data, 'kind');
	if (!isId(documentId) || !isSourceKind(kind))
		return fail(400, { form: 'classify' as const, problem: 'invalid_source' as const });

	const current = await findSourceDocument(deps.db, courseId, documentId);
	if (current === undefined)
		return fail(404, { form: 'classify' as const, problem: 'not_found' as const });

	const requested = field(data, 'examRole');
	let examRole: ExamRole | null = null;
	if (kind === 'exam') {
		if (isExamRole(requested)) examRole = requested;
		else {
			const others = (await listSourceDocuments(deps.db, courseId)).flatMap((document) =>
				document.id === documentId || document.examRole === null ? [] : [document.examRole]
			);
			examRole = recommendExamRole(others);
		}
	}
	try {
		await classifySourceDocument(deps.db, courseId, documentId, kind, examRole);
	} catch {
		return fail(500, { form: 'classify' as const, problem: 'failed' as const });
	}
	return { form: 'classify' as const, filename: current.filename };
}

/** Removes a source and its file. */
export async function removeSourceAction(deps: SourceDeps, event: CourseEvent, courseId: string) {
	await requireSourceManager(deps.db, event, courseId);
	const data = await event.request.formData().catch(() => new FormData());
	const documentId = field(data, 'documentId');
	if (!isId(documentId))
		return fail(400, { form: 'remove' as const, problem: 'invalid_source' as const });
	const removed = await deleteSourceDocument(deps.db, courseId, documentId);
	if (removed === undefined)
		return fail(404, { form: 'remove' as const, problem: 'not_found' as const });
	await deps.storage.delete(removed.storageKey).catch(() => undefined);
	return { form: 'remove' as const, filename: removed.filename };
}
