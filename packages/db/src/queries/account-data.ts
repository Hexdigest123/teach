import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Db, Executor } from '../client';
import {
	accountExport,
	attempt,
	attemptAsset,
	course,
	courseMember,
	mockSitting,
	sourceDocument,
	sourcePage,
	user
} from '../schema';
import {
	accountDataPlan,
	exportedTables,
	type AccountTableName,
	type AccountTablePlan
} from './account-data-plan';

const identifier = (name: string) => sql.identifier(name);

/** The rows of one table that belong to a person, as JSON objects, without the omitted columns. */
async function rowsOf(db: Executor, table: AccountTableName, userId: string): Promise<unknown[]> {
	const plan: AccountTablePlan = accountDataPlan[table];
	if (plan.scope === undefined) return [];
	const omit = plan.omit ?? [];
	// The scope is written in this package, with `$1` for the person; it is split at the marker so
	// that the identifier travels as a parameter.
	const [before, ...rest] = plan.scope.split('$1');
	const where = sql.join(
		[sql.raw(before ?? ''), ...rest.flatMap((part) => [sql`${userId}::uuid`, sql.raw(part)])],
		sql.raw('')
	);
	const removed =
		omit.length === 0
			? sql``
			: sql` - ${sql.raw(`array[${omit.map((c) => `'${c}'`).join(',')}]::text[]`)}`;
	const result = await db.execute(
		sql`select to_jsonb(t)${removed} as row from ${identifier(table)} t where ${where} order by 1`
	);
	return (result.rows as { row: unknown }[]).map((entry) => entry.row);
}

/** A file that belongs to the person and goes into their archive. */
export interface AccountFile {
	/** The key in storage. */
	key: string;
	/** The path inside the archive. */
	path: string;
	bytes: number;
}

export interface AccountData {
	/** The rows of every exported table, by table name. */
	tables: Record<string, unknown[]>;
	files: AccountFile[];
}

const safeName = (name: string) => name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 80) || 'file';

/**
 * Everything the app holds about a person that can be given to them: the rows of every table of
 * the plan that has a scope, and the list of their files (handwriting photos, and the uploads of
 * their own courses and of those they uploaded). Reads only.
 */
export async function collectAccountData(db: Executor, userId: string): Promise<AccountData> {
	const tables: Record<string, unknown[]> = {};
	// A table of another package that is not merged yet is in the plan and not in the database.
	const present = new Set(
		(
			(await db.execute(sql`select tablename from pg_tables where schemaname = current_schema()`))
				.rows as { tablename: string }[]
		).map((row) => row.tablename)
	);
	for (const table of exportedTables) {
		if (present.has(table)) tables[table] = await rowsOf(db, table, userId);
	}

	const files: AccountFile[] = [];
	const photos = await db
		.select({
			key: attemptAsset.storageKey,
			attemptId: attemptAsset.attemptId,
			captureId: attemptAsset.captureId,
			page: attemptAsset.page,
			bytes: attemptAsset.sizeBytes,
			mediaType: attemptAsset.mediaType
		})
		.from(attemptAsset)
		.where(eq(attemptAsset.userId, userId))
		.orderBy(asc(attemptAsset.createdAt), asc(attemptAsset.id));
	for (const photo of photos) {
		if (photo.key === null) continue;
		const extension = photo.mediaType === 'image/png' ? 'png' : 'jpg';
		files.push({
			key: photo.key,
			path: `files/photos/${photo.attemptId ?? photo.captureId}/${photo.page}.${extension}`,
			bytes: photo.bytes
		});
	}
	const documents = await db
		.select({
			id: sourceDocument.id,
			key: sourceDocument.storageKey,
			filename: sourceDocument.filename,
			bytes: sourceDocument.bytes
		})
		.from(sourceDocument)
		.innerJoin(course, eq(course.id, sourceDocument.courseId))
		.where(
			sql`(${sourceDocument.uploadedBy} = ${userId} or ${course.ownerId} = ${userId}) and ${course.deletedAt} is null`
		)
		.orderBy(asc(sourceDocument.createdAt), asc(sourceDocument.id));
	for (const document of documents) {
		files.push({
			key: document.key,
			path: `files/uploads/${document.id}-${safeName(document.filename)}`,
			bytes: document.bytes
		});
	}
	return { tables, files };
}

export interface BlockingCourse {
	id: string;
	title: string;
	/** Members other than the owner, who can take the course over. */
	members: { id: string; name: string; role: string }[];
}

/**
 * The courses that stop the deletion of an account: courses the person owns that are not deleted
 * and that other people are members of. The owner hands the course over first. A course nobody
 * else is in goes with the account.
 */
export async function listBlockingCourses(db: Executor, userId: string): Promise<BlockingCourse[]> {
	const rows = await db
		.select({
			courseId: course.id,
			title: course.title,
			memberId: user.id,
			name: user.name,
			role: courseMember.role
		})
		.from(course)
		.innerJoin(
			courseMember,
			and(eq(courseMember.courseId, course.id), ne(courseMember.userId, userId))
		)
		.innerJoin(user, eq(user.id, courseMember.userId))
		.where(and(eq(course.ownerId, userId), isNull(course.deletedAt)))
		.orderBy(asc(course.createdAt), asc(course.id), asc(user.name), asc(user.id));
	const courses = new Map<string, BlockingCourse>();
	for (const row of rows) {
		const entry = courses.get(row.courseId) ?? { id: row.courseId, title: row.title, members: [] };
		entry.members.push({ id: row.memberId, name: row.name, role: row.role });
		courses.set(row.courseId, entry);
	}
	return [...courses.values()];
}

/** Hands a course to another member, who becomes its owner; the old owner stays an editor. */
export async function transferCourseOwnership(
	db: Db,
	courseId: string,
	fromUserId: string,
	toUserId: string
): Promise<boolean> {
	return db.transaction(async (tx) => {
		const [target] = await tx
			.select({ userId: courseMember.userId })
			.from(courseMember)
			.where(and(eq(courseMember.courseId, courseId), eq(courseMember.userId, toUserId)));
		if (!target || fromUserId === toUserId) return false;
		const moved = await tx
			.update(course)
			.set({ ownerId: toUserId })
			.where(and(eq(course.id, courseId), eq(course.ownerId, fromUserId)))
			.returning({ id: course.id });
		if (moved.length === 0) return false;
		await tx
			.update(courseMember)
			.set({ role: 'owner' })
			.where(and(eq(courseMember.courseId, courseId), eq(courseMember.userId, toUserId)));
		await tx
			.update(courseMember)
			.set({ role: 'editor' })
			.where(and(eq(courseMember.courseId, courseId), eq(courseMember.userId, fromUserId)));
		return true;
	});
}

export class AccountDeletionBlocked extends Error {
	readonly courses: BlockingCourse[];
	constructor(courses: BlockingCourse[]) {
		super('account_deletion_blocked');
		this.name = 'AccountDeletionBlocked';
		this.courses = courses;
	}
}

export interface AccountDeletion {
	/** Storage keys of every file that belonged to the person; to be removed after the commit. */
	keys: string[];
	/** How many rows and files went, by family; no content. */
	counts: { courses: number; photos: number; exports: number; uploads: number };
}

/**
 * The pseudonym that stands in for a deleted person in the audit log: a hash of the identifier,
 * so that the entries of one person stay together and lead nowhere.
 */
export const auditPseudonym = (userId: string): string =>
	`deleted:${createHash('sha256').update(userId).digest('hex').slice(0, 16)}`;

/**
 * Removes a person and everything that belongs to them, in one transaction (the files are the
 * caller's to remove with the returned keys, once it has committed):
 *
 * 1. refuses while the person owns a course that others are in (`AccountDeletionBlocked`);
 * 2. anonymises the audit entries that name them (their identifier and address become a
 *    pseudonym; the entry stays);
 * 3. removes the jobs, invitations to their address and pending codes that carry no foreign key;
 * 4. removes the courses they own with their content, and the person, whose rows in every other
 *    table follow by their foreign keys (`accountDataPlan` names them).
 */
export async function deleteAccountData(db: Db, userId: string): Promise<AccountDeletion> {
	return db.transaction(async (tx) => {
		const [person] = await tx
			.select({ id: user.id, email: user.email })
			.from(user)
			.where(eq(user.id, userId))
			.for('update');
		if (!person) return { keys: [], counts: { courses: 0, photos: 0, exports: 0, uploads: 0 } };

		const blocking = await listBlockingCourses(tx, userId);
		if (blocking.length > 0) throw new AccountDeletionBlocked(blocking);

		const keys = new Set<string>();
		const photos = await tx
			.select({ key: attemptAsset.storageKey })
			.from(attemptAsset)
			.where(eq(attemptAsset.userId, userId));
		let photoCount = 0;
		for (const { key } of photos) {
			if (key === null) continue;
			keys.add(key);
			photoCount++;
		}
		const exports = await tx
			.select({ key: accountExport.storageKey })
			.from(accountExport)
			.where(eq(accountExport.userId, userId));
		let exportCount = 0;
		for (const { key } of exports) {
			if (key === null) continue;
			keys.add(key);
			exportCount++;
		}

		const owned = (
			await tx.select({ id: course.id }).from(course).where(eq(course.ownerId, userId))
		).map((row) => row.id);
		let uploadCount = 0;
		if (owned.length > 0) {
			const documents = await tx
				.select({
					courseId: sourceDocument.courseId,
					key: sourceDocument.storageKey,
					sha: sourceDocument.sha256
				})
				.from(sourceDocument)
				.where(inArray(sourceDocument.courseId, owned));
			for (const document of documents) {
				keys.add(document.key);
				uploadCount++;
				// The parser writes `parsed.md` next to the original, under the same hash.
				keys.add(`courses/${document.courseId}/sources/${document.sha}/parsed.md`);
			}
			const pages = await tx
				.select({ key: sourcePage.imageKey })
				.from(sourcePage)
				.where(inArray(sourcePage.courseId, owned));
			for (const { key } of pages) if (key !== null) keys.add(key);
		}

		// Audit entries: the identifier and the address turn into a pseudonym. The trigger allows
		// this change only inside a transaction that says so, and only for these two columns.
		await tx.execute(sql`select set_config('teach.audit_anonymise', 'on', true)`);
		const alias = auditPseudonym(person.id);
		await tx.execute(sql`
			update audit_log
			set entity_id = replace(replace(entity_id, ${person.id}, ${alias}), ${person.email}, 'deleted'),
				detail = replace(replace(detail::text, ${person.id}, ${alias}), ${person.email}, 'deleted')::jsonb
			where position(${person.id} in coalesce(entity_id, '')) > 0
				or position(${person.email} in coalesce(entity_id, '')) > 0
				or position(${person.id} in detail::text) > 0
				or position(${person.email} in detail::text) > 0
		`);
		await tx.execute(sql`select set_config('teach.audit_anonymise', 'off', true)`);

		await tx.execute(
			sql`delete from job_run where user_id = ${person.id}::uuid or entity_id = ${person.id}`
		);
		await tx.execute(sql`delete from invitation where email = ${person.email}`);
		await tx.execute(sql`delete from course_invitation where email = ${person.email}`);
		await tx.execute(
			sql`delete from verification where position(${person.email} in identifier) > 0`
		);

		// Rows that refer to a study session without a cascade (`no action`) go first: when a user or
		// a course is deleted the sessions and these rows are removed by separate cascades, and the
		// database checks the key of the first one before the second has run.
		await tx.delete(mockSitting).where(eq(mockSitting.userId, userId));
		await tx.delete(attempt).where(eq(attempt.userId, userId));
		if (owned.length > 0) {
			await tx.delete(mockSitting).where(inArray(mockSitting.courseId, owned));
			await tx.delete(attempt).where(inArray(attempt.courseId, owned));
			await tx.delete(course).where(inArray(course.id, owned));
		}
		await tx.delete(user).where(eq(user.id, userId));

		return {
			keys: [...keys],
			counts: {
				courses: owned.length,
				photos: photoCount,
				exports: exportCount,
				uploads: uploadCount
			}
		};
	});
}
