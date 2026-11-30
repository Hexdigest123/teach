import type { AnswerType } from '../learning';
import { seededRandom, shuffled } from '../random';

/** One task of an old exam: which skill it tests, how it is answered, how many points it was worth. */
export interface ExamBlueprintTask {
	skillId: string;
	answerType: AnswerType;
	points: number;
}

export interface ExamCandidate {
	itemId: string;
	skillId: string;
	answerType: AnswerType;
	/** When the learner last saw this item, in milliseconds; null if never. */
	lastSeenAt: number | null;
}

export interface ExamSelection {
	itemIds: string[];
	/** Tasks the pool could not supply. */
	shortfall: number;
}

const cellKey = (skillId: string, answerType: AnswerType) => `${skillId}\u0000${answerType}`;

/**
 * Exam mode: a set of `count` items drawn to match the distribution of skills and answer types
 * (weighted by points) in the old exams. Each cell of the distribution gets its share by largest
 * remainder; unseen items come first, then the ones seen longest ago. A cell the pool cannot
 * fill is made up from the same skill with another answer type, then from the other cells in
 * order of weight, always staying with the skills of the blueprint. The result is ordered by the first appearance of the skill in the blueprint.
 */
export function selectExamSet(input: {
	blueprint: readonly ExamBlueprintTask[];
	candidates: readonly ExamCandidate[];
	count: number;
	seed: number;
}): ExamSelection {
	const { blueprint, candidates, count } = input;
	const weights = new Map<string, { skillId: string; answerType: AnswerType; weight: number }>();
	const skillOrder: string[] = [];
	for (const task of blueprint) {
		if (!skillOrder.includes(task.skillId)) skillOrder.push(task.skillId);
		const key = cellKey(task.skillId, task.answerType);
		const cell = weights.get(key) ?? {
			skillId: task.skillId,
			answerType: task.answerType,
			weight: 0
		};
		cell.weight += Math.max(task.points, 0);
		weights.set(key, cell);
	}
	const cells = [...weights.entries()].map(([key, cell]) => ({ key, ...cell }));
	const total = cells.reduce((sum, cell) => sum + cell.weight, 0);
	if (count <= 0 || cells.length === 0 || total <= 0) {
		return { itemIds: [], shortfall: Math.max(count, 0) };
	}

	// Largest remainder.
	const quotas = cells.map((cell) => {
		const exact = (count * cell.weight) / total;
		return { ...cell, quota: Math.floor(exact), remainder: exact - Math.floor(exact) };
	});
	let left = count - quotas.reduce((sum, cell) => sum + cell.quota, 0);
	for (const cell of [...quotas].sort(
		(a, b) => b.remainder - a.remainder || b.weight - a.weight || (a.key < b.key ? -1 : 1)
	)) {
		if (left <= 0) break;
		cell.quota += 1;
		left -= 1;
	}

	const random = seededRandom(input.seed);
	const pools = new Map<string, ExamCandidate[]>();
	for (const candidate of shuffled(random, candidates)) {
		const key = cellKey(candidate.skillId, candidate.answerType);
		const pool = pools.get(key);
		if (pool) pool.push(candidate);
		else pools.set(key, [candidate]);
	}
	for (const pool of pools.values()) {
		// Stable sort: unseen first, then the longest ago; the shuffle breaks ties.
		pool.sort((a, b) => (a.lastSeenAt ?? -Infinity) - (b.lastSeenAt ?? -Infinity));
	}
	const taken = new Set<string>();
	const take = (key: string): ExamCandidate | undefined => {
		const pool = pools.get(key) ?? [];
		const index = pool.findIndex((candidate) => !taken.has(candidate.itemId));
		if (index === -1) return undefined;
		const [candidate] = pool.splice(index, 1);
		taken.add(candidate!.itemId);
		return candidate;
	};

	const chosen: ExamCandidate[] = [];
	let missing = 0;
	const missingBySkill = new Map<string, number>();
	for (const cell of quotas) {
		for (let n = 0; n < cell.quota; n++) {
			const found = take(cell.key);
			if (found) chosen.push(found);
			else {
				missing += 1;
				missingBySkill.set(cell.skillId, (missingBySkill.get(cell.skillId) ?? 0) + 1);
			}
		}
	}
	const takeFromSkill = (skillId: string): ExamCandidate | undefined => {
		for (const key of [...pools.keys()].sort()) {
			if (!key.startsWith(`${skillId}\u0000`)) continue;
			const found = take(key);
			if (found) return found;
		}
		return undefined;
	};
	// Same skill, another answer type.
	for (const [skillId, wanted] of missingBySkill) {
		for (let n = 0; n < wanted; n++) {
			const found = takeFromSkill(skillId);
			if (found) {
				chosen.push(found);
				missing -= 1;
			}
		}
	}
	// Any skill of the blueprint, heaviest first.
	const skillWeight = new Map<string, number>();
	for (const cell of cells) {
		skillWeight.set(cell.skillId, (skillWeight.get(cell.skillId) ?? 0) + cell.weight);
	}
	const heaviest = [...skillWeight.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
	for (const [skillId] of heaviest) {
		while (missing > 0) {
			const found = takeFromSkill(skillId);
			if (!found) break;
			chosen.push(found);
			missing -= 1;
		}
	}
	const rank = (candidate: ExamCandidate) => skillOrder.indexOf(candidate.skillId);
	chosen.sort((a, b) => rank(a) - rank(b));
	return { itemIds: chosen.map((candidate) => candidate.itemId), shortfall: missing };
}
