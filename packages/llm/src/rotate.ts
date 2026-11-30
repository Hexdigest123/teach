import { listProvidersWithKey, updateProvider, type Executor } from '@teach/db';
import type { Keyring } from './crypto';

export interface RotationResult {
	rotated: number;
	alreadyCurrent: number;
}

/**
 * Re-encrypts every provider key that does not use the current master key. Run it after
 * MASTER_KEY got a higher version and the old one moved to MASTER_KEY_RETIRED. All rows
 * change in one transaction, so a failure leaves them as they were. The retired key can be
 * removed from the environment when `keyVersionsInUse` shows only the current version.
 */
export async function rotateProviderKeys(db: Executor, keyring: Keyring): Promise<RotationResult> {
	return db.transaction(async (tx) => {
		const providers = await listProvidersWithKey(tx);
		let rotated = 0;
		for (const row of providers) {
			if (row.keyVersion === keyring.currentVersion) continue;
			const next = keyring.reencrypt(row.apiKeyCiphertext, row.keyVersion);
			await updateProvider(tx, row.id, { apiKey: next });
			rotated += 1;
		}
		return { rotated, alreadyCurrent: providers.length - rotated };
	});
}

/** The master key versions that stored provider keys still use. */
export async function keyVersionsInUse(db: Executor): Promise<number[]> {
	const versions = new Set((await listProvidersWithKey(db)).map((row) => row.keyVersion));
	return [...versions].sort((a, b) => a - b);
}
