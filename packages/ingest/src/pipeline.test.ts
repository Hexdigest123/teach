import { createGateway } from '@teach/llm';
import { memoryRequestStore, memoryStore, stubBatchApi } from '@teach/llm/testing';
import { describe, expect, it } from 'vitest';
import { fakeEmbedder, gatewayEmbedder } from './embed';
import { evaluateGraph, evaluateMapping } from './evaluate';
import { findCycle } from './graph/cycle';
import { draftGraph, type DraftChunk } from './graph/draft';
import { segmentPages } from './segment/segment';
import { extractTaskItems, pairTasks } from './tasks/extract';
import { mapTasksToSkills } from './tasks/map';
import {
	fixtureFiles,
	referenceGraph,
	referencePages,
	referenceTaskSkills,
	skillNames,
	stubModelAdapter,
	type SkillKey
} from './testing';

// The ingestion passes against the stub model, through the real gateway: slots, budget check,
// schema validation, call log. No database here; the integration test of the worker has one.

function setup(options: Parameters<typeof stubModelAdapter>[0] = {}) {
	const calls = new Map<string, number>();
	const store = memoryStore({ slots: { author: {}, vision: {}, embed: {} } });
	const adapter = stubModelAdapter({ ...options, calls });
	const gateway = createGateway({ store, adapterFor: () => adapter });
	return { gateway, store, calls };
}

function textOf(name: string): string {
	return new TextDecoder().decode(fixtureFiles().find((f) => f.filename === name)!.bytes);
}

let counter = 0;
const newId = () => `s${(counter += 1)}`;

function chunksOf(): DraftChunk[] {
	const docs: [string, string][] = [
		['lecture', referencePages().join('\n\n')],
		['sheet', textOf('sheet.md')],
		['solutions', textOf('solutions.md')]
	];
	return docs.flatMap(([documentId, md], d) =>
		segmentPages([{ number: 1, markdown: md }]).map((chunk) => ({
			id: `${d}-${chunk.ordinal}`,
			documentId,
			ordinal: chunk.ordinal,
			kind: chunk.kind,
			contentMd: chunk.contentMd
		}))
	);
}

describe('a draft that runs again', () => {
	it('sends the very same requests, so that a batch gateway answers it from its store', async () => {
		const calls = new Map<string, number>();
		const store = memoryStore({ slots: { author: {}, embed: {} } });
		const adapter = stubModelAdapter({ calls });
		const batch = stubBatchApi(adapter);
		const requests = memoryRequestStore();
		const gateway = createGateway({
			store,
			adapterFor: () => Object.assign(adapter, { batch }),
			background: {
				mode: 'batch',
				requests,
				transport: { windowMs: 5, pollMs: { first: 1, max: 5 } }
			}
		});
		const draft = (prefix: string) => {
			let made = 0;
			return draftGraph({
				gateway,
				embed: fakeEmbedder,
				context: { courseId: 'c1' },
				chunks: chunksOf(),
				newId: () => `${prefix}${(made += 1)}`
			});
		};
		const first = await draft('first-');
		const asked = [...calls.values()].reduce((sum, n) => sum + n, 0);
		const submitted = batch.submitted.length;
		// Every section in one batch, then consolidation, then edges and misconceptions together.
		expect(batch.submitted[0]!.customIds.length).toBeGreaterThan(1);
		const second = await draft('second-');
		expect([...calls.values()].reduce((sum, n) => sum + n, 0)).toBe(asked);
		expect(batch.submitted).toHaveLength(submitted);
		expect(second.graph.skills.map((s) => s.name)).toEqual(first.graph.skills.map((s) => s.name));
		expect(second.newSkillIds.every((id) => id.startsWith('second-'))).toBe(true);
		expect(second.graph.edges.length).toBe(first.graph.edges.length);
	});
});

describe('drafting the skill graph', () => {
	it('drafts, consolidates, connects and checks, and refuses the circle the model proposed', async () => {
		const { gateway, store } = setup();
		const progress: number[] = [];
		const result = await draftGraph({
			gateway,
			embed: fakeEmbedder,
			context: { courseId: 'c1' },
			chunks: chunksOf(),
			newId,
			onStep: (done) => void progress.push(done)
		});
		expect(result.graph.skills.map((s) => s.name).sort()).toEqual(
			Object.values(skillNames)
				.map((names) => names[0]!)
				.sort()
		);
		expect(findCycle(result.graph)).toBeUndefined();
		expect(result.refusedEdges).toEqual([
			{
				from: expect.any(String) as string,
				to: expect.any(String) as string,
				code: 'would_create_cycle'
			}
		]);
		expect(result.report.ok).toBe(true);
		expect(result.misconceptions).toHaveLength(2);
		expect(result.graph.skills.every((s) => s.chunkIds.length > 0 && s.status === 'draft')).toBe(
			true
		);
		expect(progress.at(-1)).toBeGreaterThan(0);
		// Every call is one row in the call log, with the prompt it ran.
		const prompts = new Set(store.calls.map((c) => c.promptId));
		expect(prompts).toEqual(
			new Set([
				'ingest.skill-candidates',
				'ingest.skill-consolidate',
				'ingest.skill-edges',
				'ingest.skill-misconceptions'
			])
		);
		const reference = referenceGraph();
		const names = new Map(result.graph.skills.map((s) => [s.id, s.name]));
		const evaluation = evaluateGraph(
			{
				skills: result.graph.skills,
				edges: result.graph.edges.map((e) => ({ ...e }))
			},
			reference
		);
		expect(names.size).toBe(6);
		expect(evaluation).toMatchObject({ found: 6, invented: 0, edgePrecision: 1, recall: 1 });
	});

	it('adds a document to an existing graph without touching what is there', async () => {
		const { gateway } = setup();
		const all = chunksOf();
		const lecture = all.filter((c) => c.documentId === 'lecture');
		const rest = all.filter((c) => c.documentId !== 'lecture');
		const first = await draftGraph({
			gateway,
			embed: fakeEmbedder,
			context: { courseId: 'c1' },
			chunks: lecture,
			newId
		});
		const approved = {
			...first.graph,
			skills: first.graph.skills.map((s, i) =>
				i === 0 ? { ...s, status: 'approved' as const } : s
			)
		};
		const second = await draftGraph({
			gateway,
			embed: fakeEmbedder,
			context: { courseId: 'c1' },
			chunks: rest,
			newId,
			existing: approved,
			totalChunkCount: all.length
		});
		// Every skill that was there is still there, with its id, name and status.
		for (const skill of approved.skills) {
			const kept = second.graph.skills.find((s) => s.id === skill.id);
			expect(kept).toMatchObject({ name: skill.name, status: skill.status });
			expect(kept!.chunkIds).toEqual(expect.arrayContaining(skill.chunkIds));
		}
		expect(second.graph.skills).toHaveLength(approved.skills.length);
		// The sheet's spelling of a skill was merged into the existing one and points to its tasks too.
		const compute = second.graph.skills.find(
			(s) => s.name === skillNames['compute-eigenvalues'][0]
		)!;
		expect(compute.chunkIds.some((id) => id.startsWith('1-'))).toBe(true);
		expect(second.newSkillIds).toEqual([]);
		expect(findCycle(second.graph)).toBeUndefined();
	});

	it('keeps the held-out exam out of the sections it is given, by what the caller passes', () => {
		const exam = textOf('exam-mock.md');
		const chunks = chunksOf();
		expect(chunks.some((c) => c.contentMd.includes(exam.slice(0, 20)))).toBe(false);
	});

	it('writes the embeddings of the chunks through the embed slot', async () => {
		const { gateway, store, calls } = setup();
		const vectors = await gatewayEmbedder(gateway, { courseId: 'c1' })(
			Array.from({ length: 70 }, (_, i) => `text ${i}`)
		);
		expect(vectors).toHaveLength(70);
		expect(vectors[0]).toHaveLength(1024);
		expect(calls.get('embed')).toBe(2);
		expect(store.calls.filter((c) => c.role === 'embed')).toHaveLength(2);
	});
});

describe('tasks and mapping against the stub model', () => {
	it('extracts the tasks of the sheet with sub-tasks and points, and pairs the solutions', async () => {
		const { gateway } = setup();
		const [sheet, solutions] = [textOf('sheet.md'), textOf('solutions.md')];
		const items = [
			...(await extractTaskItems(gateway, [{ number: 1, markdown: sheet }], {})),
			...(await extractTaskItems(gateway, [{ number: 1, markdown: solutions }], {}))
		];
		const pairing = await pairTasks(items, fakeEmbedder);
		expect(pairing.tasks.map((t) => `${t.parentLabel ?? ''}${t.label}`)).toEqual([
			'1',
			'2',
			'2a',
			'2b',
			'3',
			'4'
		]);
		expect(pairing.tasks.find((t) => t.label === 'b')).toMatchObject({
			points: 4,
			paired: 'label'
		});
		expect(pairing.tasks.find((t) => t.label === '2')!.solutionMd).toBeNull();
		expect(pairing.tasks.filter((t) => t.solutionMd !== null)).toHaveLength(5);
		expect(pairing.unpairedSolutions).toEqual([]);
	});

	it('maps every task, including the exam, and agrees with the hand labels', async () => {
		const { gateway } = setup();
		const skills = (Object.keys(skillNames) as SkillKey[]).map((key) => ({
			id: `id-${key}`,
			name: skillNames[key][0]!,
			descriptionMd: ''
		}));
		const labels = referenceTaskSkills();
		const tasks: { id: string; label: string; promptMd: string; file: string }[] = [];
		for (const file of ['sheet.md', 'exam-mock.md']) {
			const items = await extractTaskItems(gateway, [{ number: 1, markdown: textOf(file) }], {});
			for (const item of items.filter((i) => i.role === 'task'))
				if (labels[file]![`${item.parentLabel ?? ''}${item.label}`] !== undefined)
					tasks.push({
						id: `00000000-0000-4000-8000-${String(tasks.length).padStart(12, '0')}`,
						label: `${item.parentLabel ?? ''}${item.label}`,
						promptMd: item.textMd,
						file
					});
		}
		const result = await mapTasksToSkills(gateway, fakeEmbedder, skills, tasks, {});
		expect(result.fallbacks).toEqual([]);
		const draft = new Map(
			result.mappings.filter((m) => m.role === 'primary').map((m) => [m.taskId, m.skillId])
		);
		const hand = new Map(tasks.map((t) => [t.id, `id-${labels[t.file]![t.label]!}`] as const));
		expect(evaluateMapping(draft, hand)).toMatchObject({ tasks: 8, agreement: 1 });
	});

	it('takes the nearest skill for a task the model did not map, and says so', async () => {
		const { gateway } = setup();
		const skills = [
			{ id: 'a', name: 'Characteristic polynomial', descriptionMd: 'determinant polynomial' },
			{ id: 'b', name: 'Determine an eigenspace', descriptionMd: 'kernel basis eigenvectors' }
		];
		const result = await mapTasksToSkills(
			gateway,
			fakeEmbedder,
			skills,
			[
				{
					id: '00000000-0000-4000-8000-000000000001',
					label: 'x',
					promptMd: 'Find the kernel basis of the eigenvectors.'
				}
			],
			{}
		);
		expect(result.fallbacks).toHaveLength(1);
		expect(result.mappings[0]).toMatchObject({ skillId: 'b', role: 'primary' });
	});
});
