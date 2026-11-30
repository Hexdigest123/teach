import {
	changeUserEmail,
	findPendingInvitation,
	findUserByEmail,
	listUserIds,
	recordAudit,
	UserError
} from '@teach/db';
import { flag, yesOption, type Command } from '../command';
import { confirmChange } from '../confirm';
import { describeError, Failure, UsageError } from '../errors';
import { printable } from '../format';
import { accountFor, addressArgument, mailVariables, sessionVariables, via } from './shared';

/** What has to be typed to end the sessions of every account. */
export const everyoneAnswer = 'sign out everyone';

export const userSignOut: Command = {
	path: ['user', 'sign-out'],
	summary: 'End every session of one person, or of everyone.',
	usage: '(<email> | --all) [--yes]',
	description: [
		'Ends every session of the person with this address: the next request of each of their',
		'browsers is a request from somebody who is not signed in. Use it for a lost device, for a',
		'person who must sign in again, and to finish what `promote` or `demote` could not.',
		'',
		`With --all it ends the sessions of every account. That needs --yes and a terminal, where`,
		`"${everyoneAnswer}" has to be typed.`
	].join('\n'),
	options: {
		all: { type: 'boolean', description: 'End the sessions of every account.' },
		yes: yesOption
	},
	positionals: ['email'],
	requiredPositionals: 0,
	env: sessionVariables,
	async run(ctx, { values, positionals }) {
		const everyone = flag(values, 'all');
		if (everyone === (positionals[0] !== undefined)) {
			throw new UsageError(
				everyone
					? '--all and an address cannot be used together.'
					: 'an address or --all is needed.'
			);
		}
		const db = ctx.db();
		const sessions = ctx.sessions();
		const yes = flag(values, 'yes');

		if (everyone) {
			const ids = await listUserIds(db);
			await confirmChange(
				ctx,
				[
					`end every session of every account (${ids.length} accounts), whoever is signed in`,
					'write the audit entry cli.user.sign_out'
				],
				{ yes, typed: everyoneAnswer }
			);
			let ended = 0;
			let people = 0;
			try {
				for (const id of ids) {
					ended += await sessions.endSessions(id);
					people += 1;
				}
			} catch (error) {
				await recordAudit(db, {
					actorId: null,
					action: 'cli.user.sign_out',
					entityType: 'user',
					detail: {
						...via(ctx),
						scope: 'all',
						people_done: people,
						sessions: ended,
						complete: false
					}
				});
				throw new Failure(
					`Stopped after ${people} of ${ids.length} accounts (${printable(describeError(error))}). Run it again to finish.`
				);
			}
			await recordAudit(db, {
				actorId: null,
				action: 'cli.user.sign_out',
				entityType: 'user',
				detail: { ...via(ctx), scope: 'all', people_done: people, sessions: ended, complete: true }
			});
			ctx.out(`Ended ${ended} ${ended === 1 ? 'session' : 'sessions'} of ${people} accounts.`);
			return 0;
		}

		const email = addressArgument(positionals[0]);
		const person = await accountFor(ctx, email);
		const live = await sessions.liveSessions(person.id);
		await confirmChange(
			ctx,
			[
				`end every session of ${email} (${live} live now)`,
				'write the audit entry cli.user.sign_out'
			],
			{ yes }
		);
		const ended = await sessions.endSessions(person.id);
		await recordAudit(db, {
			actorId: null,
			action: 'cli.user.sign_out',
			entityType: 'user',
			entityId: person.id,
			detail: { ...via(ctx), scope: 'one', sessions: ended }
		});
		ctx.out(`Ended ${ended} ${ended === 1 ? 'session' : 'sessions'} of ${email}.`);
		return 0;
	}
};

export const userSetEmail: Command = {
	path: ['user', 'set-email'],
	summary: "Change a person's email address, after confirming who they are.",
	usage: '<current> <new> [--yes]',
	description: [
		'The recovery path of an account whose mailbox is lost: an admin changes the address after the',
		'person has been identified out of band, for example in person or by a call. The new address is',
		'stored as verified, because you vouch for it; the person signs in with it from now on, with a',
		'passkey or a code mailed to it.',
		'',
		'Every session of the person is ended, and a message in their language, with both addresses and',
		'the time, goes to the old address and to the new one, so that a change nobody expected is seen.',
		'The new address must not belong to another account or have an invitation pending (revoke that',
		'first with `teach invitations revoke`).'
	].join('\n'),
	options: { yes: yesOption },
	positionals: ['current', 'new'],
	env: [...sessionVariables, ...mailVariables],
	async run(ctx, { values, positionals }) {
		const current = addressArgument(positionals[0]);
		const next = addressArgument(positionals[1]);
		const db = ctx.db();
		const now = ctx.now();
		const person = await accountFor(ctx, current);
		if (next === person.email) throw new Failure(`${current} has this address already.`);
		if ((await findUserByEmail(db, next)) !== undefined) {
			throw new Failure(`${next} belongs to another account.`);
		}
		if ((await findPendingInvitation(db, next, now)) !== undefined) {
			throw new Failure(
				`An invitation for ${next} is pending, and the address could not be used for an account while it is. Revoke it first: teach invitations revoke ${next}`
			);
		}
		const sessions = ctx.sessions();
		const live = await sessions.liveSessions(person.id);

		await confirmChange(
			ctx,
			[
				`change the address of ${printable(person.name === '' ? 'the account' : person.name)} from ${current} to ${next}, and mark ${next} as verified, because you vouch for it`,
				`end every session of that person (${live} live now)`,
				`mail the change, in ${person.locale === 'de' ? 'German' : 'English'}, to ${current} and to ${next}`,
				'write the audit entry cli.user.set_email'
			],
			{ yes: flag(values, 'yes') }
		);

		try {
			await db.transaction(async (tx) => {
				await changeUserEmail(tx, person.id, next, now);
				await recordAudit(tx, {
					actorId: null,
					action: 'cli.user.set_email',
					entityType: 'user',
					entityId: person.id,
					detail: { ...via(ctx), live_sessions: live, verified: true }
				});
			});
		} catch (error) {
			if (error instanceof UserError) {
				throw new Failure(`The change was refused (${error.code}). Nothing was changed.`);
			}
			throw error;
		}

		let ended: number;
		try {
			ended = await sessions.endSessions(person.id);
		} catch (error) {
			throw new Failure(
				`The address was changed, but the sessions could not be ended (${printable(describeError(error))}). End them now: teach user sign-out ${next}`
			);
		}

		// The change stands whatever happens to the mail, and so does what is said of it.
		const failed: string[] = [];
		for (const [which, to] of [
			['old', current],
			['new', next]
		] as const) {
			try {
				await ctx.mailer().send({
					to,
					kind: 'email-changed',
					locale: person.locale,
					data: { oldAddress: current, newAddress: next, at: now, timeZone: person.timeZone }
				});
			} catch (error) {
				failed.push(which);
				await recordAudit(db, {
					actorId: null,
					action: 'auth.mail.failed',
					entityType: 'user',
					entityId: person.id,
					detail: {
						...via(ctx),
						kind: 'email-changed',
						to: which,
						reason: describeError(error).split(':')[0]
					}
				});
			}
		}
		ctx.out(
			`Changed ${current} to ${next}. Ended ${ended} ${ended === 1 ? 'session' : 'sessions'}.${failed.length === 0 ? ' Announced to both addresses.' : ''}`
		);
		if (failed.length > 0) {
			throw new Failure(
				`The message to the ${failed.join(' and the ')} address could not be sent. Tell the person yourself.`
			);
		}
		return 0;
	}
};
