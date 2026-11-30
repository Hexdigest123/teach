import type {
	EmbeddingRequest,
	EmbeddingResponse,
	ModelRequest,
	ModelResponse,
	ProviderAdapter
} from '@teach/llm';
import { fakeEmbedding } from '../embed';
import { referencePages, skillNames, type SkillKey } from './fixture';

/**
 * A stand-in for the model providers, for the tests of the pipeline. It answers the prompts of
 * the ingestion by keyword rules over the fixture course, in the shape each prompt's schema
 * asks for. It is a stub: its answers say nothing about what a real model does, and the
 * measures taken against it are marked as such in the fixture report.
 */
export interface StubModelOptions {
	/** Pages (from 1) whose transcription gets a wrong formula, to see that the measure notices. */
	corruptPages?: number[];
	/** Proposes an edge that would close a circle, to see that the structural check refuses it. */
	proposeCycle?: boolean;
	/** Calls made, by prompt schema name. */
	calls?: Map<string, number>;
}

const skillRules: { key: SkillKey; pattern: RegExp; kind: string; level: string }[] = [
	{
		key: 'eigen-concept',
		pattern: /\*\*Definition 1 |\*\*Theorem 1\./,
		kind: 'conceptual',
		level: 'recall'
	},
	{ key: 'charpoly', pattern: /characteristic polynomial/i, kind: 'procedural', level: 'apply' },
	{
		key: 'compute-eigenvalues',
		pattern: /eigenvalues are|compute (all )?the eigenvalues|eigenvalues of/i,
		kind: 'procedural',
		level: 'apply'
	},
	{ key: 'eigenspace', pattern: /eigenspace/i, kind: 'procedural', level: 'apply' },
	{ key: 'diagonalisable', pattern: /diagonalisable/i, kind: 'conceptual', level: 'apply' },
	{ key: 'matrix-power', pattern: /A\^k|A\^\{?\d|power/i, kind: 'procedural', level: 'apply' }
];

function text(request: ModelRequest): string {
	const content = request.messages.map((m) =>
		typeof m.content === 'string'
			? m.content
			: m.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n')
	);
	return content.join('\n');
}

function transcribe(request: ModelRequest, options: StubModelOptions) {
	const page = Number(/Page (\d+)\./.exec(text(request))?.[1] ?? '0');
	let markdown = referencePages()[page - 1] ?? '';
	if (options.corruptPages?.includes(page))
		markdown = markdown.replace(/\$[^$]+\$/, '$\\lambda = 99$');
	return { markdown, legible: true };
}

interface Item {
	role: 'task' | 'solution';
	label: string;
	parent_label: string | null;
	text_md: string;
	points: number | null;
	page_from: number;
	page_to: number;
}

function extractTasks(request: ModelRequest) {
	const body = text(request);
	const isSolution = /# Solutions?\b/.test(body);
	const items: Item[] = [];
	let page = 1;
	let current: { label: string; points: number | null; page: number; lines: string[] } | undefined;
	const flush = () => {
		if (!current) return;
		const role = isSolution ? 'solution' : 'task';
		const lines = current.lines.filter((l) => l.trim() !== '');
		const head = lines.filter((l) => !/^[a-z]\)/.test(l));
		const subs = lines.filter((l) => /^[a-z]\)/.test(l));
		if (head.length > 0)
			items.push({
				role,
				label: current.label,
				parent_label: null,
				text_md: head.join('\n'),
				points: current.points,
				page_from: current.page,
				page_to: current.page
			});
		for (const sub of subs) {
			const match = /^([a-z])\)\s*(?:\((\d+) points?\)\s*)?(.*)$/.exec(sub)!;
			items.push({
				role,
				label: match[1]!,
				parent_label: current.label,
				text_md: match[3]!,
				points: match[2] ? Number(match[2]) : null,
				page_from: current.page,
				page_to: current.page
			});
		}
		current = undefined;
	};
	for (const line of body.split('\n')) {
		const marker = /^\[page (\d+)\]$/.exec(line);
		if (marker) page = Number(marker[1]);
		const heading = /^## (?:Task|Solution) (\d+)(?: \((\d+) points?\))?/.exec(line);
		if (heading) {
			flush();
			current = {
				label: heading[1]!,
				points: heading[2] ? Number(heading[2]) : null,
				page,
				lines: []
			};
		} else if (current && !line.startsWith('<<<') && !line.startsWith('[page'))
			current.lines.push(line);
	}
	flush();
	return { items };
}

function skillLines(body: string): { id: string; name: string }[] {
	const section = /<<<DATA skills>>>\n([\s\S]*?)\n<<<END skills>>>/.exec(body)?.[1] ?? '';
	return section
		.split('\n')
		.map((line) => /^([^:]+): (.*?)\.(?: |$)/.exec(line))
		.filter((m): m is RegExpExecArray => m !== null)
		.map((m) => ({ id: m[1]!, name: m[2]! }));
}

function idOf(skills: { id: string; name: string }[], key: SkillKey): string | undefined {
	const names = skillNames[key];
	return skills.find((skill) => names.includes(skill.name))?.id;
}

function candidates(request: ModelRequest) {
	const body = text(request);
	const isSheet = body.includes('# Exercise sheet');
	const chunks = [
		...body.matchAll(/\[chunk ([^\]]+)\] \((\w+)\)\n([\s\S]*?)(?=\n\n\[chunk |\n<<<END)/g)
	].map((m) => ({ id: m[1]!, content: m[3]! }));
	const skills = [];
	for (const rule of skillRules) {
		const refs = chunks
			.filter((chunk) => rule.pattern.test(chunk.content))
			.map((chunk) => chunk.id);
		if (refs.length === 0) continue;
		const names = skillNames[rule.key];
		skills.push({
			name: rule.key === 'compute-eigenvalues' && isSheet ? names[1]! : names[0]!,
			description_md: `Skill: ${names[0]!}.`,
			kind: rule.kind,
			target_level: rule.level,
			chunk_refs: refs
		});
	}
	return { skills };
}

function consolidate(request: ModelRequest) {
	const skills = skillLines(text(request));
	const names = skillNames['compute-eigenvalues'];
	const keep = skills.find((skill) => skill.name === names[0])?.id;
	const other = skills.find((skill) => skill.name === names[1]);
	if (keep && other && other.id !== keep)
		return { groups: [{ keep_id: keep, merge_ids: [other.id], name: names[0]! }] };
	return { groups: [] };
}

function edges(request: ModelRequest, options: StubModelOptions) {
	const skills = skillLines(text(request));
	const id = (key: SkillKey) => idOf(skills, key);
	const chain: [SkillKey, SkillKey][] = [
		['eigen-concept', 'charpoly'],
		['charpoly', 'compute-eigenvalues'],
		['compute-eigenvalues', 'eigenspace'],
		['eigenspace', 'diagonalisable'],
		['diagonalisable', 'matrix-power']
	];
	const out: { from_id: string; to_id: string; type: string; rationale: string }[] = [];
	for (const [from, to] of chain)
		if (id(from) && id(to))
			out.push({
				from_id: id(from)!,
				to_id: id(to)!,
				type: 'requires',
				rationale: `${skillNames[to][0]!} builds on ${skillNames[from][0]!}.`
			});
	if (id('eigen-concept') && id('eigenspace'))
		out.push({
			from_id: id('eigen-concept')!,
			to_id: id('eigenspace')!,
			type: 'confusable',
			rationale: 'Eigenvalue and eigenspace are often confused.'
		});
	if (options.proposeCycle !== false && id('matrix-power') && id('eigen-concept'))
		out.push({
			from_id: id('matrix-power')!,
			to_id: id('eigen-concept')!,
			type: 'requires',
			rationale: 'A circle, which must be refused.'
		});
	return { edges: out };
}

function misconceptions(request: ModelRequest) {
	const skills = skillLines(text(request));
	const items: { skill_id: string; label: string; description_md: string }[] = [];
	const compute = idOf(skills, 'compute-eigenvalues');
	if (compute)
		items.push({
			skill_id: compute,
			label: 'Eigenvalues are the diagonal entries',
			description_md: 'Only true for triangular matrices.'
		});
	const diag = idOf(skills, 'diagonalisable');
	if (diag)
		items.push({
			skill_id: diag,
			label: 'A repeated eigenvalue means not diagonalisable',
			description_md: 'The identity matrix has one eigenvalue and is diagonal.'
		});
	return { items };
}

const mapRules: [RegExp, SkillKey][] = [
	[/characteristic polynomial/i, 'charpoly'],
	[/eigenspace/i, 'eigenspace'],
	[/diagonalisable/i, 'diagonalisable'],
	[/A\^\{?\d/, 'matrix-power'],
	[/eigenvalues/i, 'compute-eigenvalues']
];

function mapTasks(request: ModelRequest) {
	const body = text(request);
	const skills = skillLines(body);
	const section = /<<<DATA tasks>>>\n([\s\S]*?)\n<<<END tasks>>>/.exec(body)?.[1] ?? '';
	const mappings = [];
	for (const entry of section.split(/\n\n(?=[0-9a-f-]{36}: )/)) {
		const match = /^([0-9a-f-]{36}): ([\s\S]*)$/.exec(entry);
		if (!match) continue;
		const rule = mapRules.find(([pattern]) => pattern.test(match[2]!));
		const id = rule && idOf(skills, rule[1]);
		if (id) mappings.push({ task_id: match[1]!, primary_skill_id: id, secondary_skill_ids: [] });
	}
	return { mappings };
}

/** The adapter to give `createGateway({ adapterFor })`. */
export function stubModelAdapter(options: StubModelOptions = {}): ProviderAdapter {
	const answer = (request: ModelRequest): unknown => {
		switch (request.jsonSchema?.name.replaceAll('-', '_')) {
			case 'ingest_transcribe_page':
				return transcribe(request, options);
			case 'ingest_extract_tasks':
				return extractTasks(request);
			case 'ingest_skill_candidates':
				return candidates(request);
			case 'ingest_skill_consolidate':
				return consolidate(request);
			case 'ingest_skill_edges':
				return edges(request, options);
			case 'ingest_skill_misconceptions':
				return misconceptions(request);
			case 'ingest_map_tasks':
				return mapTasks(request);
			default:
				return {};
		}
	};
	return {
		kind: 'openai_compatible',
		complete(request): Promise<ModelResponse> {
			const name = request.jsonSchema?.name ?? 'text';
			options.calls?.set(name, (options.calls.get(name) ?? 0) + 1);
			return Promise.resolve({
				text: JSON.stringify(answer(request)),
				usage: { inputTokens: 100, outputTokens: 50 },
				finishReason: 'stop'
			});
		},
		// eslint-disable-next-line require-yield, @typescript-eslint/require-await
		async *stream() {
			throw new Error('The stub model does not stream');
		},
		embed(request: EmbeddingRequest): Promise<EmbeddingResponse> {
			options.calls?.set('embed', (options.calls.get('embed') ?? 0) + 1);
			return Promise.resolve({
				embeddings: request.input.map(fakeEmbedding),
				usage: { inputTokens: request.input.length * 10, outputTokens: 0 }
			});
		}
	};
}
