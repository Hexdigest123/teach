/**
 * Exam weights (docs 06, stage 6). A skill's weight is its share of the points of all old
 * exams, the mock exam included. A task with sub-tasks counts through its sub-tasks, so a
 * point is counted once. A primary skill takes `PRIMARY_SHARE` of a task's points when the
 * task has secondary skills, and the secondary skills divide the rest.
 */

export const PRIMARY_SHARE = 0.7;

export interface WeightTask {
	id: string;
	parentId: string | null;
	points: number | null;
}

export interface WeightMapping {
	taskId: string;
	skillId: string;
	role: 'primary' | 'secondary';
}

export interface TaskShare {
	taskId: string;
	skillId: string;
	role: 'primary' | 'secondary';
	share: number;
}

/** The share of each task that each skill gets; the shares of one task add up to 1. */
export function taskShares(mappings: readonly WeightMapping[]): TaskShare[] {
	const byTask = new Map<string, WeightMapping[]>();
	for (const mapping of mappings) {
		const list = byTask.get(mapping.taskId);
		if (list) list.push(mapping);
		else byTask.set(mapping.taskId, [mapping]);
	}
	const out: TaskShare[] = [];
	for (const [taskId, list] of byTask) {
		const primary = list.filter((m) => m.role === 'primary');
		const secondary = list.filter((m) => m.role === 'secondary');
		const first = primary[0] ?? secondary[0];
		if (!first) continue;
		const rest = (
			primary.length > 0 ? [...primary.slice(1), ...secondary] : secondary.slice(1)
		).filter((m) => m.skillId !== first.skillId);
		const firstShare = rest.length === 0 ? 1 : PRIMARY_SHARE;
		out.push({ taskId, skillId: first.skillId, role: 'primary', share: firstShare });
		const seen = new Set([first.skillId]);
		const uniqueRest = rest.filter((m) => !seen.has(m.skillId) && seen.add(m.skillId));
		for (const m of uniqueRest)
			out.push({
				taskId,
				skillId: m.skillId,
				role: 'secondary',
				share: (1 - firstShare) / uniqueRest.length
			});
	}
	return out;
}

/** The tasks whose points count: leaves, and a task with sub-tasks that have none of their own. */
export function countedTasks(tasks: readonly WeightTask[]): WeightTask[] {
	const children = new Map<string, WeightTask[]>();
	for (const task of tasks) {
		if (task.parentId === null) continue;
		const list = children.get(task.parentId);
		if (list) list.push(task);
		else children.set(task.parentId, [task]);
	}
	return tasks.filter((task) => {
		const kids = children.get(task.id) ?? [];
		if (kids.length === 0) return true;
		return kids.every((kid) => kid.points === null) && task.points !== null;
	});
}

export interface WeightResult {
	/** Per skill, between 0 and 1; the weights of all skills add up to 1 when there are points. */
	weights: Map<string, number>;
	totalPoints: number;
	/** Counted exam tasks that no skill is mapped to: the stage's gate. */
	unmappedTasks: string[];
}

/**
 * Where a task has no points of its own, a leaf of the same exam without points counts one;
 * where a sub-task has points and its parent has too, only the sub-tasks count.
 */
export function computeExamWeights(
	examTasks: readonly WeightTask[],
	mappings: readonly WeightMapping[]
): WeightResult {
	const counted = countedTasks(examTasks);
	const shares = new Map<string, TaskShare[]>();
	for (const share of taskShares(mappings)) {
		const list = shares.get(share.taskId);
		if (list) list.push(share);
		else shares.set(share.taskId, [share]);
	}
	const weights = new Map<string, number>();
	const unmapped: string[] = [];
	let total = 0;
	for (const task of counted) {
		const points = task.points ?? 1;
		const list = shares.get(task.id);
		if (!list) {
			unmapped.push(task.id);
			continue;
		}
		total += points;
		for (const share of list)
			weights.set(share.skillId, (weights.get(share.skillId) ?? 0) + points * share.share);
	}
	if (total > 0)
		for (const [skill, value] of weights) weights.set(skill, Math.min(1, value / total));
	return { weights, totalPoints: total, unmappedTasks: unmapped };
}
