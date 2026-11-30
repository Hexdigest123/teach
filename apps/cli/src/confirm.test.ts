import { describe, expect, it } from 'vitest';
import { confirmChange } from './confirm';
import type { Context } from './context';
import { Failure, UsageError } from './errors';

function terminal(interactive: boolean, answers: string[] = []) {
	const said: string[] = [];
	const asked: string[] = [];
	const ctx = {
		interactive,
		err: (line: string) => said.push(line),
		ask: (question: string) => {
			asked.push(question);
			return Promise.resolve(answers.shift() ?? '');
		}
	} as unknown as Context;
	return { ctx, said, asked };
}

describe('confirming a change', () => {
	it('says what it will do, before anything else', async () => {
		const { ctx, said } = terminal(false);
		await confirmChange(ctx, ['end every session', 'write the audit log'], { yes: true });
		expect(said).toEqual(['This will:', '  - end every session', '  - write the audit log']);
	});

	it('goes on with --yes, with or without a terminal, and asks nothing', async () => {
		for (const interactive of [true, false]) {
			const { ctx, asked } = terminal(interactive);
			await confirmChange(ctx, ['x'], { yes: true });
			expect(asked).toEqual([]);
		}
	});

	it('asks on a terminal, and goes on for y and yes in any case', async () => {
		for (const answer of ['y', 'Y', 'yes', ' YES ']) {
			const { ctx, asked } = terminal(true, [answer]);
			await confirmChange(ctx, ['x'], { yes: false });
			expect(asked).toEqual(['Continue? [y/N] ']);
		}
	});

	it('refuses on a terminal for anything but yes', async () => {
		for (const answer of ['', 'n', 'no', 'yep', 'sure']) {
			const { ctx } = terminal(true, [answer]);
			await expect(confirmChange(ctx, ['x'], { yes: false })).rejects.toThrow(Failure);
		}
	});

	it('refuses without a terminal and without --yes, and does not ask', async () => {
		const { ctx, asked } = terminal(false);
		await expect(confirmChange(ctx, ['x'], { yes: false })).rejects.toThrow(/no terminal.*--yes/);
		expect(asked).toEqual([]);
	});

	describe('for a change that reaches everyone', () => {
		const typed = 'sign out everyone';

		it('needs --yes, and then the words typed on a terminal', async () => {
			const withoutYes = terminal(true, [typed]);
			await expect(confirmChange(withoutYes.ctx, ['x'], { yes: false, typed })).rejects.toThrow(
				UsageError
			);
			expect(withoutYes.asked).toEqual([]);

			const right = terminal(true, [typed]);
			await confirmChange(right.ctx, ['x'], { yes: true, typed });
			expect(right.asked).toEqual([`Type "${typed}" to continue: `]);
		});

		it('is not confirmed by y, by the words in other letters, or by nothing', async () => {
			for (const answer of ['y', 'yes', 'SIGN OUT EVERYONE', '']) {
				const { ctx } = terminal(true, [answer]);
				await expect(confirmChange(ctx, ['x'], { yes: true, typed })).rejects.toThrow(Failure);
			}
		});

		it('refuses without a terminal, even with --yes', async () => {
			const { ctx, asked } = terminal(false);
			await expect(confirmChange(ctx, ['x'], { yes: true, typed })).rejects.toThrow(
				/needs a terminal/
			);
			expect(asked).toEqual([]);
		});
	});
});
