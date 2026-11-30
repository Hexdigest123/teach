import { m2Answers, m2Items } from '@teach/db/seeds';

/**
 * The plain value that the answer input of each task of the M2 course holds when the person has
 * entered the right answer, or the wrong one: what the browser sends to the answer route.
 * For tests of the route and of the converters; the formulas carry their tree and a short latex.
 */
export function rawAnswer(key: string, right = true): unknown {
	const item = m2Items.find((entry) => entry.key === key);
	if (!item) throw new Error(`no task ${key}`);
	const pair = m2Answers[key]!;
	const value = right ? pair.right : pair.wrong;
	const math = (json: unknown) => ({ latex: 'x', json });
	switch (item.answerType) {
		case 'math':
			return math(value);
		case 'set':
			return math(
				item.checkerSpec.primitive === 'interval'
					? intervalTree(value as Interval[])
					: ['Set', ...(value as unknown[])]
			);
		case 'matrix': {
			const rows = (value as unknown[]).slice(1) as unknown[][];
			return { cells: rows.map((row) => row.slice(1).map((cell) => math(cell))) };
		}
		case 'steps':
			return { steps: (value as unknown[]).map((line) => ({ math: math(line), note: '' })) };
		case 'choice':
			return Array.isArray(value) ? value : [value];
		case 'ordering':
			return value;
		case 'gaps': {
			const gaps = item.choices?.gaps ?? [];
			return Object.fromEntries(gaps.map((gap, index) => [gap.id, (value as string[])[index]]));
		}
		case 'code':
			return value;
	}
}

interface Interval {
	lo: unknown;
	hi: unknown;
	lo_closed: boolean;
	hi_closed: boolean;
}

/** The tree the editor makes of an interval: a List for a closed one, an Interval with Open ends otherwise. */
function intervalTree(value: Interval[]): unknown {
	const one = (entry: Interval) =>
		entry.lo_closed && entry.hi_closed
			? ['List', entry.lo, entry.hi]
			: [
					'Interval',
					entry.lo_closed ? entry.lo : ['Open', entry.lo],
					entry.hi_closed ? entry.hi : ['Open', entry.hi]
				];
	return value.length === 1 ? one(value[0]!) : ['Union', ...value.map(one)];
}
