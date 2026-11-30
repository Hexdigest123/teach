/**
 * The measures of docs 12 for the model-dependent parts of ingestion, as pure functions over
 * a draft and a hand-made reference. Scores are recorded with model, prompt version and tool
 * versions; they are reported and do not block a merge.
 */

export interface ReferenceGraph {
	skills: { key: string; name: string; aliases?: string[] }[];
	/** `requires` edges between reference keys: `from` is needed by `to`. */
	edges: { from: string; to: string }[];
}

export interface DraftForEvaluation {
	skills: { id: string; name: string }[];
	edges: { from: string; to: string; type: string }[];
}

const norm = (text: string) =>
	text
		.toLocaleLowerCase('de')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

export interface GraphEvaluation {
	referenceSkills: number;
	draftSkills: number;
	/** Reference skills that the draft has, by name or alias. */
	found: number;
	/** Draft skills that no reference skill matches: invented or finer than the reference. */
	invented: number;
	/** Of the draft's requires edges between matched skills, the share the reference has. */
	edgePrecision: number | null;
	recall: number;
}

export function evaluateGraph(
	draft: DraftForEvaluation,
	reference: ReferenceGraph
): GraphEvaluation {
	const keyOfDraft = new Map<string, string>();
	for (const skill of draft.skills) {
		const name = norm(skill.name);
		const match = reference.skills.find((ref) =>
			[ref.name, ...(ref.aliases ?? [])].some((alias) => norm(alias) === name)
		);
		if (match) keyOfDraft.set(skill.id, match.key);
	}
	const foundKeys = new Set(keyOfDraft.values());
	const referenceEdges = new Set(reference.edges.map((edge) => `${edge.from}>${edge.to}`));
	const draftEdges = draft.edges
		.filter((edge) => edge.type === 'requires')
		.map((edge) => [keyOfDraft.get(edge.from), keyOfDraft.get(edge.to)] as const)
		.filter(
			(pair): pair is readonly [string, string] => pair[0] !== undefined && pair[1] !== undefined
		);
	const correct = draftEdges.filter(([from, to]) => referenceEdges.has(`${from}>${to}`)).length;
	return {
		referenceSkills: reference.skills.length,
		draftSkills: draft.skills.length,
		found: foundKeys.size,
		invented: draft.skills.length - keyOfDraft.size,
		edgePrecision: draftEdges.length === 0 ? null : correct / draftEdges.length,
		recall: reference.skills.length === 0 ? 1 : foundKeys.size / reference.skills.length
	};
}

/** Agreement of a task-to-skill mapping with hand labels: share of tasks with the same primary skill. */
export function evaluateMapping(
	draft: ReadonlyMap<string, string>,
	labels: ReadonlyMap<string, string>
): { tasks: number; agreeing: number; agreement: number } {
	let agreeing = 0;
	for (const [task, skill] of labels) if (draft.get(task) === skill) agreeing += 1;
	return {
		tasks: labels.size,
		agreeing,
		agreement: labels.size === 0 ? 1 : agreeing / labels.size
	};
}
