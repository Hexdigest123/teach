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

async function draftCandidates(options: DraftOptions): Promise<Candidate[]> {
	const out: Candidate[] = [];
	const parts = sections(options.chunks, options.maxSectionCharacters);
	for (const [index, section] of parts.entries()) {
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
		await options.onStep?.(index + 1, parts.length + 3);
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

/** Candidates become draft skills; two with the same name are one before the model sees them. */
function toGraph(candidates: readonly Candidate[], newId: () => string): Graph {
	const taken = new Set<string>();
	const byName = new Map<string, GraphSkill>();
	for (const candidate of candidates) {
		const key = candidate.name.toLocaleLowerCase('de');
		const existing = byName.get(key);
		if (existing) {
			existing.chunkIds = [...new Set([...existing.chunkIds, ...candidate.chunkIds])];
			continue;
		}
		byName.set(key, {
			id: newId(),
			slug: slugOf(candidate.name, taken),
			name: candidate.name,
			descriptionMd: candidate.descriptionMd,
			kind: candidate.kind,
			targetLevel: candidate.targetLevel,
			status: 'draft',
			chunkIds: [...candidate.chunkIds]
		});
	}
	return { skills: [...byName.values()], edges: [] };
}

async function consolidate(
	options: DraftOptions,
	graph: Graph,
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
		const result = mergeSkills(merged, group.keep_id, group.merge_ids, group.name);
		// A group that names a skill that does not exist, or a name that is taken, is dropped.
		if (result.ok) merged = result.graph;
		else {
			const withoutName = mergeSkills(merged, group.keep_id, group.merge_ids);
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
	const candidates = await draftCandidates(options);
	const base = toGraph(candidates, options.newId);
	const steps = sections(options.chunks, options.maxSectionCharacters).length + 3;
	const range = skillRangeFor(options.chunks.length);

	let graph = await consolidate(options, base, null);
	await options.onStep?.(steps - 2, steps);
	let reruns = 0;
	const first = checkGraph(graph, { skillRange: range });
	if (first.granularity !== null) {
		graph = await consolidate(options, base, first.granularity);
		reruns = 1;
	}

	const refusedEdges: DraftResult['refusedEdges'] = [];
	if (graph.skills.length >= 2) {
		const value = await askObject(options.gateway, {
			role: 'author',
			prompt: ingestSkillEdges,
			context: { ...options.context, entityKind: 'course' },
			messages: [{ role: 'user', content: untrusted('skills', describeSkills(graph)) }]
		});
		for (const edge of value.edges) {
			const result = addEdge(graph, {
				from: edge.from_id,
				to: edge.to_id,
				type: edge.type,
				rationale: edge.rationale
			});
			if (result.ok) graph = result.graph;
			else refusedEdges.push({ from: edge.from_id, to: edge.to_id, code: result.error.code });
		}
	}
	await options.onStep?.(steps - 1, steps);

	const misconceptions: DraftMisconception[] = [];
	if (graph.skills.length > 0) {
		const value = await askObject(options.gateway, {
			role: 'author',
			prompt: ingestSkillMisconceptions,
			context: { ...options.context, entityKind: 'course' },
			messages: [{ role: 'user', content: untrusted('skills', describeSkills(graph)) }]
		});
		const known = new Set(graph.skills.map((skill) => skill.id));
		const perSkill = new Map<string, number>();
		for (const item of value.items) {
			const count = perSkill.get(item.skill_id) ?? 0;
			if (!known.has(item.skill_id) || count >= MAX_MISCONCEPTIONS || item.label.trim() === '')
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

	return {
		graph,
		misconceptions,
		report: checkGraph(graph, { skillRange: range }),
		refusedEdges,
		reruns
	};
}
