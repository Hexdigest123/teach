import type { InvitationStatus } from '@teach/core';
import {
	findPendingInvitation,
	listInvitationPage,
	recordAudit,
	revokeInvitation
} from '@teach/db';
import { flag, text, yesOption, type Command } from '../command';
import { confirmChange } from '../confirm';
import { Failure, UsageError } from '../errors';
import { formatTime, parseCount, table } from '../format';
import { addressArgument, via } from './shared';

const states: readonly InvitationStatus[] = ['pending', 'accepted', 'expired', 'revoked'];

export const invitationsList: Command = {
	path: ['invitations', 'list'],
	summary: 'List invitations, newest first.',
	usage: '[--state pending|accepted|expired|revoked] [--limit <n>]',
	description: [
		'Lists address, role, state, creation and expiry (UTC) of each invitation, and who sent it.',
		'The link of an invitation cannot be shown: only a hash of it is kept.'
	].join('\n'),
	options: {
		state: { type: 'string', value: 'state', description: 'Only invitations in this state.' },
		limit: { type: 'string', value: 'n', description: 'How many to show (default 50).' }
	},
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const state = text(values, 'state');
		if (state !== undefined && !(states as readonly string[]).includes(state)) {
			throw new UsageError(`--state is one of ${states.join(', ')}, not "${state}".`);
		}
		const limitText = text(values, 'limit');
		const limit = limitText === undefined ? 50 : parseCount(limitText);
		if (limit === undefined) throw new UsageError('--limit is a whole number of at least 1.');

		const { items, nextCursor } = await listInvitationPage(
			ctx.db(),
			{ status: state as InvitationStatus | undefined, limit },
			ctx.now()
		);
		if (items.length === 0) {
			ctx.out('No invitations match.');
			return 0;
		}
		for (const line of table(
			['EMAIL', 'ROLE', 'STATE', 'CREATED (UTC)', 'EXPIRES (UTC)', 'INVITED BY'],
			items.map((item) => [
				item.email,
				item.role,
				item.status,
				formatTime(item.createdAt),
				formatTime(item.expiresAt),
				item.inviter === null ? 'the command line or the system' : item.inviter.email
			])
		)) {
			ctx.out(line);
		}
		if (nextCursor !== null)
			ctx.err(`Showing the newest ${items.length}. Use --limit to see more.`);
		return 0;
	}
};

export const invitationsRevoke: Command = {
	path: ['invitations', 'revoke'],
	summary: 'Revoke the pending invitation of an address.',
	usage: '<email> [--yes]',
	description: [
		'Revokes the invitation that is pending for the address, so that its link stops working at',
		'once. An invitation that was accepted, or has expired or been revoked already, is left as it is.'
	].join('\n'),
	options: { yes: yesOption },
	positionals: ['email'],
	env: ['DATABASE_URL'],
	async run(ctx, { values, positionals }) {
		const email = addressArgument(positionals[0]);
		const db = ctx.db();
		const now = ctx.now();
		const pending = await findPendingInvitation(db, email, now);
		if (pending === undefined) throw new Failure(`There is no pending invitation for ${email}.`);

		await confirmChange(
			ctx,
			[
				`revoke the ${pending.role} invitation for ${email} (valid until ${formatTime(pending.expiresAt)}); its link stops working`,
				'write the audit entry cli.invitation.revoke'
			],
			{ yes: flag(values, 'yes') }
		);
		await db.transaction(async (tx) => {
			await revokeInvitation(tx, pending.id, { id: null }, now);
			await recordAudit(tx, {
				actorId: null,
				action: 'cli.invitation.revoke',
				entityType: 'invitation',
				entityId: pending.id,
				detail: { ...via(ctx), role: pending.role }
			});
		});
		ctx.out(`Revoked the invitation for ${email}.`);
		return 0;
	}
};
