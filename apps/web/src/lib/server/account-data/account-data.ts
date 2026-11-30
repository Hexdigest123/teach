import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import {
	AccountDeletionBlocked,
	auditPseudonym,
	deleteAccountData,
	findAccountExport,
	listAccountExports,
	listPasskeys,
	listBlockingCourses,
	requestAccountExport,
	transferCourseOwnership,
	type AccountExport,
	type Db
} from '@teach/db';
import type { StorageDriver } from '@teach/storage';
import { z } from 'zod';
import type { EventAudit } from '../auth/audit.ts';
import { requireUser } from '../auth/guard.ts';
import type { StepUp } from '../auth/step-up.ts';

/** What the pages and routes of the account data read of a request. */
export type DataEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress' | 'cookies'
>;

export interface AccountDataDeps {
	db: Db;
	storage: StorageDriver;
	/** The step-up check: asked for before an export is built, a course is handed over or an account goes. */
	stepUp: Pick<StepUp, 'require'>;
	/** Writes an audit entry for what the person behind the request did. */
	audit: (event: DataEvent, entry: EventAudit) => Promise<void>;
	/** Writes an entry that names nobody: the account it is about is gone. */
	auditAnonymous: (event: DataEvent, entry: EventAudit) => Promise<void>;
	/** Queues the build of an archive. */
	enqueueExport: (input: { exportId: string; userId: string }) => Promise<void>;
	/** Ends every session of a person, in this browser and elsewhere. */
	endSessions: (event: DataEvent, userId: string) => Promise<void>;
	now?: () => Date;
}

const nowOf = (deps: AccountDataDeps) => (deps.now ?? (() => new Date()))();

export interface ExportView {
	id: string;
	status: AccountExport['status'];
	bytes: number | null;
	createdAt: string;
	expiresAt: string | null;
}

const viewOf = (row: AccountExport, now: Date): ExportView => ({
	id: row.id,
	// A file past its time is gone for the person even before the sweep removes it.
	status:
		row.status === 'ready' && row.expiresAt !== null && row.expiresAt <= now
			? 'failed'
			: row.status,
	bytes: row.bytes,
	createdAt: row.createdAt.toISOString(),
	expiresAt: row.expiresAt?.toISOString() ?? null
});

/** The page: past exports, and the courses that stand in the way of a deletion. */
export async function loadAccountData(deps: AccountDataDeps, event: DataEvent) {
	const user = requireUser(event);
	const now = nowOf(deps);
	const [exports, blocking, passkeys] = await Promise.all([
		listAccountExports(deps.db, user.id),
		listBlockingCourses(deps.db, user.id),
		listPasskeys(deps.db, user.id)
	]);
	return {
		// The confirmation dialog of the step-up mails its code to this address.
		email: user.email,
		timeZone: user.timeZone,
		hasPasskey: passkeys.length > 0,
		exports: exports.map((row) => viewOf(row, now)),
		pending: exports.some((row) => row.status === 'queued' || row.status === 'building'),
		blocking
	};
}

export type DataForm = 'export' | 'handover' | 'delete';
export type DataProblem = 'invalid_form' | 'confirmation' | 'blocked' | 'not_found' | 'failed';

const statuses: Record<DataProblem, number> = {
	invalid_form: 400,
	confirmation: 400,
	blocked: 409,
	not_found: 404,
	failed: 500
};

function refuse(form: DataForm, problem: DataProblem) {
	return fail(statuses[problem], { form, problem });
}

const idSchema = z.uuid();

function field(data: FormData, name: string): string {
	const value = data.get(name);
	return typeof value === 'string' ? value.slice(0, 320) : '';
}

/** Asks for an archive of the person's data. Step-up first; a second click joins the first request. */
export async function requestExportAction(deps: AccountDataDeps, event: DataEvent) {
	const user = requireUser(event);
	await deps.stepUp.require(event);
	const { export: row, created } = await requestAccountExport(deps.db, user.id);
	if (created) {
		await deps.enqueueExport({ exportId: row.id, userId: user.id });
		await deps.audit(event, {
			action: 'account.export_request',
			entityType: 'account_export',
			entityId: row.id,
			detail: {}
		});
	}
	return { form: 'export', done: true } as const;
}

/**
 * The file of a finished export, for the person it belongs to alone. Another person's id, an
 * export that is not ready and one that is past its time are all the same 404.
 */
export async function downloadExport(deps: AccountDataDeps, event: DataEvent, id: string) {
	const user = requireUser(event);
	if (!idSchema.safeParse(id).success) error(404, 'Not found');
	const row = await findAccountExport(deps.db, user.id, id);
	if (
		!row ||
		row.status !== 'ready' ||
		row.storageKey === null ||
		row.expiresAt === null ||
		row.expiresAt <= nowOf(deps)
	) {
		error(404, 'Not found');
	}
	const file = await deps.storage.open(row.storageKey).catch(() => null);
	if (file === null) error(404, 'Not found');
	await deps.audit(event, {
		action: 'account.export_download',
		entityType: 'account_export',
		entityId: row.id,
		detail: {}
	});
	return new Response(file.stream, {
		headers: {
			'content-type': 'application/zip',
			'content-length': String(file.size),
			'content-disposition': `attachment; filename="teach-data-${row.createdAt.toISOString().slice(0, 10)}.zip"`,
			'cache-control': 'private, no-store',
			'x-content-type-options': 'nosniff'
		}
	});
}

/** Gives a course of the person to one of its other members. */
export async function handOverAction(deps: AccountDataDeps, event: DataEvent) {
	const user = requireUser(event);
	const data = await event.request.formData();
	const courseId = idSchema.safeParse(field(data, 'course'));
	const memberId = idSchema.safeParse(field(data, 'member'));
	if (!courseId.success || !memberId.success) return refuse('handover', 'invalid_form');
	await deps.stepUp.require(event);
	const moved = await transferCourseOwnership(deps.db, courseId.data, user.id, memberId.data);
	if (!moved) return refuse('handover', 'not_found');
	await deps.audit(event, {
		action: 'course.ownership_transfer',
		entityType: 'course',
		entityId: courseId.data,
		detail: { to: memberId.data }
	});
	return { form: 'handover', done: true } as const;
}

/**
 * Deletes the account of the signed-in person. The address has to be typed (the check that this
 * is meant), then the step-up check, then the removal of the data in one transaction, then
 * the files, then every session. A course the person owns that others are in stops it.
 */
export async function deleteAccountAction(deps: AccountDataDeps, event: DataEvent) {
	const user = requireUser(event);
	const data = await event.request.formData();
	if (field(data, 'email').trim().toLowerCase() !== user.email) {
		return refuse('delete', 'confirmation');
	}
	if ((await listBlockingCourses(deps.db, user.id)).length > 0) return refuse('delete', 'blocked');
	await deps.stepUp.require(event);

	let removal;
	try {
		removal = await deleteAccountData(deps.db, user.id);
	} catch (cause) {
		if (cause instanceof AccountDeletionBlocked) return refuse('delete', 'blocked');
		throw cause;
	}
	// The data is gone. A file that cannot be removed is counted in the audit entry, not kept
	// silent; the rows that named it are gone, so the backup sweep is what finds it.
	let filesFailed = 0;
	for (const key of removal.keys) {
		await deps.storage.delete(key).catch(() => {
			filesFailed++;
		});
	}
	await deps.auditAnonymous(event, {
		action: 'account.delete',
		entityType: 'user',
		entityId: auditPseudonym(user.id),
		detail: { ...removal.counts, files_failed: filesFailed }
	});
	await deps.endSessions(event, user.id);
	redirect(303, '/sign-in');
}
