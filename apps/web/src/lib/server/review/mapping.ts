import { error, fail } from '@sveltejs/kit';
import {
	listSkills,
	listSourceDocuments,
	mappingsForPipeline,
	reviewMapping,
	reviewTasks,
	saveMappingAndWeights,
	tasksForMapping
} from '@teach/db';
import { computeExamWeights, enqueueMapping, taskShares } from '@teach/ingest';
import { finishView, readTableState, type TableSpec } from '#lib/table-query.ts';
import { pageInMemory, type MemoryColumn } from '#lib/table-memory.ts';
import { isId, requireSourceManager, type CourseEvent } from '../courses/access.ts';
import type { ReviewDeps } from './deps.ts';

export const mappingSorts = ['label', 'document', 'points', 'skill'] as const;
export const mappingTable = {
	sorts: mappingSorts,
	defaultSort: { column: 'document', direction: 'asc' },
	defaultPageSize: 25,
	searchLength: 80,
	filters: { mapped: (value: string) => (['yes', 'no'].includes(value) ? value : undefined) }
} as const satisfies TableSpec<(typeof mappingSorts)[number], 'mapped'>;

export interface TaskRow {
	id: string;
	label: string;
	document: string;
	exam: boolean;
	points: number | null;
	text: string;
	solved: boolean;
	primary: { id: string; name: string } | null;
	secondary: { id: string; name: string }[];
}

/**
 * The tasks of the material a person may read with the skills they are mapped to. The tasks of
 * the held-out exam are not in it: the list is made from `reviewTasks` and `reviewMapping`, which
 * take the person's role. Only the skills that are approved are offered as targets of a change.
 */
export async function loadMappingReview(deps: ReviewDeps, event: CourseEvent, courseId: string) {
	const { membership, role } = await requireSourceManager(deps.db, event, courseId);
	const [tasks, mapping, skills, documents] = await Promise.all([
		reviewTasks(deps.db, courseId, role),
		reviewMapping(deps.db, courseId, role),
		listSkills(deps.db, courseId),
		listSourceDocuments(deps.db, courseId)
	]);
	const names = new Map(skills.map((skill) => [skill.id, skill.name]));
	const files = new Map(documents.map((doc) => [doc.id, doc]));
	const all: TaskRow[] = tasks.map((task) => {
		const own = mapping.filter((row) => row.sourceTaskId === task.id);
		const named = (row: (typeof own)[number]) => ({
			id: row.skillId,
			name: names.get(row.skillId) ?? ''
		});
		const primary = own.find((row) => row.role === 'primary');
		return {
			id: task.id,
			label: task.label,
			document: files.get(task.documentId)?.filename ?? '',
			exam: files.get(task.documentId)?.kind === 'exam',
			points: task.points,
			text:
				task.promptMd.length > 200 ? `${task.promptMd.slice(0, 200).trimEnd()}…` : task.promptMd,
			solved: task.solutionMd !== null,
			primary: primary ? named(primary) : null,
			secondary: own.filter((row) => row.role === 'secondary').map(named)
		};
	});
	const state = readTableState(event.url.searchParams, mappingTable);
	const columns: Record<string, MemoryColumn<TaskRow>> = {
		label: {
			searchText: (row) => `${row.label} ${row.text}`,
			sortValue: (row) => row.label
		},
		document: { searchText: (row) => row.document, sortValue: (row) => row.document },
		points: { sortValue: (row) => row.points },
		skill: {
			searchText: (row) => [row.primary?.name, ...row.secondary.map((s) => s.name)].join(' '),
			sortValue: (row) => row.primary?.name
		}
	};
	const mapped = state.filters.mapped;
	const page = pageInMemory(all, columns, {
		q: state.q,
		sort: state.view.sort,
		page: state.page,
		pageSize: state.pageSize,
		filters: mapped === '' ? [] : [(row) => (row.primary !== null) === (mapped === 'yes')]
	});
	return {
		course: { id: membership.course.id, title: membership.course.title },
		table: finishView(state, page.total, page.page),
		tasks: page.items,
		choices: skills
			.filter((skill) => skill.status === 'approved')
			.map((skill) => ({ id: skill.id, name: skill.name })),
		unmapped: all.filter((row) => row.primary === null).length
	};
}

export type MappingProblem = 'invalid_form' | 'skill_unknown';

/**
 * Changes the primary skill of one task. The exam weights are computed again from every task of
 * the course, the held-out exam's included, as the pipeline does; nothing of that is returned.
 * Running the mapping again later starts from the model's choice, not from this one.
 */
export async function setPrimarySkillAction(
	deps: ReviewDeps,
	event: CourseEvent & { request: Request },
	courseId: string
) {
	const { role } = await requireSourceManager(deps.db, event, courseId);
	let data: FormData;
	try {
		data = await event.request.formData();
	} catch {
		return fail(400, { form: 'primary' as const, problem: 'invalid_form' as const });
	}
	const rawTask = data.get('task');
	const rawSkill = data.get('skill');
	const taskId = typeof rawTask === 'string' ? rawTask : '';
	const skillId = typeof rawSkill === 'string' ? rawSkill : '';
	if (!isId(taskId) || !isId(skillId))
		return fail(400, { form: 'primary' as const, problem: 'invalid_form' as const });
	const readable = await reviewTasks(deps.db, courseId, role);
	if (!readable.some((task) => task.id === taskId)) error(404, 'Not found');
	const skills = await listSkills(deps.db, courseId, { status: 'approved' });
	if (!skills.some((skill) => skill.id === skillId))
		return fail(409, { form: 'primary' as const, problem: 'skill_unknown' as const });

	await deps.db.transaction(async (tx) => {
		const current = await mappingsForPipeline(tx, courseId);
		const others = current.filter((row) => row.sourceTaskId !== taskId);
		const own = current.filter((row) => row.sourceTaskId === taskId);
		const secondary = own.filter((row) => row.role === 'secondary' && row.skillId !== skillId);
		const next = [
			...others,
			{ sourceTaskId: taskId, skillId, role: 'primary' as const, share: 1 },
			...secondary
		];
		const all = await tasksForMapping(tx, courseId);
		const weights = computeExamWeights(
			all
				.filter((task) => task.exam)
				.map((task) => ({ id: task.id, parentId: task.parentId, points: task.points })),
			next.map((row) => ({ taskId: row.sourceTaskId, skillId: row.skillId, role: row.role }))
		);
		const shares = taskShares(
			next.map((row) => ({ taskId: row.sourceTaskId, skillId: row.skillId, role: row.role }))
		);
		await saveMappingAndWeights(
			tx,
			courseId,
			shares.map((share) => ({
				sourceTaskId: share.taskId,
				skillId: share.skillId,
				role: share.role,
				share: share.share
			})),
			weights.weights
		);
	});
	return { form: 'primary' as const, done: true as const, task: taskId };
}

/** Maps the tasks again with the model. The job is keyed by what it reads, so that nothing repeats needlessly. */
export async function remapAction(deps: ReviewDeps, event: CourseEvent, courseId: string) {
	const { user } = await requireSourceManager(deps.db, event, courseId);
	const outcome = await enqueueMapping(deps.db, deps.enqueue, courseId, user.id);
	return { form: 'remap' as const, done: true as const, outcome: outcome ?? 'none' };
}

/** The exam weight of each approved skill, from the share of exam points; no exam task is named. */
export async function loadWeights(deps: ReviewDeps, event: CourseEvent, courseId: string) {
	const { membership } = await requireSourceManager(deps.db, event, courseId);
	const skills = await listSkills(deps.db, courseId, { status: 'approved' });
	const state = readTableState(event.url.searchParams, weightTable);
	const rows = skills.map((skill) => ({
		id: skill.id,
		name: skill.name,
		weight: skill.examWeight
	}));
	const columns: Record<string, MemoryColumn<(typeof rows)[number]>> = {
		name: { searchText: (row) => row.name, sortValue: (row) => row.name },
		weight: { sortValue: (row) => row.weight }
	};
	const page = pageInMemory(rows, columns, {
		q: state.q,
		sort: state.view.sort,
		page: state.page,
		pageSize: state.pageSize
	});
	return {
		course: { id: membership.course.id, title: membership.course.title },
		table: finishView(state, page.total, page.page),
		skills: page.items,
		total: rows.reduce((sum, row) => sum + row.weight, 0)
	};
}

export const weightTable = {
	sorts: ['name', 'weight'],
	defaultSort: { column: 'weight', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 80
} as const satisfies TableSpec<'name' | 'weight'>;
