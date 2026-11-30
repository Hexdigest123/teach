import { and, asc, eq } from 'drizzle-orm';
import type { Executor } from '../client';
import { passkey } from '../schema';

// Passkeys are registered, listed and used through Better Auth, which owns the
// table. These queries are for what the app does with them itself: showing a
// person their own, and checking an assertion against them. Every query takes
// the person, and none can reach the passkey of another.

/** A passkey as the settings page shows it. Never the public key or the counter. */
export interface PasskeySummary {
	id: string;
	name: string | null;
	deviceType: string;
	backedUp: boolean;
	createdAt: Date;
}

/** What it takes to verify an assertion against one passkey. */
export interface PasskeyCredential {
	id: string;
	credentialId: string;
	/** Base64, as Better Auth stores it. */
	publicKey: string;
	counter: number;
	/** Comma separated, as Better Auth stores it. */
	transports: string | null;
}

/** The passkeys of one person, oldest first. */
export async function listPasskeys(db: Executor, userId: string): Promise<PasskeySummary[]> {
	return db
		.select({
			id: passkey.id,
			name: passkey.name,
			deviceType: passkey.deviceType,
			backedUp: passkey.backedUp,
			createdAt: passkey.createdAt
		})
		.from(passkey)
		.where(eq(passkey.userId, userId))
		.orderBy(asc(passkey.createdAt), asc(passkey.id));
}

/** The credentials of one person, for the list of those that may answer a challenge. */
export async function listPasskeyCredentials(
	db: Executor,
	userId: string
): Promise<PasskeyCredential[]> {
	return db
		.select({
			id: passkey.id,
			credentialId: passkey.credentialID,
			publicKey: passkey.publicKey,
			counter: passkey.counter,
			transports: passkey.transports
		})
		.from(passkey)
		.where(eq(passkey.userId, userId))
		.orderBy(asc(passkey.createdAt), asc(passkey.id));
}

/**
 * The passkey of this person with this credential id. A credential id that
 * another person owns is not found, and looks the same as one that nobody owns.
 */
export async function findPasskeyCredential(
	db: Executor,
	userId: string,
	credentialId: string
): Promise<PasskeyCredential | undefined> {
	const [row] = await db
		.select({
			id: passkey.id,
			credentialId: passkey.credentialID,
			publicKey: passkey.publicKey,
			counter: passkey.counter,
			transports: passkey.transports
		})
		.from(passkey)
		.where(and(eq(passkey.userId, userId), eq(passkey.credentialID, credentialId)))
		.limit(1);
	return row;
}

/** Stores the counter that an authenticator reported, as the sign-in does. */
export async function setPasskeyCounter(
	db: Executor,
	userId: string,
	id: string,
	counter: number
): Promise<void> {
	await db
		.update(passkey)
		.set({ counter })
		.where(and(eq(passkey.id, id), eq(passkey.userId, userId)));
}
