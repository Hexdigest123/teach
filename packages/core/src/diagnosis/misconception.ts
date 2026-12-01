import type { ItemChoices } from '../item';

/**
 * The misconceptions that the chosen options of a choice answer stand for. An option names one
 * with `misconception_id` (the id of a row of `misconception`) next to its `id` and `text_md`;
 * the key is stored with the item and never sent to the browser. `value` is the stored answer:
 * one option id, or a list of them. Options without a misconception, unknown ids and answers of
 * another shape give nothing. Each misconception is named once, in the order of the options.
 */
export function chosenMisconceptions(choices: ItemChoices | null, value: unknown): string[] {
	const options = choices?.options ?? [];
	const chosen = new Set(
		(Array.isArray(value) ? value : [value])
			.filter((entry) => typeof entry === 'string' || typeof entry === 'number')
			.map(String)
	);
	const found: string[] = [];
	for (const option of options) {
		const id = option.misconception_id;
		if (!chosen.has(String(option.id)) || typeof id !== 'string' || id === '') continue;
		if (!found.includes(id)) found.push(id);
	}
	return found;
}
