import { detailLines } from '@teach/core';
import { listAuditEntries } from '@teach/db';
import { text, type Command } from '../command';
import { UsageError } from '../errors';
import { formatTime, parseCount, printable } from '../format';

const units: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `2h`, `30m`, `7d` as that long before `now`, and `2026-11-30` as the start of that day in UTC. */
export function parseSince(value: string, now: Date): Date {
	const relative = /^(\d{1,6})([smhd])$/.exec(value);
	if (relative !== null) {
		return new Date(now.getTime() - Number(relative[1]) * (units[relative[2] ?? 's'] ?? 1_000));
	}
	if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		const day = new Date(`${value}T00:00:00Z`);
		// A 31st of February would roll over into March; that is no date.
		if (!Number.isNaN(day.getTime()) && day.toISOString().startsWith(value)) return day;
	}
	throw new UsageError(
		`--since is a time such as 2h, 30m or 7d, or a day such as 2026-11-30, not "${printable(value)}".`
	);
}

/** A value of an entry's detail as `key=value`, in quotes when it has a space in it. */
function pair(key: string, value: string): string {
	return `${key}=${value === '' || /[\s"]/.test(value) ? JSON.stringify(value) : value}`;
}

export const auditTail: Command = {
	path: ['audit', 'tail'],
	summary: 'Show the newest entries of the audit log.',
	usage: '[--lines <n>] [--action <prefix>] [--since <time>]',
	description: [
		'Shows the newest entries, the newest last, one line each: time (UTC), action, what it was',
		'about, who did it ("system" when no account did, as for everything this command line does),',
		'and the detail as key=value pairs.',
		'',
		'The detail is shown through the same masking as the audit view of the web app: the values',
		'of keys that name a token, a code, a hash, a password or a secret, and values that look like',
		'one, are replaced with [hidden].'
	].join('\n'),
	options: {
		lines: { type: 'string', value: 'n', description: 'How many entries to show (default 50).' },
		action: {
			type: 'string',
			value: 'prefix',
			description: 'Only actions that begin with this text, such as cli. or auth.sign_in.'
		},
		since: {
			type: 'string',
			value: 'time',
			description: 'Only entries since 2h, 30m, 7d ago, or since the start of 2026-11-30 (UTC).'
		}
	},
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const linesText = text(values, 'lines');
		const limit = linesText === undefined ? 50 : parseCount(linesText, 10_000);
		if (limit === undefined) throw new UsageError('--lines is a whole number from 1 to 10000.');
		const sinceText = text(values, 'since');
		const since = sinceText === undefined ? undefined : parseSince(sinceText, ctx.now());

		const { items } = await listAuditEntries(ctx.db(), {
			limit,
			actionPrefix: text(values, 'action'),
			since
		});
		if (items.length === 0) {
			ctx.err('No entries match.');
			return 0;
		}
		// The page is newest first; a log is read downwards.
		for (const entry of [...items].reverse()) {
			const about =
				entry.entityType === null ? '-' : `${entry.entityType}:${entry.entityId ?? '-'}`;
			const who = entry.actor === null ? 'system' : entry.actor.email;
			const detail = detailLines(entry.detail).map(({ key, value }) => pair(key, value));
			ctx.out(
				printable([formatTime(entry.createdAt), entry.action, about, who, ...detail].join('  '))
			);
		}
		return 0;
	}
};
