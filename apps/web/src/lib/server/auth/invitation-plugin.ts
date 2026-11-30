import { isTimeZone, locales, normaliseDisplayName } from '@teach/core';
import { acceptInvitation, InvitationError, type Db, type InvitationErrorCode } from '@teach/db';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';
import { clientIp } from './client-ip.ts';

const refusals: Record<InvitationErrorCode, { status: 'BAD_REQUEST' | 'GONE'; message: string }> = {
	invalid_email: { status: 'BAD_REQUEST', message: 'The address is not valid' },
	account_exists: { status: 'GONE', message: 'This address has an account already' },
	not_found: { status: 'BAD_REQUEST', message: 'This invitation does not exist' },
	accepted: { status: 'GONE', message: 'This invitation was used already' },
	revoked: { status: 'GONE', message: 'This invitation was withdrawn' },
	expired: { status: 'GONE', message: 'This invitation has expired' }
};

export interface InvitationPluginDeps {
	db: Db;
	hashIp: (ip: string) => string;
}

/**
 * The only way to an account. The endpoint has no HTTP route, so it can be
 * called from server code alone (`auth.api.acceptInvitation`), never by a
 * request to /api/auth. It accepts the invitation in one transaction, which
 * creates the user without Better Auth, and then starts a session for them.
 * A refusal is an APIError whose `body.code` is `INVITATION_` and the code of
 * the InvitationError in capitals.
 */
export function invitationPlugin({ db, hashIp }: InvitationPluginDeps) {
	return {
		id: 'invitation',
		endpoints: {
			acceptInvitation: createAuthEndpoint.serverOnly(
				{
					method: 'POST',
					body: z.object({
						token: z.string().min(1).max(256),
						// Checked before the invitation is touched, so a refusal uses nothing up.
						name: z.string().refine((value) => normaliseDisplayName(value) !== undefined),
						// What the person used on the site; the account starts with it.
						locale: z.enum(locales).optional(),
						timeZone: z.string().refine(isTimeZone).optional()
					})
				},
				async (ctx) => {
					const address = ctx.request
						? clientIp(ctx.request.headers)
						: clientIp(ctx.headers ?? new Headers());
					try {
						const { user } = await acceptInvitation(db, ctx.body.token, new Date(), {
							name: ctx.body.name,
							locale: ctx.body.locale,
							timeZone: ctx.body.timeZone,
							ipHash: address === null ? undefined : hashIp(address)
						});
						const session = await ctx.context.internalAdapter.createSession(user.id);
						await setSessionCookie(ctx, { session, user });
						return ctx.json({ user: { id: user.id, email: user.email, role: user.role } });
					} catch (error) {
						if (!(error instanceof InvitationError)) throw error;
						const { status, message } = refusals[error.code];
						throw new APIError(status, {
							code: `INVITATION_${error.code.toUpperCase()}`,
							message
						});
					}
				}
			)
		}
	} satisfies BetterAuthPlugin;
}
