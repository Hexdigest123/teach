import { Failure, UsageError } from './errors';
import type { Context } from './context';

export interface ConfirmOptions {
	/** `--yes`. */
	yes: boolean;
	/**
	 * For a change that reaches everyone: `--yes` is needed as well, and so is a terminal, where
	 * this exact text has to be typed.
	 */
	typed?: string;
}

/**
 * Says what is about to happen and gets the operator's consent. Every command that changes
 * something goes through here before it changes anything. With `--yes` it goes on; on a
 * terminal it asks; without a terminal and without `--yes` it refuses, because nobody can
 * answer. A refusal and a "no" are failures, so a script stops.
 */
export async function confirmChange(
	ctx: Context,
	plan: readonly string[],
	options: ConfirmOptions
): Promise<void> {
	ctx.err('This will:');
	for (const line of plan) ctx.err(`  - ${line}`);

	if (options.typed !== undefined) {
		if (!options.yes) throw new UsageError('This reaches every account and needs --yes.');
		if (!ctx.interactive) {
			throw new Failure(
				'This reaches every account and needs a terminal to type the confirmation on.'
			);
		}
		const typed = await ctx.ask(`Type "${options.typed}" to continue: `);
		if (typed.trim() !== options.typed) throw new Failure('Not confirmed. Nothing was changed.');
		return;
	}

	if (options.yes) return;
	if (!ctx.interactive) {
		throw new Failure(
			'There is no terminal to confirm on. Nothing was changed; run it again with --yes.'
		);
	}
	const answer = await ctx.ask('Continue? [y/N] ');
	if (!/^y(es)?$/i.test(answer.trim())) throw new Failure('Not confirmed. Nothing was changed.');
}
