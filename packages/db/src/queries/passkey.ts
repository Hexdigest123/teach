import { and, asc, eq } from 'drizzle-orm';
import type { Db, Executor } from '../client';
import { passkey } from '../schema';
import { recordAudit } from './audit';
import type { Actor } from './invitation';
import { isUuid } from './search';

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

/** Why a change to a passkey was refused. Routes map the code to a response. */
export type PasskeyErrorCode =
	/** No passkey of this person has this id. A passkey of another person is the same. */
	| 'not_found'
	/** It is the last passkey of the person, and removing it needs a step-up. */
	| 'step_up_required';

export class PasskeyError extends Error {
	readonly code: PasskeyErrorCode;

	constructor(code: PasskeyErrorCode) {
		super(`Passkey refused: ${code}`);
		this.name = 'PasskeyError';
		this.code = code;
	}
}

/** Gives a passkey of this person a new name, and writes it down. The name is checked by the caller. */
export async function renamePasskey(
	db: Db,
	userId: string,
	id: string,
	name: string,
	actor: Actor
): Promise<void> {
	if (!isUuid(id)) throw new PasskeyError('not_found');
	await db.transaction(async (tx) => {
		const renamed = await tx
			.update(passkey)
			.set({ name })
			.where(and(eq(passkey.id, id), eq(passkey.userId, userId)))
			.returning({ id: passkey.id });
		if (renamed.length === 0) throw new PasskeyError('not_found');
		await recordAudit(tx, {
			actorId: actor.id,
			action: 'passkey.rename',
			entityType: 'passkey',
			entityId: id,
			ipHash: actor.ipHash
		});
	});
}

/**
 * Removes a passkey of this person and writes it down. The last one is removed
 * only with `stepUp`: the person confirmed it is them with a passkey or a code
 * a short while ago, which the caller has checked. The passkeys of the person
 * are locked while this decides, so that two removals at once cannot take the
 * last two without the check. Returns the name of the passkey and how many
 * the person has left.
 */
export async function removePasskey(
	db: Db,
	userId: string,
	id: string,
	options: { stepUp: boolean },
	actor: Actor
): Promise<{ name: string | null; remaining: number }> {
	if (!isUuid(id)) throw new PasskeyError('not_found');
	return db.transaction(async (tx) => {
		const own = await tx
			.select({ id: passkey.id, name: passkey.name })
			.from(passkey)
			.where(eq(passkey.userId, userId))
			.for('update');
		const target = own.find((row) => row.id === id);
		if (target === undefined) throw new PasskeyError('not_found');
		const last = own.length === 1;
		if (last && !options.stepUp) throw new PasskeyError('step_up_required');
		await tx.delete(passkey).where(and(eq(passkey.id, id), eq(passkey.userId, userId)));
		const remaining = own.length - 1;
		await recordAudit(tx, {
			actorId: actor.id,
			action: 'passkey.remove',
			entityType: 'passkey',
			entityId: id,
			detail: { remaining, last, step_up: options.stepUp },
			ipHash: actor.ipHash
		});
		return { name: target.name, remaining };
	});
}
