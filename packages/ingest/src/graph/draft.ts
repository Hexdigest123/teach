import type { SkillKind, TargetLevel } from '@teach/core';
import type { CallContext } from '@teach/llm';
import {
	ingestSkillCandidates,
	ingestSkillConsolidate,
	ingestSkillEdges,
	ingestSkillMisconceptions,
	untrusted
} from '@teach/prompts';
import { cosine, type Embedder } from '../embed';
import { askObject, type ModelGateway } from '../model';
import { checkGraph, skillRangeFor, type CheckReport } from './checks';
import { addEdge, mergeSkills } from './ops';
import type { Graph, GraphSkill } from './types';

/** A passage of the sources the skills are drafted from. Never from the held-out exam. */
export interface DraftChunk {
	id: string;
	documentId: string;
	ordinal: number;
	kind: string;
	contentMd: string;
}

export interface DraftMisconception {
	skillId: string;
	label: string;
	descriptionMd: string;
}

export interface DraftResult {
	graph: Graph;
	/** The skills that this run added to `existing`. */
	newSkillIds: string[];
	misconceptions: DraftMisconception[];
	report: CheckReport;
	/** Edges the model proposed that the cycle check or the other rules refused. */
	refusedEdges: { from: string; to: string; code: string }[];
	/** How many times the consolidation was run with another granularity. */
	reruns: number;
}

export interface DraftOptions {
	gateway: ModelGateway;
	embed: Embedder;
	context: CallContext;
	chunks: readonly DraftChunk[];
	/** Makes the ids of new skills, so that a test can fix them. */
	newId: () => string;
	/** Reports how far the passes are, for the progress of the job. */
	onStep?(done: number, total: number): Promise<void> | void;
	maxSectionCharacters?: number;
	/**
	 * The graph the course has already: skills of earlier documents, approved ones included. They
	 * are never dropped or renamed here; new skills may be merged into them, and edges are only
	 * proposed where at least one end is a new skill.
	 */
	existing?: Graph;
	/** The number of chunks of the whole course, for the sane range of skills. */
	totalChunkCount?: number;
}

export const SECTION_CHARACTERS = 7000;
export const PAIR_SIMILARITY = 0.8;
export const MAX_PAIRS = 40;
export const MAX_MISCONCEPTIONS = 5;

/** Consecutive chunks of one document up to a size that one call can read. */
export function sections(
	chunks: readonly DraftChunk[],
	limit = SECTION_CHARACTERS
): DraftChunk[][] {
	const out: DraftChunk[][] = [];
	let current: DraftChunk[] = [];
	let length = 0;
	for (const chunk of chunks) {
		const sameDocument = current.length === 0 || current[0]!.documentId === chunk.documentId;
		if (current.length > 0 && (!sameDocument || length + chunk.contentMd.length > limit)) {
			out.push(current);
			current = [];
			length = 0;
		}
		current.push(chunk);
		length += chunk.contentMd.length;
	}
	if (current.length > 0) out.push(current);
	return out;
}

interface Candidate {
	name: string;
	descriptionMd: string;
	kind: SkillKind;
	targetLevel: TargetLevel;
	chunkIds: string[];
}

/**
 * The candidates of every section. The sections are asked at once, so that their calls share a
 * batch; the candidates keep the order of the sections.
 */
async function draftCandidates(options: DraftOptions): Promise<Candidate[]> {
	const parts = sections(options.chunks, options.maxSectionCharacters);
	let done = 0;
	const perSection = await Promise.all(
		parts.map(async (section, index) => {
			const found = await sectionCandidates(options, section, index);
			done += 1;
			await options.onStep?.(done, parts.length + 3);
			return found;
		})
	);
	return perSection.flat();
}

async function sectionCandidates(
	options: DraftOptions,
	section: DraftChunk[],
	index: number
): Promise<Candidate[]> {
	const out: Candidate[] = [];
	const known = new Set(section.map((chunk) => chunk.id));
	const text = section
		.map((chunk) => `[chunk ${chunk.id}] (${chunk.kind})\n${chunk.contentMd}`)
		.join('\n\n');
	const value = await askObject(options.gateway, {
		role: 'author',
		prompt: ingestSkillCandidates,
		context: { ...options.context, entityKind: 'section', entityId: String(index + 1) },
		messages: [{ role: 'user', content: untrusted('section', text) }]
	});
	for (const skill of value.skills) {
		const refs = [...new Set(skill.chunk_refs.filter((ref) => known.has(ref)))];
		if (skill.name.trim() === '') continue;
		out.push({
			name: skill.name.trim().replace(/\s+/g, ' '),
			descriptionMd: skill.description_md.trim(),
			kind: skill.kind,
			targetLevel: skill.target_level,
			// A skill that names no passage of its section points to the section's first.
			chunkIds: refs.length > 0 ? refs : [section[0]!.id]
		});
	}
	return out;
}

function slugOf(name: string, taken: Set<string>): string {
	const base =
		name
			.normalize('NFKD')
			.replace(/ß/g, 'ss')
			.replace(/\p{M}/gu, '')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 60)
			.replace(/-+$/, '') || 'skill';
	let slug = base;
	for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
	taken.add(slug);
	return slug;
}

/**
 * Candidates become draft skills added to `existing`. A candidate with the name of a skill that
 * exists points that skill to its passages too; two candidates with one name are one skill.
 */
function toGraph(
	candidates: readonly Candidate[],
	existing: Graph,
	newId: () => string
): { graph: Graph; newIds: Set<string> } {
	const taken = new Set(existing.skills.map((skill) => skill.slug));
	const byName = new Map<string, GraphSkill>();
	for (const skill of existing.skills)
		if (skill.status !== 'retired') byName.set(skill.name.toLocaleLowerCase('de'), skill);
	const skills = existing.skills.map((skill) => ({ ...skill }));
	const known = new Map(skills.map((skill) => [skill.id, skill]));
	const newIds = new Set<string>();
	for (const candidate of candidates) {
		const key = candidate.name.toLocaleLowerCase('de');
		const same = byName.get(key);
		if (same) {
			const target = known.get(same.id)!;
			target.chunkIds = [...new Set([...target.chunkIds, ...candidate.chunkIds])];
			continue;
		}
		const made: GraphSkill = {
			id: newId(),
			slug: slugOf(candidate.name, taken),
			name: candidate.name,
			descriptionMd: candidate.descriptionMd,
			kind: candidate.kind,
			targetLevel: candidate.targetLevel,
			status: 'draft',
			chunkIds: [...candidate.chunkIds]
		};
		skills.push(made);
		known.set(made.id, made);
		byName.set(key, made);
		newIds.add(made.id);
	}
	return { graph: { skills, edges: existing.edges.map((edge) => ({ ...edge })) }, newIds };
}

async function consolidate(
	options: DraftOptions,
	graph: Graph,
	newIds: ReadonlySet<string>,
	granularity: 'coarser' | 'finer' | null
): Promise<Graph> {
	if (graph.skills.length < 2) return graph;
	const vectors = await options.embed(
		graph.skills.map((skill) => `${skill.name}. ${skill.descriptionMd}`)
	);
	const pairs: { a: number; b: number; score: number }[] = [];
	for (let a = 0; a < graph.skills.length; a += 1)
		for (let b = a + 1; b < graph.skills.length; b += 1) {
			const score = cosine(vectors[a]!, vectors[b]!);
			if (score >= PAIR_SIMILARITY) pairs.push({ a, b, score });
		}
	pairs.sort((x, y) => y.score - x.score);
	const list = graph.skills
		.map((skill) => `${skill.id}: ${skill.name}. ${skill.descriptionMd}`)
		.join('\n');
	const proposed = pairs
		.slice(0, MAX_PAIRS)
		.map(({ a, b }) => `${graph.skills[a]!.id} ~ ${graph.skills[b]!.id}`)
		.join('\n');
	const value = await askObject(options.gateway, {
		role: 'author',
		prompt: ingestSkillConsolidate,
		context: { ...options.context, entityKind: 'course' },
		messages: [
			{
				role: 'user',
				content: [
					`Requested granularity: ${granularity ?? 'as it is'}`,
					untrusted('skills', list),
					untrusted('similar pairs', proposed === '' ? '(none)' : proposed)
				].join('\n\n')
			}
		]
	});
	let merged = graph;
	for (const group of value.groups) {
		const ids = [...new Set([group.keep_id, ...group.merge_ids])];
		const old = ids.filter((id) => !newIds.has(id));
		// A skill that existed before is never dropped; two of them are never merged here.
		if (old.length > 1) continue;
		const keep = old[0] ?? group.keep_id;
		const rest = ids.filter((id) => id !== keep);
		const result = mergeSkills(merged, keep, rest, old.length === 0 ? group.name : undefined);
		// A group that names a skill that does not exist, or a name that is taken, is dropped.
		if (result.ok) merged = result.graph;
		else {
			const withoutName = mergeSkills(merged, keep, rest);
			if (withoutName.ok) merged = withoutName.graph;
		}
	}
	return merged;
}

function describeSkills(graph: Graph): string {
	return graph.skills
		.map((skill) => `${skill.id}: ${skill.name}. ${skill.descriptionMd}`)
		.join('\n');
}

/**
 * The passes of docs 06, stage 5, each a model call with a schema-validated answer:
 * candidates per section, consolidation of duplicates (embeddings propose pairs, the model
 * decides), edges, misconceptions. Then the structural checks; a number of skills outside the
 * sane range reruns the consolidation once with another target granularity. Edges go in
 * through `addEdge`, so a model that proposes a circle gets that edge refused, not stored.
 */
export async function draftGraph(options: DraftOptions): Promise<DraftResult> {
	const existing: Graph = options.existing ?? { skills: [], edges: [] };
	const candidates = await draftCandidates(options);
	// New skills carry provisional ids while the model sees them, numbered in the order they are
	// made: a draft that runs again sends the very same requests and gets the stored answers.
	// They become real ids at the end.
	let made = 0;
	const { graph: base, newIds } = toGraph(candidates, existing, () => `new-${(made += 1)}`);
	const steps = sections(options.chunks, options.maxSectionCharacters).length + 3;
	const range = skillRangeFor(options.totalChunkCount ?? options.chunks.length);

	let graph = await consolidate(options, base, newIds, null);
	await options.onStep?.(steps - 2, steps);
	let reruns = 0;
	const first = checkGraph(graph, { skillRange: range });
	if (first.granularity !== null && newIds.size > 0) {
		graph = await consolidate(options, base, newIds, first.granularity);
		reruns = 1;
	}
	const survivors = new Set(graph.skills.filter((skill) => newIds.has(skill.id)).map((s) => s.id));

	// Edges and misconceptions both read the skills as they are now, so they are asked at once.
	const added = { skills: graph.skills.filter((skill) => survivors.has(skill.id)), edges: [] };
	const [proposedEdges, proposedMisconceptions] = await Promise.all([
		graph.skills.length >= 2 && survivors.size > 0
			? askObject(options.gateway, {
					role: 'author',
					prompt: ingestSkillEdges,
					context: { ...options.context, entityKind: 'course' },
					messages: [{ role: 'user', content: untrusted('skills', describeSkills(graph)) }]
				})
			: undefined,
		survivors.size > 0
			? askObject(options.gateway, {
					role: 'author',
					prompt: ingestSkillMisconceptions,
					context: { ...options.context, entityKind: 'course' },
					messages: [{ role: 'user', content: untrusted('skills', describeSkills(added)) }]
				})
			: undefined
	]);

	const refusedEdges: DraftResult['refusedEdges'] = [];
	if (proposedEdges) {
		for (const edge of proposedEdges.edges) {
			if (!survivors.has(edge.from_id) && !survivors.has(edge.to_id)) continue;
			const result = addEdge(graph, {
				from: edge.from_id,
				to: edge.to_id,
				type: edge.type,
				rationale: edge.rationale
			});
			if (result.ok) graph = result.graph;
			else if (result.error.code !== 'duplicate_edge')
				refusedEdges.push({ from: edge.from_id, to: edge.to_id, code: result.error.code });
		}
	}
	await options.onStep?.(steps - 1, steps);

	const misconceptions: DraftMisconception[] = [];
	if (proposedMisconceptions) {
		const perSkill = new Map<string, number>();
		for (const item of proposedMisconceptions.items) {
			const count = perSkill.get(item.skill_id) ?? 0;
			if (!survivors.has(item.skill_id) || count >= MAX_MISCONCEPTIONS || item.label.trim() === '')
				continue;
			perSkill.set(item.skill_id, count + 1);
			misconceptions.push({
				skillId: item.skill_id,
				label: item.label.trim(),
				descriptionMd: item.description_md.trim()
			});
		}
	}
	await options.onStep?.(steps, steps);

	// The provisional ids become real ones, in the order the skills were made.
	const real = new Map([...newIds].map((id) => [id, options.newId()]));
	const named = (id: string) => real.get(id) ?? id;
	const final: Graph = {
		skills: graph.skills.map((skill) => ({ ...skill, id: named(skill.id) })),
		edges: graph.edges.map((edge) => ({ ...edge, from: named(edge.from), to: named(edge.to) }))
	};
	return {
		graph: final,
		newSkillIds: [...survivors].map(named),
		misconceptions: misconceptions.map((item) => ({ ...item, skillId: named(item.skillId) })),
		report: checkGraph(final, { skillRange: range }),
		refusedEdges: refusedEdges.map((edge) => ({
			...edge,
			from: named(edge.from),
			to: named(edge.to)
		})),
		reruns
	};
}
