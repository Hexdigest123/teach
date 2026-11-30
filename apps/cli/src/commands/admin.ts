import { locales, type Locale, type UserRole } from '@teach/core';
import {
	countUsers,
	createInvitation,
	findPendingInvitation,
	findUserByEmail,
	InvitationError,
	recordAudit,
	revokeInvitation,
	setUserRole,
	UserError
} from '@teach/db';
import { flag, text, yesOption, type Command } from '../command';
import { confirmChange } from '../confirm';
import { describeError, Failure, UsageError } from '../errors';
import { formatTime, printable } from '../format';
import {
	accountFor,
	addressArgument,
	declared,
	mailVariables,
	sessionVariables,
	via
} from './shared';

export const adminInvite: Command = {
	path: ['admin', 'invite'],
	summary: 'Invite an address as an admin, or reissue the invitation.',
	usage: '<email> [--locale de|en] [--print-link] [--yes]',
	description: [
		'Creates an admin invitation for an address that has no account, valid for seven days, and',
		'mails the link in the given language (German by default). An invitation that is still',
		'pending for the address is revoked first, so that only the new link works.',
		'',
		'This is the answer to a first admin who never got the mail, and to a lost mailbox once the',
		'address was changed. For an address that has an account, use `teach admin promote`.',
		'',
		'With --print-link nothing is mailed: the link is printed on standard output, once, and cannot',
		'be shown again. It is a secret: whoever has it can create the account. If the mail server',
		'refuses the message, the invitation is withdrawn again.'
	].join('\n'),
	options: {
		locale: {
			type: 'string',
			value: 'de|en',
			description: 'The language of the mail (default de).'
		},
		'print-link': {
			type: 'boolean',
			description: 'Print the link instead of mailing it. The link is a secret.'
		},
		yes: yesOption
	},
	positionals: ['email'],
	env: (values) => ['DATABASE_URL', 'ORIGIN', ...(flag(values, 'print-link') ? [] : mailVariables)],
	async run(ctx, { values, positionals }) {
		const email = addressArgument(positionals[0]);
		const locale = text(values, 'locale') ?? 'de';
		if (!(locales as readonly string[]).includes(locale)) {
			throw new UsageError(`--locale is de or en, not "${printable(locale)}".`);
		}
		const printLink = flag(values, 'print-link');
		const db = ctx.db();
		const now = ctx.now();
		const origin = declared(ctx.env.ORIGIN, 'ORIGIN');

		if ((await findUserByEmail(db, email)) !== undefined) {
			throw new Failure(
				`There is an account for ${email} already. To make that person an admin, run: teach admin promote ${email}`
			);
		}

		const pending = await findPendingInvitation(db, email, now);
		await confirmChange(
			ctx,
			[
				...(pending === undefined
					? []
					: [
							`revoke the invitation that is pending for ${email} (valid until ${formatTime(pending.expiresAt)})`
						]),
				`create an admin invitation for ${email}, valid for seven days`,
				printLink
					? 'print the link on standard output instead of mailing it'
					: `mail the link to ${email} in ${locale === 'de' ? 'German' : 'English'}`,
				'write the audit entry cli.admin.invite'
			],
			{ yes: flag(values, 'yes') }
		);

		let created;
		try {
			created = await createInvitation(db, { email, role: 'admin' }, { id: null }, now);
		} catch (error) {
			if (error instanceof InvitationError && error.code === 'account_exists') {
				throw new Failure(
					`There is an account for ${email} already. To make that person an admin, run: teach admin promote ${email}`
				);
			}
			throw error;
		}
		const link = `${origin}/invite/${created.token}`;
		const detail = {
			...via(ctx),
			role: 'admin',
			locale,
			replaced_pending: pending !== undefined,
			expires_at: created.invitation.expiresAt.toISOString()
		};
		const audit = (delivery: 'mail' | 'link_printed' | 'mail_failed') =>
			recordAudit(db, {
				actorId: null,
				action: 'cli.admin.invite',
				entityType: 'invitation',
				entityId: created.invitation.id,
				detail: { ...detail, delivery }
			});

		if (printLink) {
			await audit('link_printed');
			ctx.err(
				'Warning: the link is a secret. Whoever has it can create the account. It is shown once.'
			);
			ctx.out(link);
			return 0;
		}

		try {
			await ctx.mailer().send({
				to: email,
				kind: 'invitation',
				locale: locale as Locale,
				data: { inviterName: null, link, expiresAt: created.invitation.expiresAt }
			});
		} catch (error) {
			// No link exists that nobody received.
			await revokeInvitation(db, created.invitation.id, { id: null }, now);
			await audit('mail_failed');
			throw new Failure(
				`The mail server did not take the message (${printable(describeError(error))}). The invitation was withdrawn. Run it again, or use --print-link.`
			);
		}
		await audit('mail');
		ctx.out(
			`Invitation mailed to ${email}. The link is valid until ${formatTime(created.invitation.expiresAt)}.`
		);
		return 0;
	}
};

function roleChange(role: UserRole): Command {
	const promote = role === 'admin';
	const verb = promote ? 'promote' : 'demote';
	return {
		path: ['admin', verb],
		summary: promote ? 'Make an account an admin.' : 'Make an admin a member.',
		usage: '<email> [--yes]',
		description: [
			promote
				? 'Gives the account the admin role.'
				: 'Gives the admin the member role. The last admin cannot be demoted; there is no way around that.',
			'A session holds a copy of the role, so every session of the person is ended: they sign in',
			'again and get the new role. The change and the audit entry are written together.'
		].join('\n'),
		options: { yes: yesOption },
		positionals: ['email'],
		env: sessionVariables,
		async run(ctx, { values, positionals }) {
			const email = addressArgument(positionals[0]);
			const db = ctx.db();
			const person = await accountFor(ctx, email);
			const wording = promote ? 'an admin' : 'a member';
			if (person.role === role) {
				ctx.out(`${email} is already ${wording}. Nothing was changed.`);
				return 0;
			}
			if (!promote && (await countUsers(db)).admins <= 1) {
				throw new Failure(
					`${email} is the last admin, and the site must have one. Make another account an admin first, with teach admin promote or teach admin invite. There is no way to override this.`
				);
			}
			// Asking for the sessions also shows, before anything is changed, that Redis answers.
			const live = await ctx.sessions().liveSessions(person.id);

			await confirmChange(
				ctx,
				[
					`change ${email} from ${person.role} to ${role}`,
					`end every session of that person (${live} live now), so that none keeps the old role`,
					`write the audit entry cli.admin.${verb}`
				],
				{ yes: flag(values, 'yes') }
			);

			try {
				await db.transaction(async (tx) => {
					await setUserRole(tx, person.id, role);
					await recordAudit(tx, {
						actorId: null,
						action: `cli.admin.${verb}`,
						entityType: 'user',
						entityId: person.id,
						detail: { ...via(ctx), from: person.role, to: role, live_sessions: live }
					});
				});
			} catch (error) {
				if (error instanceof UserError && error.code === 'last_admin') {
					throw new Failure(
						`${email} is the last admin, and the site must have one. Nothing was changed.`
					);
				}
				if (error instanceof UserError) throw new Failure(`The change was refused: ${error.code}.`);
				throw error;
			}

			let ended: number;
			try {
				ended = await ctx.sessions().endSessions(person.id);
			} catch (error) {
				throw new Failure(
					`The role was changed, but the sessions could not be ended (${printable(describeError(error))}). End them now: teach user sign-out ${email}`
				);
			}
			ctx.out(
				`${email} is now ${wording}. Ended ${ended} ${ended === 1 ? 'session' : 'sessions'}.`
			);
			return 0;
		}
	};
}

export const adminPromote = roleChange('admin');
export const adminDemote = roleChange('member');
