import type { EnvKey } from '@teach/config';
import type { Context } from './context';

export type OptionValues = Record<string, string | boolean | (string | boolean)[] | undefined>;

export interface OptionSpec {
	type: 'string' | 'boolean';
	short?: string;
	/** For the help text: the placeholder of a value, such as `n` in `--limit <n>`. */
	value?: string;
	description: string;
}

export interface Parsed {
	values: OptionValues;
	positionals: string[];
}

export interface Command {
	/** The words that select the command: ['admin', 'invite']. */
	path: readonly string[];
	/** One line for the list of commands. */
	summary: string;
	/** What follows `teach <path>` in the usage line, such as `<email> [--locale de|en]`. */
	usage: string;
	/** A paragraph or two for `--help`. */
	description: string;
	options: Record<string, OptionSpec>;
	/** The names of the positional arguments, in order, for the usage message. */
	positionals: readonly string[];
	/** How many positional arguments are not optional. */
	requiredPositionals?: number;
	/** The environment variables the command reads; the others are never looked at. */
	env: readonly EnvKey[];
	run(ctx: Context, args: Parsed): Promise<number>;
}

export const flag = (values: OptionValues, name: string): boolean => values[name] === true;

export function text(values: OptionValues, name: string): string | undefined {
	const value = values[name];
	return typeof value === 'string' ? value : undefined;
}
