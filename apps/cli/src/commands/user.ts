import { listUserIds, recordAudit } from '@teach/db';
import { flag, yesOption, type Command } from '../command';
import { confirmChange } from '../confirm';
import { describeError, Failure, UsageError } from '../errors';
import { printable } from '../format';
import { accountFor, addressArgument, sessionVariables, via } from './shared';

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
