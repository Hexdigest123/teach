import type { DiagnosisGroup, MasteryEpisode } from './replay';
import { MIN_REPORT_ANSWERS, pointsBetween, shareOf, type Tally } from './sample';

export type PaceGroup = 'fast' | 'middle' | 'slow';

export interface EquityGroup<G extends string> {
	group: G;
	/** Skills of learners in the group that became mastered. */
	episodes: number;
	answers: number;
	/** Delayed accuracy on new variants after mastery; null below the minimum. */
	accuracy: number | null;
}

/** `gap`: the groups differ by the threshold or more; `even`: they do not. */
export type EquityVerdict = 'gap' | 'even' | 'insufficient';

export interface EquitySplit<G extends string> {
	groups: EquityGroup<G>[];
	/** Highest minus lowest accuracy in points, when every group has enough answers. */
	gap: number | null;
	verdict: EquityVerdict;
}

export interface MasteryEquity {
	episodes: number;
	pace: EquitySplit<PaceGroup>;
	diagnosis: EquitySplit<DiagnosisGroup>;
}

export interface EquityOptions {
	/** Answers every group needs before the groups are compared. */
	minAnswers: number;
	/** Points of difference that are flagged. */
	threshold: number;
}

export const defaultEquity: EquityOptions = { minAnswers: MIN_REPORT_ANSWERS, threshold: 15 };

function splitOf<G extends string>(
	order: readonly G[],
	groupOf: (episode: MasteryEpisode) => G | null,
	episodes: readonly MasteryEpisode[],
	options: EquityOptions
): EquitySplit<G> {
	const tallies = new Map<G, Tally & { episodes: number }>();
	for (const episode of episodes) {
		const group = groupOf(episode);
		if (group === null) continue;
		const tally = tallies.get(group) ?? { answers: 0, hits: 0, episodes: 0 };
		tally.episodes += 1;
		tally.answers += episode.later.answers;
		tally.hits += episode.later.hits;
		tallies.set(group, tally);
	}
	const groups = order.flatMap((group): EquityGroup<G>[] => {
		const tally = tallies.get(group);
		return tally
			? [
					{
						group,
						episodes: tally.episodes,
						answers: tally.answers,
						accuracy: shareOf(tally, options.minAnswers)
					}
				]
			: [];
	});
	const rates = groups.map((group) => group.accuracy);
	if (groups.length < 2 || rates.some((rate) => rate === null)) {
		return { groups, gap: null, verdict: 'insufficient' };
	}
	const values = rates as number[];
	const gap = pointsBetween(Math.max(...values), Math.min(...values));
	return { groups, gap, verdict: gap >= options.threshold ? 'gap' : 'even' };
}

/**
 * The cut points of the thirds of the paces: an episode is fast up to the first, middle up to the
 * second, slow above it. Equal paces always land in the same third, so a third may stay empty.
 */
export function paceThirds(paces: readonly number[]): [number, number] | null {
	if (paces.length < 3) return null;
	const sorted = [...paces].sort((a, b) => a - b);
	const at = (share: number) => sorted[Math.ceil(sorted.length * share) - 1]!;
	return [at(1 / 3), at(2 / 3)];
}

/**
 * Mastery equity: does "mastered" mean the same for every group of learners? Compares the delayed
 * accuracy on new variants after mastery between the thirds of the pace (counted checks needed
 * to reach mastery) and between the results of the diagnosis for the skill. A split is judged
 * only when every group in it has `minAnswers`, and flagged when the best and the worst group
 * differ by `threshold` points or more.
 */
export function masteryEquity(
	episodes: readonly MasteryEpisode[],
	options: EquityOptions = defaultEquity
): MasteryEquity {
	const thirds = paceThirds(episodes.map((episode) => episode.pace));
	const paceOf = (episode: MasteryEpisode): PaceGroup | null =>
		thirds === null
			? null
			: episode.pace <= thirds[0]
				? 'fast'
				: episode.pace <= thirds[1]
					? 'middle'
					: 'slow';
	return {
		episodes: episodes.length,
		pace: splitOf(['fast', 'middle', 'slow'], paceOf, episodes, options),
		diagnosis: splitOf(
			['probed_known', 'probed_unknown', 'not_probed'],
			(episode) => episode.diagnosis,
			episodes,
			options
		)
	};
}
