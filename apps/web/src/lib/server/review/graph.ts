import { fail } from '@sveltejs/kit';
import { skillStatuses } from '@teach/core';
import {
	listSkills,
	listSourceDocuments,
	reviewChunksByIds,
	reviewMapping,
	reviewTasks
} from '@teach/db';
import {
	addEdge,
	applyGraphEdit,
	approveAll,
	approveSkills,
	deleteSkill,
	enqueueMapping,
	idSource,
	loadGraph,
	mergeSkills,
	moveSkillDataOnMerge,
	newUuids,
	removeEdge,
	renameSkill,
	reviewReport,
	splitSkill,
	type EdgeType,
	type Graph,
	type GraphErrorCode
} from '@teach/ingest';
import { finishView, readTableState, type TableSpec } from '#lib/table-query.ts';
import { pageInMemory, type MemoryColumn } from '#lib/table-memory.ts';
import { isId, requireSourceManager, type CourseEvent } from '../courses/access.ts';
import type { ReviewDeps } from './deps.ts';

export const graphSorts = ['name', 'status', 'examWeight', 'tasks', 'passages'] as const;
export const graphTable = {
	sorts: graphSorts,
	defaultSort: { column: 'examWeight', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 80,
	filters: { status: (value: string) => skillStatuses.find((s) => s === value && s !== 'retired') }
} as const satisfies TableSpec<(typeof graphSorts)[number], 'status'>;

/** One skill as the review lists it. */
export interface SkillRow {
	id: string;
	name: string;
	status: 'draft' | 'approved';
	examWeight: number;
	/** Tasks of the material a person may see that are mapped to the skill. */
	tasks: number;
	passages: number;
	findings: number;
}

export interface EdgeRow {
	from: string;
	to: string;
	type: EdgeType;
	rationale: string;
}

export interface Passage {
	id: string;
	filename: string;
	pageFrom: number;
	pageTo: number;
	kind: string;
	text: string;
}

export interface MappedTask {
	id: string;
	label: string;
	filename: string;
	role: 'primary' | 'secondary';
	text: string;
}

export interface SkillDetail {
	id: string;
	name: string;
	descriptionMd: string;
	kind: string;
	targetLevel: string;
	status: 'draft' | 'approved';
	passages: Passage[];
	tasks: MappedTask[];
	requires: { id: string; name: string; rationale: string }[];
	requiredBy: { id: string; name: string; rationale: string }[];
	confusable: { id: string; name: string; rationale: string }[];
	findings: string[];
}

const excerpt = (text: string, length: number) =>
	text.length <= length ? text : `${text.slice(0, length).trimEnd()}…`;

/**
 * The graph review: every skill with what the review needs to judge it, the edges for the map,
 * the structural findings, and the detail of the selected skill. Everything about source material
 * comes from the `review*` queries with the person's role, so that nothing of the held-out
 * exam reaches the page: not its tasks, not its passages, not the skills it was mapped to.
 */
export async function loadGraphReview(deps: ReviewDeps, event: CourseEvent, courseId: string) {
	const { membership, role } = await requireSourceManager(deps.db, event, courseId);
	const [graph, rows, mapping, tasks, report, documents] = await Promise.all([
		loadGraph(deps.db, courseId),
		listSkills(deps.db, courseId),
		reviewMapping(deps.db, courseId, role),
		reviewTasks(deps.db, courseId, role),
		reviewReport(deps.db, courseId),
		listSourceDocuments(deps.db, courseId)
	]);
	const live = graph.skills.filter(
		(skill): skill is typeof skill & { status: 'draft' | 'approved' } => skill.status !== 'retired'
	);
	const weight = new Map(rows.map((row) => [row.id, row.examWeight]));
	const readableTasks = new Map(tasks.map((task) => [task.id, task]));
	const taskCount = new Map<string, number>();
	for (const row of mapping)
		if (readableTasks.has(row.sourceTaskId))
			taskCount.set(row.skillId, (taskCount.get(row.skillId) ?? 0) + 1);
	const findingsOf = new Map<string, number>();
	for (const finding of report.findings)
		for (const id of finding.skillIds) findingsOf.set(id, (findingsOf.get(id) ?? 0) + 1);

	const all: SkillRow[] = live.map((skill) => ({
		id: skill.id,
		name: skill.name,
		status: skill.status,
		examWeight: weight.get(skill.id) ?? 0,
		tasks: taskCount.get(skill.id) ?? 0,
		passages: skill.chunkIds.length,
		findings: findingsOf.get(skill.id) ?? 0
	}));

	const state = readTableState(event.url.searchParams, graphTable);
	const columns: Record<string, MemoryColumn<SkillRow>> = {
		name: { searchText: (row) => row.name, sortValue: (row) => row.name },
		status: { sortValue: (row) => row.status },
		examWeight: { sortValue: (row) => row.examWeight },
		tasks: { sortValue: (row) => row.tasks },
		passages: { sortValue: (row) => row.passages }
	};
	const status = state.filters.status;
	const page = pageInMemory(all, columns, {
		q: state.q,
		sort: state.view.sort,
		page: state.page,
		pageSize: state.pageSize,
		filters: status === '' ? [] : [(row) => row.status === status]
	});

	const names = new Map(live.map((skill) => [skill.id, skill.name]));
	const asked = event.url.searchParams.get('skill');
	const selected = live.find((skill) => skill.id === asked);
	let detail: SkillDetail | null = null;
	if (selected) {
		const filenames = new Map(documents.map((doc) => [doc.id, doc.filename]));
		const chunks = await reviewChunksByIds(deps.db, courseId, role, selected.chunkIds.slice(0, 8));
		const related = (list: Graph['edges'], pick: 'from' | 'to') =>
			list
				.filter((edge) => names.has(edge[pick]))
				.map((edge) => ({
					id: edge[pick],
					name: names.get(edge[pick])!,
					rationale: edge.rationale
				}));
		detail = {
			id: selected.id,
			name: selected.name,
			descriptionMd: selected.descriptionMd,
			kind: selected.kind,
			targetLevel: selected.targetLevel,
			status: selected.status,
			passages: chunks.map((chunk) => ({
				id: chunk.id,
				filename: filenames.get(chunk.documentId) ?? '',
				pageFrom: chunk.pageFrom,
				pageTo: chunk.pageTo,
				kind: chunk.kind,
				text: excerpt(chunk.contentMd, 400)
			})),
			tasks: mapping
				.filter((row) => row.skillId === selected.id && readableTasks.has(row.sourceTaskId))
				.slice(0, 12)
				.map((row) => {
					const task = readableTasks.get(row.sourceTaskId)!;
					return {
						id: task.id,
						label: task.label,
						filename: filenames.get(task.documentId) ?? '',
						role: row.role,
						text: excerpt(task.promptMd, 240)
					};
				}),
			requires: related(
				graph.edges.filter((edge) => edge.type === 'requires' && edge.to === selected.id),
				'from'
			),
			requiredBy: related(
				graph.edges.filter((edge) => edge.type === 'requires' && edge.from === selected.id),
				'to'
			),
			confusable: graph.edges
				.filter(
					(edge) =>
						edge.type === 'confusable' && (edge.from === selected.id || edge.to === selected.id)
				)
				.flatMap((edge) => {
					const other = edge.from === selected.id ? edge.to : edge.from;
					return names.has(other)
						? [{ id: other, name: names.get(other)!, rationale: edge.rationale }]
						: [];
				}),
			findings: report.findings.filter((f) => f.skillIds.includes(selected.id)).map((f) => f.code)
		};
	}

	return {
		course: { id: membership.course.id, title: membership.course.title },
		table: finishView(state, page.total, page.page),
		skills: page.items,
		everySkill: all.map((row) => ({ id: row.id, name: row.name, status: row.status })),
		edges: graph.edges
			.filter((edge) => names.has(edge.from) && names.has(edge.to))
			.map((edge): EdgeRow => ({
				from: edge.from,
				to: edge.to,
				type: edge.type,
				rationale: edge.rationale
			})),
		report: {
			ok: report.ok,
			skillCount: report.skillCount,
			granularity: report.granularity,
			findings: report.findings
				.filter((finding) => finding.code !== 'cycle' || finding.skillIds.length > 0)
				.map((finding) => ({
					code: finding.code,
					severity: finding.severity,
					skills: finding.skillIds.flatMap((id) => {
						const name = names.get(id);
						return name === undefined ? [] : [{ id, name }];
					})
				}))
		},
		detail,
		drafts: all.filter((row) => row.status === 'draft').length
	};
}

export type GraphForm =
	'rename' | 'merge' | 'split' | 'addEdge' | 'removeEdge' | 'remove' | 'approve' | 'approveAll';

/** Why an edit did nothing: a code of the edit functions, or a problem with the form. */
export type GraphProblem = GraphErrorCode | 'invalid_form' | 'not_found';

const statusOf = (problem: GraphProblem): number =>
	problem === 'not_found' ? 404 : problem === 'invalid_form' ? 400 : 409;

function refuse(form: GraphForm, problem: GraphProblem, extra: { cycle?: string[] } = {}) {
	return fail(statusOf(problem), { form, problem, ...extra });
}

const text = (data: FormData, name: string, max = 200): string => {
	const value = data.get(name);
	return typeof value === 'string' ? value.trim().slice(0, max) : '';
};

/** Runs one edit of the graph review as the person who may edit the course. */
export async function graphEditAction(
	deps: ReviewDeps,
	event: CourseEvent & { request: Request },
	courseId: string,
	form: GraphForm
) {
	const { user } = await requireSourceManager(deps.db, event, courseId);
	let data: FormData;
	try {
		data = await event.request.formData();
	} catch {
		return refuse(form, 'invalid_form');
	}
	const skill = text(data, 'skill');
	const needsSkill = form !== 'approveAll';
	if (needsSkill && !isId(skill)) return refuse(form, 'invalid_form');

	let edit: ((graph: Graph) => ReturnType<typeof renameSkill>) | undefined;
	let options: Parameters<typeof applyGraphEdit>[3] = {};
	switch (form) {
		case 'rename': {
			const name = text(data, 'name');
			if (name === '') return refuse(form, 'empty_name');
			edit = (graph) => renameSkill(graph, skill, name);
			break;
		}
		case 'merge': {
			// The skill in the form is merged into the one chosen, which keeps its place.
			const keep = text(data, 'into');
			if (!isId(keep)) return refuse(form, 'invalid_form');
			edit = (graph) => mergeSkills(graph, keep, [skill]);
			options = { onRemoved: moveSkillDataOnMerge(keep) };
			break;
		}
		case 'split': {
			const names = data
				.getAll('name')
				.filter((value): value is string => typeof value === 'string')
				.map((value) => value.trim().slice(0, 200))
				.filter((value) => value !== '')
				.slice(0, 6);
			if (names.length < 2) return refuse(form, 'invalid_split');
			const fresh = idSource(await newUuids(deps.db, names.length - 1));
			edit = (graph) =>
				splitSkill(
					graph,
					skill,
					names.map((name, index) => (index === 0 ? { name } : { name, id: fresh() }))
				);
			break;
		}
		case 'addEdge': {
			const other = text(data, 'other');
			const way = text(data, 'way');
			if (!isId(other) || !['requires', 'required_by', 'confusable'].includes(way))
				return refuse(form, 'invalid_form');
			const rationale = text(data, 'rationale', 500);
			edit = (graph) =>
				addEdge(
					graph,
					way === 'requires'
						? { from: other, to: skill, type: 'requires', rationale }
						: way === 'required_by'
							? { from: skill, to: other, type: 'requires', rationale }
							: { from: skill, to: other, type: 'confusable', rationale }
				);
			break;
		}
		case 'removeEdge': {
			const from = text(data, 'from');
			const to = text(data, 'to');
			const type = text(data, 'type');
			if (!isId(from) || !isId(to) || (type !== 'requires' && type !== 'confusable'))
				return refuse(form, 'invalid_form');
			edit = (graph) => removeEdge(graph, { from, to, type });
			break;
		}
		case 'remove':
			edit = (graph) => deleteSkill(graph, skill);
			break;
		case 'approve':
			edit = (graph) => approveSkills(graph, [skill]);
			break;
		case 'approveAll':
			edit = (graph) => approveAll(graph);
			break;
	}

	const result = await applyGraphEdit(deps.db, courseId, edit, options);
	if (!result.ok) {
		// A cycle is told by the names of the skills along it.
		const cycle = result.error.cycle;
		const names =
			cycle === undefined
				? undefined
				: new Map((await loadGraph(deps.db, courseId)).skills.map((s) => [s.id, s.name]));
		return refuse(form, result.error.code, {
			cycle: cycle?.map((id) => names?.get(id) ?? '').filter(Boolean)
		});
	}

	// An approved graph is what the tasks are mapped to, so approving starts the mapping. The
	// job is keyed by the skills and the tasks: a second approval of the same graph queues nothing.
	let mapping: 'queued' | 'pending' | 'done' | 'none' | undefined;
	if (form === 'approve' || form === 'approveAll') {
		try {
			mapping = (await enqueueMapping(deps.db, deps.enqueue, courseId, user.id)) ?? 'none';
		} catch {
			mapping = 'none';
		}
	}
	return { form, done: true as const, skill: form === 'remove' ? null : skill, mapping };
}
