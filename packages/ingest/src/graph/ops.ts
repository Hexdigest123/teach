import { cycleThrough, findCycle } from './cycle';
import { uniqueSlug } from './slug';
import type { EditResult, EdgeType, Graph, GraphEdge, GraphError, GraphSkill } from './types';

/**
 * The edit operations of the graph review, as pure functions: each takes a graph and
 * returns a new one or says why it refused. None of them can produce a cycle among the
 * `requires` edges, a self edge, a duplicate edge, an edge to a skill that does not exist
 * or a confusable edge stored the wrong way round; the property test in `ops.test.ts` runs
 * random sequences of them and checks this after every step. The persistence layer calls
 * them under the course's advisory lock and writes only what they return.
 */

function refuse(error: GraphError): EditResult {
	return { ok: false, error };
}

function find(graph: Graph, id: string): GraphSkill | undefined {
	return graph.skills.find((skill) => skill.id === id);
}

const nameKey = (name: string): string => name.trim().toLocaleLowerCase('de');

function nameTaken(graph: Graph, name: string, exceptIds: readonly string[]): boolean {
	const key = nameKey(name);
	return graph.skills.some(
		(skill) =>
			skill.status !== 'retired' && !exceptIds.includes(skill.id) && nameKey(skill.name) === key
	);
}

/** `confusable` edges are stored with the smaller id first, so that one pair has one row. */
export function canonicalEdge(edge: GraphEdge): GraphEdge {
	return edge.type === 'confusable' && edge.from > edge.to
		? { ...edge, from: edge.to, to: edge.from }
		: edge;
}

const sameEdge = (a: GraphEdge, b: GraphEdge): boolean =>
	a.from === b.from && a.to === b.to && a.type === b.type;

export function renameSkill(graph: Graph, id: string, name: string): EditResult {
	const skill = find(graph, id);
	if (!skill) return refuse({ code: 'unknown_skill', message: `No skill ${id}` });
	const trimmed = name.trim().replace(/\s+/g, ' ');
	if (trimmed === '') return refuse({ code: 'empty_name', message: 'A skill needs a name' });
	if (skill.status === 'retired')
		return refuse({ code: 'skill_retired', message: 'A retired skill cannot be renamed' });
	if (nameTaken(graph, trimmed, [id]))
		return refuse({ code: 'name_taken', message: `Another skill is called ${trimmed}` });
	return {
		ok: true,
		graph: {
			...graph,
			skills: graph.skills.map((s) => (s.id === id ? { ...s, name: trimmed } : s))
		}
	};
}

/**
 * Merges `dropIds` into `keepId`. Their edges move to the skill that is kept; edges that
 * would join the kept skill to itself disappear and equal edges become one. A merge that
 * would close a cycle among the `requires` edges (a to b to c, merge a and c) is refused.
 */
export function mergeSkills(
	graph: Graph,
	keepId: string,
	dropIds: readonly string[],
	name?: string
): EditResult {
	const drops = [...new Set(dropIds)].filter((id) => id !== keepId);
	if (drops.length === 0)
		return refuse({ code: 'nothing_to_merge', message: 'Merging needs two different skills' });
	const keep = find(graph, keepId);
	if (!keep) return refuse({ code: 'unknown_skill', message: `No skill ${keepId}` });
	const dropped: GraphSkill[] = [];
	for (const id of drops) {
		const skill = find(graph, id);
		if (!skill) return refuse({ code: 'unknown_skill', message: `No skill ${id}` });
		dropped.push(skill);
	}
	if (keep.status === 'retired' || dropped.some((skill) => skill.status === 'retired'))
		return refuse({ code: 'skill_retired', message: 'A retired skill cannot be merged' });
	let merged = keep.name;
	if (name !== undefined) {
		merged = name.trim().replace(/\s+/g, ' ');
		if (merged === '') return refuse({ code: 'empty_name', message: 'A skill needs a name' });
		if (nameTaken(graph, merged, [keepId, ...drops]))
			return refuse({ code: 'name_taken', message: `Another skill is called ${merged}` });
	}
	const gone = new Set(drops);
	const chunkIds = [...new Set([keep, ...dropped].flatMap((skill) => skill.chunkIds))];
	const edges: GraphEdge[] = [];
	for (const edge of graph.edges) {
		const moved = canonicalEdge({
			...edge,
			from: gone.has(edge.from) ? keepId : edge.from,
			to: gone.has(edge.to) ? keepId : edge.to
		});
		if (moved.from === moved.to) continue;
		if (edges.some((existing) => sameEdge(existing, moved))) continue;
		edges.push(moved);
	}
	const cycle = findCycle({ edges });
	if (cycle)
		return refuse({
			code: 'would_create_cycle',
			message: 'Merging these skills would make them require each other',
			cycle
		});
	return {
		ok: true,
		graph: {
			skills: graph.skills
				.filter((skill) => !gone.has(skill.id))
				.map((skill) => (skill.id === keepId ? { ...skill, name: merged, chunkIds } : skill)),
			edges
		}
	};
}

export interface SplitPart {
	/** Required for every part but the first, which keeps the id of the skill that is split. */
	id?: string;
	name: string;
	descriptionMd?: string;
	chunkIds?: string[];
}

/**
 * Splits a skill into at least two. Every part has the edges of the original, so the
 * parts do not require one another and no cycle can arise; the person adds edges between
 * them afterwards, which `addEdge` checks. A part without chunk ids keeps those of the original.
 */
export function splitSkill(graph: Graph, id: string, parts: readonly SplitPart[]): EditResult {
	const original = find(graph, id);
	if (!original) return refuse({ code: 'unknown_skill', message: `No skill ${id}` });
	if (original.status === 'retired')
		return refuse({ code: 'skill_retired', message: 'A retired skill cannot be split' });
	if (parts.length < 2)
		return refuse({ code: 'invalid_split', message: 'A split makes at least two skills' });
	const ids = [id];
	const names: string[] = [];
	for (const [index, part] of parts.entries()) {
		const trimmed = part.name.trim().replace(/\s+/g, ' ');
		if (trimmed === '') return refuse({ code: 'empty_name', message: 'A skill needs a name' });
		if (names.includes(nameKey(trimmed)) || nameTaken(graph, trimmed, [id]))
			return refuse({ code: 'name_taken', message: `Another skill is called ${trimmed}` });
		names.push(nameKey(trimmed));
		if (index === 0) {
			if (part.id !== undefined && part.id !== id)
				return refuse({ code: 'invalid_split', message: 'The first part keeps the id' });
			continue;
		}
		if (!part.id || ids.includes(part.id) || find(graph, part.id))
			return refuse({ code: 'invalid_split', message: 'Every new part needs a new id' });
		ids.push(part.id);
	}
	const taken = new Set(graph.skills.map((skill) => skill.slug));
	const made: GraphSkill[] = [];
	for (const [index, part] of parts.entries()) {
		const name = part.name.trim().replace(/\s+/g, ' ');
		if (index === 0) {
			made.push({
				...original,
				name,
				descriptionMd: part.descriptionMd ?? original.descriptionMd,
				chunkIds: part.chunkIds ?? original.chunkIds
			});
			continue;
		}
		const slug = uniqueSlug(name, taken);
		taken.add(slug);
		made.push({
			...original,
			id: part.id!,
			slug,
			name,
			descriptionMd: part.descriptionMd ?? original.descriptionMd,
			chunkIds: part.chunkIds ?? original.chunkIds,
			status: 'draft'
		});
	}
	const siblings = made.slice(1).map((skill) => skill.id);
	const edges: GraphEdge[] = [];
	for (const edge of graph.edges) {
		edges.push(edge);
		if (edge.from === id || edge.to === id) {
			for (const sibling of siblings) {
				edges.push(
					canonicalEdge({
						...edge,
						from: edge.from === id ? sibling : edge.from,
						to: edge.to === id ? sibling : edge.to
					})
				);
			}
		}
	}
	return {
		ok: true,
		graph: {
			skills: graph.skills.flatMap((skill) => (skill.id === id ? made : [skill])),
			edges
		}
	};
}

export interface NewEdge {
	from: string;
	to: string;
	type: EdgeType;
	rationale?: string;
}

/** Adds an edge, or says why not: a skill that is missing or retired, a self edge, a duplicate, a cycle. */
export function addEdge(graph: Graph, input: NewEdge): EditResult {
	const from = find(graph, input.from);
	const to = find(graph, input.to);
	if (!from || !to)
		return refuse({ code: 'unknown_skill', message: 'Both ends of an edge must be skills' });
	if (from.status === 'retired' || to.status === 'retired')
		return refuse({ code: 'skill_retired', message: 'A retired skill has no edges' });
	if (input.from === input.to)
		return refuse({ code: 'self_edge', message: 'A skill cannot be linked to itself' });
	const edge = canonicalEdge({ ...input, rationale: (input.rationale ?? '').trim() });
	if (graph.edges.some((existing) => sameEdge(existing, edge)))
		return refuse({ code: 'duplicate_edge', message: 'That edge exists already' });
	if (edge.type === 'requires') {
		const cycle = cycleThrough(graph.edges, edge.from, edge.to);
		if (cycle)
			return refuse({
				code: 'would_create_cycle',
				message: 'That edge would make skills require each other',
				cycle
			});
	}
	return { ok: true, graph: { ...graph, edges: [...graph.edges, edge] } };
}

export function removeEdge(graph: Graph, input: Omit<NewEdge, 'rationale'>): EditResult {
	const edge = canonicalEdge({ ...input, rationale: '' });
	if (!graph.edges.some((existing) => sameEdge(existing, edge)))
		return refuse({ code: 'missing_edge', message: 'There is no such edge' });
	return {
		ok: true,
		graph: { ...graph, edges: graph.edges.filter((existing) => !sameEdge(existing, edge)) }
	};
}

/**
 * Deletes a skill. A draft is removed; an approved skill may already have items, so it is
 * retired instead and keeps its row. Either way its edges go.
 */
export function deleteSkill(graph: Graph, id: string): EditResult {
	const skill = find(graph, id);
	if (!skill) return refuse({ code: 'unknown_skill', message: `No skill ${id}` });
	if (skill.status === 'retired')
		return refuse({ code: 'skill_retired', message: 'The skill is deleted already' });
	const edges = graph.edges.filter((edge) => edge.from !== id && edge.to !== id);
	const skills =
		skill.status === 'draft'
			? graph.skills.filter((s) => s.id !== id)
			: graph.skills.map((s) => (s.id === id ? { ...s, status: 'retired' as const } : s));
	return { ok: true, graph: { skills, edges } };
}

/** Approves skills. A skill that points to no source chunk cannot be approved. */
export function approveSkills(graph: Graph, ids: readonly string[]): EditResult {
	const wanted = new Set(ids);
	for (const id of wanted) {
		const skill = find(graph, id);
		if (!skill) return refuse({ code: 'unknown_skill', message: `No skill ${id}` });
		if (skill.status === 'retired')
			return refuse({ code: 'skill_retired', message: 'A retired skill cannot be approved' });
		if (skill.chunkIds.length === 0)
			return refuse({
				code: 'no_source',
				message: `${skill.name} points to no passage of the sources`
			});
	}
	return {
		ok: true,
		graph: {
			...graph,
			skills: graph.skills.map((s) =>
				wanted.has(s.id) ? { ...s, status: 'approved' as const } : s
			)
		}
	};
}

/** Approves every draft skill: the review's "approve all". Refused as a whole if one has no source. */
export function approveAll(graph: Graph): EditResult {
	return approveSkills(
		graph,
		graph.skills.filter((skill) => skill.status === 'draft').map((skill) => skill.id)
	);
}
