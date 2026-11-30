import { createHmac, timingSafeEqual } from 'node:crypto';

/** The key of the unsubscribe links, derived from the secret of the app so that the secret itself signs nothing else. */
export function unsubscribeKey(appSecret: string): string {
	return createHmac('sha256', appSecret).update('teach:unsubscribe:key:v1').digest('hex');
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function signature(secret: string, userId: string): Buffer {
	return createHmac('sha256', secret)
		.update(`teach:unsubscribe:daily-reminder:v1:${userId}`)
		.digest();
}

/**
 * The token of an unsubscribe link: the person's id and a signature over it, made with the secret
 * of the app. It carries no address and stays valid until the secret changes, so that an old mail
 * can always stop the next. It can only switch the daily reminder off, never on.
 */
export function signUnsubscribeToken(secret: string, userId: string): string {
	return `${userId}.${signature(secret, userId).toString('hex')}`;
}

/** The person a token belongs to, or null for a token that was not made with this secret. */
export function verifyUnsubscribeToken(secret: string, token: string): string | null {
	const dot = token.indexOf('.');
	if (dot < 0) return null;
	const userId = token.slice(0, dot).toLowerCase();
	const given = token.slice(dot + 1);
	if (!uuidPattern.test(userId) || !/^[0-9a-f]{64}$/.test(given)) return null;
	const expected = signature(secret, userId);
	return timingSafeEqual(expected, Buffer.from(given, 'hex')) ? userId : null;
}
