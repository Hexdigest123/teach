import {
	createProvider,
	deleteProvider,
	findProvider,
	listProvidersWithKey,
	LlmQueryError,
	providerKinds,
	updateProvider,
	type ProviderSummary
} from '@teach/db';
import { KeyringError, keyVersionsInUse, rotateProviderKeys } from '@teach/llm';
import { z } from 'zod';
import { requireAdmin } from '../auth/guard.ts';
import {
	audit,
	refuse,
	secret,
	stepUpInfo,
	text,
	type LlmAdminDeps,
	type LlmAdminEvent,
	type Problem
} from './llm-shared.ts';

const idSchema = z.uuid();
const kindSchema = z.enum(providerKinds);

/** The last characters of a key that a screen may show. */
const SHOWN_CHARACTERS = 4;

export function lastCharacters(key: string): string {
	return key.length <= SHOWN_CHARACTERS ? '' : key.slice(-SHOWN_CHARACTERS);
}

/** Whether a host is on the machine or in a private network: refused as a base URL unless allowed. */
export function isPrivateHost(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
	if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
	if (
		host.endsWith('.internal') ||
		host.endsWith('.lan') ||
		(!host.includes('.') && !host.includes(':'))
	) {
		return true;
	}
	const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (v4) {
		const [a, b] = [Number(v4[1]), Number(v4[2])];
		return (
			a === 10 ||
			a === 127 ||
			a === 0 ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			(a === 100 && b >= 64 && b <= 127)
		);
	}
	if (host.includes(':')) {
		return (
			host === '::1' ||
			host === '::' ||
			host.startsWith('fe80:') ||
			host.startsWith('fc') ||
			host.startsWith('fd') ||
			host.startsWith('::ffff:')
		);
	}
	return false;
}

/**
 * The base URL of an OpenAI-compatible provider, cleaned, or the reason it is refused. Only
 * http and https, no login in the address, no query. A private address needs `allowPrivate`
 * (a local model server): otherwise a typed address could aim the server at its own network.
 */
export function checkBaseUrl(
	value: string,
	allowPrivate: boolean
): { ok: true; url: string } | { ok: false; problem: 'invalid_form' | 'base_url_private' } {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return { ok: false, problem: 'invalid_form' };
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:')
		return { ok: false, problem: 'invalid_form' };
	if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
		return { ok: false, problem: 'invalid_form' };
	}
	if (isPrivateHost(url.hostname) && !allowPrivate)
		return { ok: false, problem: 'base_url_private' };
	return { ok: true, url: url.href.replace(/\/+$/, '') };
}

export type ProviderRow = ProviderSummary & {
	/** The last four characters of the key; empty when the key cannot be read or is too short. */
	keyEnd: string;
	keyReadable: boolean;
};

/** The providers with the end of their keys. The key itself never leaves this function. */
export async function loadProviders(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	const rows = await listProvidersWithKey(deps.db);
	let keyring: ReturnType<LlmAdminDeps['keyring']> | undefined;
	let masterKey: 'ok' | 'missing' | 'invalid' = 'ok';
	try {
		keyring = deps.keyring();
	} catch (error) {
		masterKey =
			error instanceof KeyringError && error.code === 'no_master_key' ? 'missing' : 'invalid';
	}
	const providers = rows.map(({ apiKeyCiphertext, ...summary }) => {
		let keyEnd = '';
		let keyReadable = false;
		if (keyring) {
			try {
				keyEnd = lastCharacters(keyring.decrypt(apiKeyCiphertext, summary.keyVersion));
				keyReadable = true;
			} catch {
				keyReadable = false;
			}
		}
		return {
			id: summary.id,
			kind: summary.kind,
			label: summary.label,
			baseUrl: summary.baseUrl,
			keyVersion: summary.keyVersion,
			enabled: summary.enabled,
			updatedAt: summary.updatedAt.toISOString(),
			keyEnd,
			keyReadable
		};
	});
	return {
		stepUp: await stepUpInfo(deps, admin),
		providers,
		masterKey,
		currentKeyVersion: keyring?.currentVersion ?? null,
		// Rows that still use a retired key: the rotation has something to do.
		outdatedKeys: keyring
			? providers.filter((p) => p.keyVersion !== keyring.currentVersion).length
			: 0
	};
}

export type ProviderForm = 'create' | 'update' | 'delete' | 'rotate';
export type ProviderDone = { form: ProviderForm; done: true; label?: string; rotated?: number };

function keyringOrProblem(deps: LlmAdminDeps) {
	try {
		return { keyring: deps.keyring() };
	} catch {
		return { problem: 'no_master_key' as Problem };
	}
}

/** Adds a provider with its key. The key is encrypted here and is not kept anywhere else. */
export async function createProviderAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	await deps.stepUp.require(event);
	const data = await event.request.formData();
	const kind = kindSchema.safeParse(text(data, 'kind'));
	const label = text(data, 'label', 80);
	const apiKey = secret(data, 'apiKey');
	const rawUrl = text(data, 'baseUrl', 300);
	const values = { kind: text(data, 'kind'), label, baseUrl: rawUrl };
	if (!kind.success || label === '' || apiKey === '')
		return refuse('create', 'invalid_form', { values });

	let baseUrl: string | null = null;
	if (kind.data === 'openai_compatible' || rawUrl !== '') {
		const checked = checkBaseUrl(rawUrl, data.get('allowPrivate') === 'on');
		if (!checked.ok) return refuse('create', checked.problem, { values });
		baseUrl = checked.url;
	}
	const ready = keyringOrProblem(deps);
	if (!ready.keyring) return refuse('create', ready.problem, { values });

	const encrypted = ready.keyring.encrypt(apiKey);
	try {
		const created = await createProvider(deps.db, {
			kind: kind.data,
			label,
			baseUrl,
			apiKeyCiphertext: encrypted.ciphertext,
			keyVersion: encrypted.keyVersion
		});
		await audit(deps, event, admin, {
			action: 'provider.create',
			entityType: 'provider',
			entityId: created.id,
			detail: {
				kind: created.kind,
				label: created.label,
				baseUrl: created.baseUrl,
				keyVersion: created.keyVersion,
				privateAddressAllowed: baseUrl !== null && data.get('allowPrivate') === 'on'
			}
		});
		return { form: 'create', done: true, label: created.label } satisfies ProviderDone;
	} catch (error) {
		if (error instanceof LlmQueryError && error.code === 'label_taken')
			return refuse('create', 'label_taken', { values });
		throw error;
	}
}

/** Changes the name, the address, the switch or the key of a provider. A key left empty stays as it is. */
export async function updateProviderAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	await deps.stepUp.require(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(text(data, 'id'));
	const label = text(data, 'label', 80);
	const apiKey = secret(data, 'apiKey');
	if (!id.success || label === '') return refuse('update', 'invalid_form');

	const existing = await findProvider(deps.db, id.data);
	if (!existing) return refuse('update', 'not_found');

	let baseUrl: string | null | undefined;
	const rawUrl = text(data, 'baseUrl', 300);
	if (existing.kind === 'openai_compatible' || rawUrl !== '') {
		const checked = checkBaseUrl(rawUrl, data.get('allowPrivate') === 'on');
		if (!checked.ok) return refuse('update', checked.problem, { id: id.data });
		baseUrl = checked.url;
	} else {
		baseUrl = null;
	}
	let apiKeyChange: { ciphertext: string; keyVersion: number } | undefined;
	if (apiKey !== '') {
		const ready = keyringOrProblem(deps);
		if (!ready.keyring) return refuse('update', ready.problem, { id: id.data });
		apiKeyChange = ready.keyring.encrypt(apiKey);
	}
	const enabled = data.get('enabled') === 'on';

	try {
		const updated = await updateProvider(deps.db, id.data, {
			label,
			baseUrl,
			enabled,
			apiKey: apiKeyChange
		});
		await audit(deps, event, admin, {
			action: 'provider.update',
			entityType: 'provider',
			entityId: updated.id,
			detail: {
				label: updated.label,
				baseUrl: updated.baseUrl,
				enabled: updated.enabled,
				keyChanged: apiKeyChange !== undefined,
				keyVersion: updated.keyVersion,
				previousLabel: existing.label,
				previousBaseUrl: existing.baseUrl,
				previousEnabled: existing.enabled
			}
		});
		return { form: 'update', done: true, label: updated.label } satisfies ProviderDone;
	} catch (error) {
		if (error instanceof LlmQueryError) {
			if (error.code === 'label_taken') return refuse('update', 'label_taken', { id: id.data });
			if (error.code === 'provider_not_found') return refuse('update', 'not_found');
		}
		throw error;
	}
}

/** Removes a provider that no slot uses. */
export async function deleteProviderAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	await deps.stepUp.require(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(text(data, 'id'));
	if (!id.success) return refuse('delete', 'invalid_form');
	const existing = await findProvider(deps.db, id.data);
	if (!existing) return refuse('delete', 'not_found');
	try {
		await deleteProvider(deps.db, id.data);
	} catch (error) {
		if (error instanceof LlmQueryError) {
			if (error.code === 'provider_in_use') return refuse('delete', 'provider_in_use');
			if (error.code === 'provider_not_found') return refuse('delete', 'not_found');
		}
		throw error;
	}
	await audit(deps, event, admin, {
		action: 'provider.delete',
		entityType: 'provider',
		entityId: id.data,
		detail: { kind: existing.kind, label: existing.label }
	});
	return { form: 'delete', done: true, label: existing.label } satisfies ProviderDone;
}

/** Re-encrypts every key under the current master key, after a new MASTER_KEY was put in the environment. */
export async function rotateKeysAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	await deps.stepUp.require(event);
	await event.request.formData();
	const ready = keyringOrProblem(deps);
	if (!ready.keyring) return refuse('rotate', ready.problem);
	let result;
	try {
		result = await rotateProviderKeys(deps.db, ready.keyring);
	} catch (error) {
		if (error instanceof KeyringError) return refuse('rotate', 'key_unreadable');
		throw error;
	}
	await audit(deps, event, admin, {
		action: 'provider.rotate_keys',
		entityType: 'provider',
		detail: {
			rotated: result.rotated,
			alreadyCurrent: result.alreadyCurrent,
			currentKeyVersion: ready.keyring.currentVersion,
			versionsInUse: await keyVersionsInUse(deps.db)
		}
	});
	return { form: 'rotate', done: true, rotated: result.rotated } satisfies ProviderDone;
}
