import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkGraph } from './checks';
import { findCycle, isAcyclic } from './cycle';
import {
	addEdge,
	approveAll,
	approveSkills,
	deleteSkill,
	mergeSkills,
	removeEdge,
	renameSkill,
	splitSkill
} from './ops';
import type { Graph, GraphSkill } from './types';

const skill = (id: string, name = id, chunkIds: string[] = ['c1']): GraphSkill => ({
	id,
	slug: name.toLowerCase().replace(/\W+/g, '-'),
	name,
	descriptionMd: '',
	kind: 'procedural',
	targetLevel: 'apply',
	status: 'draft',
	chunkIds
});

const graphOf = (ids: string[]): Graph => ({ skills: ids.map((id) => skill(id)), edges: [] });

function must(result: ReturnType<typeof addEdge>): Graph {
	if (!result.ok) throw new Error(`refused: ${result.error.code}`);
	return result.graph;
}

describe('edge operations', () => {
	it('refuses an edge that closes a cycle and names it', () => {
		let graph = graphOf(['a', 'b', 'c']);
		graph = must(addEdge(graph, { from: 'a', to: 'b', type: 'requires' }));
		graph = must(addEdge(graph, { from: 'b', to: 'c', type: 'requires' }));
		const result = addEdge(graph, { from: 'c', to: 'a', type: 'requires' });
		expect(result).toMatchObject({ ok: false, error: { code: 'would_create_cycle' } });
		if (!result.ok) expect(result.error.cycle).toEqual(['c', 'a', 'b', 'c']);
	});

	it('refuses self edges, duplicates and unknown skills', () => {
		const graph = must(addEdge(graphOf(['a', 'b']), { from: 'a', to: 'b', type: 'requires' }));
		const code = (r: ReturnType<typeof addEdge>) => (r.ok ? 'ok' : r.error.code);
		expect(code(addEdge(graph, { from: 'a', to: 'a', type: 'requires' }))).toBe('self_edge');
		expect(code(addEdge(graph, { from: 'a', to: 'b', type: 'requires' }))).toBe('duplicate_edge');
		expect(code(addEdge(graph, { from: 'a', to: 'x', type: 'requires' }))).toBe('unknown_skill');
		expect(code(removeEdge(graph, { from: 'b', to: 'a', type: 'requires' }))).toBe('missing_edge');
	});

	it('stores a confusable edge with the smaller id first, whichever way it was given', () => {
		const graph = must(addEdge(graphOf(['a', 'b']), { from: 'b', to: 'a', type: 'confusable' }));
		expect(graph.edges).toMatchObject([{ from: 'a', to: 'b', type: 'confusable' }]);
		expect(addEdge(graph, { from: 'a', to: 'b', type: 'confusable' })).toMatchObject({
			ok: false
		});
		expect(removeEdge(graph, { from: 'b', to: 'a', type: 'confusable' }).ok).toBe(true);
	});

	it('lets a confusable edge run both ways around a requires edge', () => {
		let graph = must(addEdge(graphOf(['a', 'b']), { from: 'a', to: 'b', type: 'requires' }));
		graph = must(addEdge(graph, { from: 'b', to: 'a', type: 'confusable' }));
		expect(isAcyclic(graph)).toBe(true);
	});
});

describe('merge, split, rename, delete and approve', () => {
	it('moves the edges of a merged skill and drops the ones that would link it to itself', () => {
		let graph = graphOf(['a', 'b', 'c']);
		graph = must(addEdge(graph, { from: 'a', to: 'b', type: 'requires' }));
		graph = must(addEdge(graph, { from: 'c', to: 'a', type: 'requires' }));
		const merged = mergeSkills(graph, 'a', ['b']);
		expect(merged.ok && merged.graph.edges).toEqual([
			{ from: 'c', to: 'a', type: 'requires', rationale: '' }
		]);
		expect(merged.ok && merged.graph.skills.map((s) => s.id)).toEqual(['a', 'c']);
	});

	it('refuses a merge that would make skills require each other', () => {
		let graph = graphOf(['a', 'b', 'c']);
		graph = must(addEdge(graph, { from: 'a', to: 'b', type: 'requires' }));
		graph = must(addEdge(graph, { from: 'b', to: 'c', type: 'requires' }));
		expect(mergeSkills(graph, 'a', ['c'])).toMatchObject({
			ok: false,
			error: { code: 'would_create_cycle' }
		});
	});

	it('gives the parts of a split the edges of the original', () => {
		let graph = graphOf(['a', 'b', 'c']);
		graph = must(addEdge(graph, { from: 'a', to: 'b', type: 'requires' }));
		graph = must(addEdge(graph, { from: 'b', to: 'c', type: 'requires' }));
		const split = splitSkill(graph, 'b', [{ name: 'B one' }, { id: 'b2', name: 'B two' }]);
		expect(split.ok).toBe(true);
		if (!split.ok) return;
		expect(split.graph.skills.map((s) => s.id)).toEqual(['a', 'b', 'b2', 'c']);
		expect(split.graph.edges).toHaveLength(4);
		expect(isAcyclic(split.graph)).toBe(true);
		expect(splitSkill(graph, 'b', [{ name: 'only' }]).ok).toBe(false);
		expect(splitSkill(graph, 'b', [{ name: 'x' }, { name: 'y' }]).ok).toBe(false);
	});

	it('refuses a name that another skill has, whatever its case', () => {
		const graph = graphOf(['a', 'b']);
		expect(renameSkill(graph, 'a', ' B ')).toMatchObject({
			ok: false,
			error: { code: 'name_taken' }
		});
		expect(renameSkill(graph, 'a', 'Alpha').ok).toBe(true);
		expect(renameSkill(graph, 'a', '  ').ok).toBe(false);
	});

	it('removes a draft and retires an approved skill, edges gone in both cases', () => {
		let graph = graphOf(['a', 'b']);
		graph = must(addEdge(graph, { from: 'a', to: 'b', type: 'requires' }));
		const draft = deleteSkill(graph, 'a');
		expect(draft.ok && draft.graph.skills.map((s) => s.id)).toEqual(['b']);
		const approved = approveSkills(graph, ['a']);
		const retired = approved.ok ? deleteSkill(approved.graph, 'a') : approved;
		expect(retired.ok && retired.graph.skills.find((s) => s.id === 'a')?.status).toBe('retired');
		expect(retired.ok && retired.graph.edges).toEqual([]);
	});

	it('does not approve a skill without a source chunk', () => {
		const graph: Graph = { skills: [skill('a'), skill('b', 'b', [])], edges: [] };
		expect(approveAll(graph)).toMatchObject({ ok: false, error: { code: 'no_source' } });
		expect(approveSkills(graph, ['a']).ok).toBe(true);
	});
});

describe('structural checks', () => {
	it('reports a missing source, a duplicate name and the number of skills', () => {
		const graph: Graph = {
			skills: [skill('a', 'Same'), skill('b', 'same', []), skill('c', 'C')],
			edges: []
		};
		const report = checkGraph(graph, { chunkCount: 100 });
		const codes = report.findings.map((f) => f.code);
		expect(report.ok).toBe(false);
		expect(codes).toEqual(
			expect.arrayContaining(['no_source', 'duplicate_name', 'too_few_skills'])
		);
		expect(report.granularity).toBe('finer');
	});

	it('flags a skill that takes most of the tasks and one that no task tests', () => {
		const graph: Graph = { skills: [skill('a'), skill('b'), skill('c')], edges: [] };
		const report = checkGraph(graph, {
			skillRange: { min: 1, max: 10 },
			taskCoverage: {
				totalTasks: 10,
				perSkill: new Map([
					['a', 8],
					['b', 2]
				])
			}
		});
		expect(report.findings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ code: 'too_broad', skillIds: ['a'] }),
				expect.objectContaining({ code: 'untestable', skillIds: ['c'], severity: 'warning' })
			])
		);
	});

	it('finds a cycle that was put there from outside', () => {
		const graph: Graph = {
			skills: [skill('a'), skill('b')],
			edges: [
				{ from: 'a', to: 'b', type: 'requires', rationale: '' },
				{ from: 'b', to: 'a', type: 'requires', rationale: '' }
			]
		};
		expect(findCycle(graph)).toBeDefined();
		expect(checkGraph(graph, { skillRange: { min: 1, max: 5 } }).findings[0]?.code).toBe('cycle');
	});
});

// The exit criterion: no sequence of edit operations creates a cycle among the requires edges.
describe('property: no sequence of edits creates a cycle', () => {
	const ids = ['s1', 's2', 's3', 's4', 's5', 's6'];
	const id = fc.constantFrom(...ids, 'unknown');
	const fresh = fc.constantFrom('n1', 'n2', 'n3', 'n4', 'n5', 'n6', 's1');
	const edgeType = fc.constantFrom('requires', 'confusable', 'requires') as fc.Arbitrary<
		'requires' | 'confusable'
	>;
	const operation = fc.oneof(
		fc.record({ op: fc.constant('add' as const), from: id, to: id, type: edgeType }),
		fc.record({ op: fc.constant('remove' as const), from: id, to: id, type: edgeType }),
		fc.record({
			op: fc.constant('merge' as const),
			keep: id,
			drop: fc.array(id, { maxLength: 3 })
		}),
		fc.record({
			op: fc.constant('split' as const),
			id,
			parts: fc.array(fc.record({ id: fresh, name: fc.constantFrom('x', 'y', 'z', 'w', 'S1') }), {
				maxLength: 3
			})
		}),
		fc.record({ op: fc.constant('rename' as const), id, name: fc.constantFrom('x', 'y', 'Q', '') }),
		fc.record({ op: fc.constant('delete' as const), id }),
		fc.record({ op: fc.constant('approve' as const), ids: fc.array(id, { maxLength: 3 }) })
	);

	it('holds after every step of random edit sequences', () => {
		fc.assert(
			fc.property(fc.array(operation, { maxLength: 60 }), (steps) => {
				let graph = graphOf(ids);
				for (const step of steps) {
					let result;
					switch (step.op) {
						case 'add':
							result = addEdge(graph, step);
							break;
						case 'remove':
							result = removeEdge(graph, step);
							break;
						case 'merge':
							result = mergeSkills(graph, step.keep, step.drop);
							break;
						case 'split':
							result = splitSkill(
								graph,
								step.id,
								step.parts.map((part, index) =>
									index === 0 ? { name: part.name } : { id: part.id, name: part.name }
								)
							);
							break;
						case 'rename':
							result = renameSkill(graph, step.id, step.name);
							break;
						case 'delete':
							result = deleteSkill(graph, step.id);
							break;
						case 'approve':
							result = approveSkills(graph, step.ids);
							break;
					}
					if (result.ok) graph = result.graph;
					expect(findCycle(graph)).toBeUndefined();
					const known = new Set(graph.skills.map((s) => s.id));
					const seen = new Set<string>();
					for (const edge of graph.edges) {
						expect(edge.from).not.toBe(edge.to);
						expect(known.has(edge.from) && known.has(edge.to)).toBe(true);
						if (edge.type === 'confusable') expect(edge.from < edge.to).toBe(true);
						const key = `${edge.from}|${edge.to}|${edge.type}`;
						expect(seen.has(key)).toBe(false);
						seen.add(key);
					}
					expect(new Set(graph.skills.map((s) => s.id)).size).toBe(graph.skills.length);
					expect(new Set(graph.skills.map((s) => s.slug)).size).toBe(graph.skills.length);
				}
			}),
			{ numRuns: 400 }
		);
	});
});
