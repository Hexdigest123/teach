import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db, Executor } from '../client';
import { courseMember, enrollment, itemTemplate } from '../schema';

/** The version of the file format; an import refuses another one. */
export const SNAPSHOT_FORMAT = 1;

/**
 * The tables that make up the content of a course, parents before children, each with the rows
 * that belong to the course (`$1` is its id). What people did in the course (attempts, states,
 * passes of the lesson path, game), its jobs and its model calls are not content and stay behind.
 */
export const snapshotPlan = [
	{ table: 'course', scope: 'id = $1' },
	{ table: 'source_document', scope: 'course_id = $1' },
	{ table: 'document_draft', scope: 'course_id = $1' },
	{ table: 'source_page', scope: 'course_id = $1' },
	{ table: 'source_chunk', scope: 'course_id = $1' },
	{ table: 'source_task', scope: 'course_id = $1' },
	{ table: 'skill', scope: 'course_id = $1' },
	{ table: 'skill_edge', scope: 'course_id = $1' },
	{ table: 'unit', scope: 'course_id = $1' },
	{ table: 'unit_skill', scope: 'unit_id in (select id from unit where course_id = $1)' },
	{ table: 'misconception', scope: 'skill_id in (select id from skill where course_id = $1)' },
	{ table: 'source_task_skill', scope: 'skill_id in (select id from skill where course_id = $1)' },
	{ table: 'item_template', scope: 'course_id = $1' },
	{
		table: 'template_skill',
		scope: 'template_id in (select id from item_template where course_id = $1)'
	},
	{
		table: 'formal_statement',
		scope: 'template_id in (select id from item_template where course_id = $1)'
	},
	{ table: 'item', scope: 'course_id = $1' },
	{ table: 'item_skill', scope: 'item_id in (select id from item where course_id = $1)' },
	{ table: 'mock_exam', scope: 'course_id = $1' },
	{ table: 'mock_exam_part', scope: 'course_id = $1' }
] as const;

export type SnapshotTable = (typeof snapshotPlan)[number]['table'];

/** The columns that name a person. On import every one of them becomes the new owner. */
const personColumns: Partial<Record<SnapshotTable, string[]>> = {
	course: ['owner_id'],
	source_document: ['uploaded_by'],
	formal_statement: ['approved_by'],
	mock_exam: ['created_by']
};

/** The columns that hold a key of the file storage. */
const fileColumns: Partial<Record<SnapshotTable, string[]>> = {
	source_document: ['storage_key'],
	source_page: ['image_key']
};

type Row = Record<string, unknown>;

export interface CourseSnapshot {
	format: typeof SNAPSHOT_FORMAT;
	exportedAt: string;
	course: { id: string; title: string };
	/** The people the rows name; they are not part of the snapshot. */
	people: string[];
	/** The storage keys of the files of the course. */
	files: string[];
	tables: Record<SnapshotTable, Row[]>;
}

const scoped = (scope: string, courseId: string) => {
	const [before, ...rest] = scope.split('$1');
	return sql.join(
		[sql.raw(before ?? ''), ...rest.flatMap((part) => [sql`${courseId}::uuid`, sql.raw(part)])],
		sql.raw('')
	);
};

/** Reads the content of a course. Reads only. */
export async function exportCourseSnapshot(
	db: Executor,
	courseId: string,
	now: Date = new Date()
): Promise<CourseSnapshot | undefined> {
	const tables = {} as Record<SnapshotTable, Row[]>;
	for (const { table, scope } of snapshotPlan) {
		const result = await db.execute(
			sql`select to_jsonb(t) as row from ${sql.identifier(table)} t where ${scoped(scope, courseId)}`
		);
		tables[table] = (result.rows as { row: Row }[]).map((entry) => entry.row);
	}
	const [course] = tables.course;
	if (course === undefined) return undefined;
	const people = new Set<string>();
	const files = new Set<string>();
	for (const { table } of snapshotPlan) {
		for (const row of tables[table]) {
			for (const column of personColumns[table] ?? []) {
				if (typeof row[column] === 'string') people.add(row[column]);
			}
			for (const column of fileColumns[table] ?? []) {
				if (typeof row[column] === 'string') files.add(row[column]);
			}
		}
	}
	return {
		format: SNAPSHOT_FORMAT,
		exportedAt: now.toISOString(),
		course: { id: course.id as string, title: course.title as string },
		people: [...people].sort(),
		files: [...files].sort(),
		tables
	};
}

const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const timeOf = (id: string) => parseInt(id.replaceAll('-', '').slice(0, 12), 16);

/**
 * The id moved forward in time by `shiftMs`: the UUID v7 time of its first 48 bits grows, the
 * rest stays. Moving every id of a snapshot by the same amount keeps their order, which the
 * database relies on (a confusable edge goes from the smaller id to the larger).
 */
export function shiftedId(old: string, shiftMs: number): string {
	const hex = old.replaceAll('-', '');
	const out = `${(timeOf(old) + shiftMs).toString(16).padStart(12, '0')}${hex.slice(12)}`;
	return `${out.slice(0, 8)}-${out.slice(8, 12)}-${out.slice(12, 16)}-${out.slice(16, 20)}-${out.slice(20)}`;
}

/**
 * The snapshot with a new id for every row that has one and the owner for every person. Ids
 * are replaced wherever they appear: in keys, in JSON and in storage keys. The new ids carry
 * the time of the import, so two imports never share one.
 */
export function remapSnapshot(
	snapshot: CourseSnapshot,
	ownerId: string,
	nowMs: number = Date.now()
): { snapshot: CourseSnapshot; ids: Map<string, string> } {
	const own: string[] = [];
	for (const { table } of snapshotPlan) {
		for (const row of snapshot.tables[table] ?? []) {
			if (typeof row.id === 'string') own.push(row.id);
		}
	}
	const earliest = Math.min(...own.map(timeOf));
	const shift = Math.max(1, nowMs - earliest);
	const ids = new Map<string, string>();
	for (const id of own) ids.set(id, shiftedId(id, shift));
	for (const person of snapshot.people) ids.set(person, ownerId);
	const text = JSON.stringify(snapshot).replace(uuidPattern, (found) => ids.get(found) ?? found);
	return { snapshot: JSON.parse(text) as CourseSnapshot, ids };
}

/** Tasks that belong to another task come after it. */
function parentsFirst(rows: Row[]): Row[] {
	const byId = new Map(rows.map((row) => [row.id as string, row]));
	const out: Row[] = [];
	const placed = new Set<string>();
	const place = (row: Row) => {
		const id = row.id as string;
		if (placed.has(id)) return;
		placed.add(id);
		const parent = typeof row.parent_id === 'string' ? byId.get(row.parent_id) : undefined;
		if (parent !== undefined) place(parent);
		out.push(row);
	};
	rows.forEach(place);
	return out;
}

async function columnsOf(db: Executor, table: string): Promise<Set<string>> {
	const result = await db.execute(
		sql`select column_name from information_schema.columns
			where table_schema = current_schema() and table_name = ${table} and is_generated = 'NEVER'`
	);
	return new Set((result.rows as { column_name: string }[]).map((row) => row.column_name));
}

const BATCH = 200;

export interface ImportedCourse {
	courseId: string;
	/** Old storage key and new storage key of every file. */
	files: { from: string; to: string }[];
	rows: Record<SnapshotTable, number>;
}

/**
 * Creates the course of a snapshot under new ids for an owner, who becomes its only member and
 * is enrolled. The rows keep what they hold; the columns the database does not know are left out,
 * so that a snapshot of an older schema still loads. Copying the files is left to the caller.
 */
export async function importCourseSnapshot(
	db: Db,
	input: CourseSnapshot,
	options: { ownerId: string; title?: string }
): Promise<ImportedCourse> {
	const format: unknown = input.format;
	if (format !== SNAPSHOT_FORMAT) {
		throw new Error(
			`The snapshot has format ${String(format)}, this release reads ${SNAPSHOT_FORMAT}.`
		);
	}
	const { snapshot } = remapSnapshot(input, options.ownerId);
	const course = snapshot.tables.course[0]!;
	course.deleted_at = null;
	if (options.title !== undefined) course.title = options.title;
	const courseId = course.id as string;
	const rows = {} as Record<SnapshotTable, number>;

	await db.transaction(async (tx) => {
		for (const { table } of snapshotPlan) {
			const known = await columnsOf(tx, table);
			// A table the snapshot does not have (one added after it was written) stays empty.
			const found = snapshot.tables[table] ?? [];
			const list = table === 'source_task' ? parentsFirst(found) : found;
			rows[table] = list.length;
			if (list.length === 0) continue;
			const columns = Object.keys(list[0]!).filter((column) => known.has(column));
			const names = sql.join(
				columns.map((column) => sql.identifier(column)),
				sql`, `
			);
			for (let start = 0; start < list.length; start += BATCH) {
				const part = list.slice(start, start + BATCH);
				await tx.execute(
					sql`insert into ${sql.identifier(table)} (${names})
						select ${names} from jsonb_populate_recordset(null::${sql.identifier(table)}, ${JSON.stringify(part)}::jsonb)`
				);
			}
		}
		await tx
			.insert(courseMember)
			.values({ courseId, userId: options.ownerId, role: 'owner' })
			.onConflictDoNothing();
		await tx.insert(enrollment).values({ courseId, userId: options.ownerId }).onConflictDoNothing();
	});

	const old = input.files;
	const fresh = snapshot.files;
	return { courseId, files: old.map((from, index) => ({ from, to: fresh[index]! })), rows };
}

/**
 * Suspends the active tasks of every skill that a learner could not practise: one without a
 * check task, or with fewer than two tasks in its practice pool (practice and check tasks; one
 * unseen check is always kept back). The composer plans a skill as soon as it has any task, so
 * such a skill would open a practice session with nothing in it. For seeds only.
 */
export async function suspendIncompleteSkills(
	db: Executor,
	courseId: string
): Promise<{ skills: number; items: number }> {
	const result = await db.execute(sql`
		with pools as (
			select s.skill_id,
				count(*) filter (where t.purpose = 'check' and not i.heldout) as checks,
				count(*) filter (where t.purpose in ('check', 'practice') and not i.heldout) as pool
			from item i
			join item_skill s on s.item_id = i.id and s.role = 'primary'
			join item_template t on t.id = i.template_id
			where i.course_id = ${courseId} and i.status = 'active'
			group by s.skill_id
		)
		update item set status = 'suspended'
		from item_skill s, pools p
		where s.item_id = item.id and s.role = 'primary' and p.skill_id = s.skill_id
			and (p.checks < 1 or p.pool < 2)
			and item.course_id = ${courseId} and item.status = 'active'
		returning item.id, s.skill_id`);
	const rows = result.rows as { id: string; skill_id: string }[];
	return { skills: new Set(rows.map((row) => row.skill_id)).size, items: rows.length };
}

/**
 * Approves every template of a course that is a draft or validated, without the gates and
 * without a review, and returns the ids of all approved templates. For seeds only.
 */
export async function approveOpenTemplates(
	db: Executor,
	courseId: string
): Promise<{ approved: number; templateIds: string[] }> {
	const changed = await db
		.update(itemTemplate)
		.set({ status: 'approved' })
		.where(
			and(eq(itemTemplate.courseId, courseId), inArray(itemTemplate.status, ['draft', 'validated']))
		)
		.returning({ id: itemTemplate.id });
	const all = await db
		.select({ id: itemTemplate.id })
		.from(itemTemplate)
		.where(and(eq(itemTemplate.courseId, courseId), eq(itemTemplate.status, 'approved')))
		.orderBy(asc(itemTemplate.id));
	return { approved: changed.length, templateIds: all.map((row) => row.id) };
}
