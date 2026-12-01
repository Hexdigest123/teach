/**
 * Which items may serve as a check (docs/03, research review S2): only items of check templates,
 * never a probe, a worked example, a practice item or an item held out for a mock exam. Old exam
 * tasks of check templates stay in the pool: they are what a calibration exam is made of.
 */
export const isCheckItem = (row: { purpose: string; heldout: boolean }): boolean =>
	row.purpose === 'check' && !row.heldout;

/**
 * Minutes one check on each skill takes for planning: the median expected time of the skill's
 * check items (the template's estimate, copied to each item). A skill with no check item is not
 * in the map and the composer uses its planning figure.
 */
export function expectedMinutesBySkill(
	rows: readonly { skillId: string; expectedSeconds: number }[]
): Map<string, number> {
	const bySkill = new Map<string, number[]>();
	for (const row of rows) {
		if (!(row.expectedSeconds > 0)) continue;
		bySkill.set(row.skillId, [...(bySkill.get(row.skillId) ?? []), row.expectedSeconds]);
	}
	const minutes = new Map<string, number>();
	for (const [skillId, seconds] of bySkill) {
		const sorted = [...seconds].sort((a, b) => a - b);
		const mid = Math.floor(sorted.length / 2);
		const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
		minutes.set(skillId, median / 60);
	}
	return minutes;
}

/**
 * When the learner last saw each item: the later of their last attempt and their last reading
 * of it (a worked example read in an introduction counts as seen).
 */
export function mergeSeen(...sources: ReadonlyMap<string, number>[]): Map<string, number> {
	const seen = new Map<string, number>();
	for (const source of sources) {
		for (const [itemId, at] of source) seen.set(itemId, Math.max(seen.get(itemId) ?? at, at));
	}
	return seen;
}
