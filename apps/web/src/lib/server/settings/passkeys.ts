import { fail } from '@sveltejs/kit';
import { normaliseDisplayName } from '@teach/core';
import {
	listPasskeys,
	PasskeyError,
	removePasskey,
	renamePasskey,
	type Actor,
	type Db
} from '@teach/db';
import { z } from 'zod';
import { requireUser } from '../auth/guard.ts';
import type { StepUp } from '../auth/step-up.ts';
import type { SettingsEvent } from './profile.ts';

export interface PasskeyDeps {
	db: Db;
	/** The step-up check: the last passkey of a person is removed only after it. */
	stepUp: Pick<StepUp, 'isFresh' | 'require'>;
	/** Who is behind the request, for the audit entries the query module writes. */
	actorOf: (event: SettingsEvent) => Actor;
}

/** The passkeys of the signed-in person, as the page shows them. Never key material. */
export async function loadPasskeys(deps: PasskeyDeps, event: SettingsEvent) {
	const user = requireUser(event);
	const passkeys = await listPasskeys(deps.db, user.id);
	return {
		// The confirmation dialog mails its code to this address.
		email: user.email,
		timeZone: user.timeZone,
		passkeys: passkeys.map((passkey) => ({
			id: passkey.id,
			name: passkey.name,
			deviceType: passkey.deviceType,
			backedUp: passkey.backedUp,
			createdAt: passkey.createdAt.toISOString()
		}))
	};
}

export type PasskeyForm = 'rename' | 'remove';

/** Why an action did nothing. The page says it in words; the code is all that travels. */
export type PasskeyProblem = 'invalid_name' | 'not_found' | 'invalid_form';

/** What a page learns of an action that worked. */
export interface PasskeyDone {
	form: PasskeyForm;
	done: true;
	/** The name of the passkey, or null while it has none. */
	name: string | null;
}

const statuses: Record<PasskeyProblem, number> = {
	invalid_name: 400,
	invalid_form: 400,
	not_found: 404
};

function refuse(form: PasskeyForm, problem: PasskeyProblem, id?: string) {
	return fail(statuses[problem], { form, problem, id: id ?? null });
}

const idSchema = z.uuid();

function field(data: FormData, name: string): string {
	const value = data.get(name);
	// More than any value needs: what the form sends back to the page stays small.
	return typeof value === 'string' ? value.slice(0, 200) : '';
}

/** Gives a passkey of the signed-in person another name. */
export async function renamePasskeyAction(deps: PasskeyDeps, event: SettingsEvent) {
	const user = requireUser(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(field(data, 'id'));
	if (!id.success) return refuse('rename', 'invalid_form');
	// A passkey is named by the rules of a person's name: trimmed, 1 to 60 characters.
	const name = normaliseDisplayName(field(data, 'name'));
	if (name === undefined) return refuse('rename', 'invalid_name', id.data);

	try {
		await renamePasskey(deps.db, user.id, id.data, name, deps.actorOf(event));
	} catch (error) {
		if (error instanceof PasskeyError) return refuse('rename', 'not_found', id.data);
		throw error;
	}
	return { form: 'rename', done: true, name } satisfies PasskeyDone;
}

/**
 * Removes a passkey of the signed-in person. Another person's passkey is not
 * found, as an id that nobody has is not. The last passkey goes only after the
 * step-up check: without it this answers 403 with the code `step_up_required`,
 * and the page asks the person to confirm and sends the form again.
 */
export async function removePasskeyAction(deps: PasskeyDeps, event: SettingsEvent) {
	const user = requireUser(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(field(data, 'id'));
	if (!id.success) return refuse('remove', 'invalid_form');
	const { session } = event.locals;

	// Asked for each time: the proof belongs to the session and lasts ten minutes.
	let stepUp = session !== null && (await deps.stepUp.isFresh(user.id, session.id));
	for (let attempt = 0; ; attempt++) {
		try {
			const removed = await removePasskey(
				deps.db,
				user.id,
				id.data,
				{ stepUp },
				deps.actorOf(event)
			);
			return { form: 'remove', done: true, name: removed.name } satisfies PasskeyDone;
		} catch (error) {
			if (!(error instanceof PasskeyError)) throw error;
			if (error.code === 'not_found') return refuse('remove', 'not_found', id.data);
			// The last passkey, without a confirmation: this throws the 403 that asks for one.
			await deps.stepUp.require(event);
			// Confirmed in the moment between the two checks: once more, with it.
			if (attempt > 0) throw error;
			stepUp = true;
		}
	}
}
