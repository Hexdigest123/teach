/**
 * Orders checks so that skills joined by a `confusable` edge stand next to each other (the
 * learner has to tell them apart) and no two consecutive tasks belong to the same skill.
 *
 * `ranked` is in priority order. Confusable skills form groups; a group stands where its best
 * ranked member stands, and its members keep their rank order inside it. Then equal neighbours
 * are separated by swapping with the next different task, when there is one.
 */
export function orderChecks<T extends { skillId: string }>(
	ranked: readonly T[],
	confusable: ReadonlyMap<string, readonly string[]>
): T[] {
	const present = new Set(ranked.map((task) => task.skillId));
	const parent = new Map<string, string>();
	const find = (id: string): string => {
		let root = id;
		while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
		parent.set(id, root);
		return root;
	};
	for (const id of present) parent.set(id, id);
	for (const id of present) {
		for (const other of confusable.get(id) ?? []) {
			if (!present.has(other)) continue;
			const a = find(id);
			const b = find(other);
			if (a !== b) parent.set(b, a);
		}
	}
	const groups = new Map<string, T[]>();
	for (const task of ranked) {
		const key = find(task.skillId);
		const list = groups.get(key);
		if (list) list.push(task);
		else groups.set(key, [task]);
	}
	// Map keeps insertion order, which is the rank of each group's first member.
	const result = [...groups.values()].flat();
	for (let i = 1; i < result.length; i++) {
		if (result[i]!.skillId !== result[i - 1]!.skillId) continue;
		const swap = result.findIndex((task, j) => j > i && task.skillId !== result[i - 1]!.skillId);
		if (swap === -1) break;
		[result[i], result[swap]] = [result[swap]!, result[i]!];
	}
	return result;
}
