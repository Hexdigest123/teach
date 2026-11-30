import { listUsers } from '@teach/db';
import { userRoles, type UserRole } from '@teach/core';
import { text, type Command } from '../command';
import { UsageError } from '../errors';
import { formatTime, parseCount, table } from '../format';

export const usersList: Command = {
	path: ['users', 'list'],
	summary: 'List accounts, newest first.',
	usage: '[--role admin|member] [--search <text>] [--limit <n>]',
	description: [
		'Lists name, address, role, language, creation time and number of passkeys of each account.',
		'The creation time is in UTC. --search matches part of the name or the address, in any case.'
	].join('\n'),
	options: {
		role: { type: 'string', value: 'role', description: 'Only admins or only members.' },
		search: {
			type: 'string',
			value: 'text',
			description: 'Only names and addresses that contain this text.'
		},
		limit: { type: 'string', value: 'n', description: 'How many to show (default 50).' }
	},
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const role = text(values, 'role');
		if (role !== undefined && !(userRoles as readonly string[]).includes(role)) {
			throw new UsageError(`--role is admin or member, not "${role}".`);
		}
		const limitText = text(values, 'limit');
		const limit = limitText === undefined ? undefined : parseCount(limitText);
		if (limitText !== undefined && limit === undefined) {
			throw new UsageError('--limit is a whole number of at least 1.');
		}

		const { items, total } = await listUsers(ctx.db(), {
			role: role as UserRole | undefined,
			search: text(values, 'search'),
			limit
		});
		if (items.length === 0) {
			ctx.out('No accounts match.');
			return 0;
		}
		for (const line of table(
			['NAME', 'EMAIL', 'ROLE', 'LANGUAGE', 'CREATED (UTC)', 'PASSKEYS'],
			items.map((item) => [
				item.name === '' ? '-' : item.name,
				item.email,
				item.role,
				item.locale,
				formatTime(item.createdAt),
				String(item.passkeys)
			])
		)) {
			ctx.out(line);
		}
		if (total > items.length)
			ctx.err(`Showing ${items.length} of ${total}. Use --limit to see more.`);
		return 0;
	}
};
