import type { RequestEvent } from '@sveltejs/kit';
import { recordAudit, type Actor, type AuditEntry, type Db } from '@teach/db';
import { addressOf, clientIp, clientIpHeader } from './client-ip.ts';

/** An entry as the code of a feature writes it: who did it is added from the request. */
export type EventAudit = Omit<AuditEntry, 'actorId' | 'ipHash'>;

export interface AuditInput extends Omit<AuditEntry, 'ipHash'> {
	/** The address of the client as the server saw it. It is hashed and never stored. */
	address?: string | null;
}

export interface AuditorDeps {
	db: Db;
	/** A keyed hash of an address; see createKeyedHasher. */
	hashIp: (address: string) => string;
}

/**
 * Writes audit entries with the address of the client as a keyed hash, so that
 * entries from one address can be matched without the address being kept.
 */
export function createAuditor({ db, hashIp }: AuditorDeps) {
	function hashAddress(address: string | null | undefined): string | undefined {
		// The same reduction as Better Auth applies to addresses: an IPv6 address
		// counts as its /64 network, so one person on a network is one hash.
		const normalised =
			address === undefined || address === null
				? null
				: clientIp(new Headers({ [clientIpHeader]: address }));
		return normalised === null ? undefined : hashIp(normalised);
	}

	async function record({ address, ...entry }: AuditInput): Promise<void> {
		await recordAudit(db, { ...entry, ipHash: hashAddress(address) });
	}

	return {
		record,
		/** The keyed hash that entries carry for an address, or undefined when there is none. */
		hashAddress,
		/**
		 * Who is behind a request, for the query modules that write the audit entry
		 * of what they do themselves: the signed-in person, and the address of the
		 * client as a keyed hash.
		 */
		actorOf(event: Pick<RequestEvent, 'locals' | 'getClientAddress'>): Actor {
			return { id: event.locals.user?.id ?? null, ipHash: hashAddress(addressOf(event)) };
		},
		/**
		 * An entry for something the person behind a request did: the actor is the
		 * signed-in person, or nobody, and the address is that of the client.
		 */
		async fromEvent(
			event: Pick<RequestEvent, 'locals' | 'getClientAddress'>,
			entry: EventAudit
		): Promise<void> {
			let address: string | undefined;
			try {
				address = event.getClientAddress();
			} catch {
				// Not every request has one, as in tests.
			}
			await record({ ...entry, actorId: event.locals.user?.id ?? null, address });
		}
	};
}

export type Auditor = ReturnType<typeof createAuditor>;
