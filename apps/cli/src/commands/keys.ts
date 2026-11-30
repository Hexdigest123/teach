import { randomBytes } from 'node:crypto';
import { Keyring, KeyringError, keyVersionsInUse, rotateProviderKeys } from '@teach/llm';
import { recordAudit } from '@teach/db';
import { flag, yesOption, type Command } from '../command';
import type { Context } from '../context';
import { confirmChange } from '../confirm';
import { describeError, Failure } from '../errors';
import { printable } from '../format';
import { via } from './shared';

function keyringOf(ctx: Context): Keyring {
	try {
		return Keyring.fromEnv({
			MASTER_KEY: ctx.env.MASTER_KEY,
			MASTER_KEY_RETIRED: ctx.env.MASTER_KEY_RETIRED
		});
	} catch (error) {
		if (error instanceof KeyringError && error.code === 'no_master_key') {
			throw new Failure('MASTER_KEY is not set.');
		}
		throw new Failure('MASTER_KEY or MASTER_KEY_RETIRED is not valid: see docs/13, "Master key".');
	}
}

const rotationSteps =
	'To rotate: `teach keys generate`, put the new key in MASTER_KEY and the old one in MASTER_KEY_RETIRED, restart, then `teach keys rotate`.';

export const keysStatus: Command = {
	path: ['keys', 'status'],
	summary: 'Show which master key versions are configured and which the stored provider keys use.',
	usage: '',
	description: [
		'Shows the version of MASTER_KEY, the retired versions, and the versions that the stored provider',
		'keys are encrypted with. Never shows a key. Exits 1 when a stored key uses a version that is not',
		'configured, because that key cannot be read.'
	].join('\n'),
	options: {},
	positionals: [],
	env: ['DATABASE_URL', 'MASTER_KEY', 'MASTER_KEY_RETIRED'],
	async run(ctx) {
		const keyring = keyringOf(ctx);
		const inUse = await keyVersionsInUse(ctx.db());
		const configured = keyring.versions();
		const retired = configured.filter((version) => version !== keyring.currentVersion);
		ctx.out(`Current version: ${keyring.currentVersion}`);
		ctx.out(`Retired versions configured: ${retired.length === 0 ? 'none' : retired.join(', ')}`);
		ctx.out(
			`Versions that stored provider keys use: ${inUse.length === 0 ? 'none stored' : inUse.join(', ')}`
		);
		const unreadable = inUse.filter((version) => !configured.includes(version));
		if (unreadable.length > 0) {
			ctx.out(
				`Version ${unreadable.join(', ')} is not configured: the provider keys under it cannot be read. Put it back in MASTER_KEY_RETIRED.`
			);
			return 1;
		}
		const old = inUse.filter((version) => version !== keyring.currentVersion);
		if (old.length > 0) {
			ctx.out(
				`Provider keys still use a retired key (${old.join(', ')}). Run \`teach keys rotate\`.`
			);
		} else if (retired.length > 0) {
			ctx.out(
				'Every stored key uses the current version: the retired keys can be removed from MASTER_KEY_RETIRED.'
			);
		} else {
			ctx.out('Nothing to rotate.');
		}
		return 0;
	}
};

export const keysRotate: Command = {
	path: ['keys', 'rotate'],
	summary: 'Re-encrypt every stored provider key with the current master key.',
	usage: '[--yes]',
	description: [
		'Run it after MASTER_KEY got a higher version and the old key moved to MASTER_KEY_RETIRED. All stored',
		'provider keys are re-encrypted in one transaction: a failure leaves them as they were. Afterwards the',
		'retired key can be removed from the environment. Safe to run again.',
		rotationSteps
	].join('\n'),
	options: { yes: yesOption },
	positionals: [],
	env: ['DATABASE_URL', 'MASTER_KEY', 'MASTER_KEY_RETIRED'],
	async run(ctx, { values }) {
		const keyring = keyringOf(ctx);
		const inUse = await keyVersionsInUse(ctx.db());
		const stale = inUse.filter((version) => version !== keyring.currentVersion);
		if (stale.length === 0) {
			ctx.out('Nothing to rotate: every stored key uses the current version.');
			return 0;
		}
		const missing = stale.filter((version) => !keyring.versions().includes(version));
		if (missing.length > 0) {
			throw new Failure(
				`Version ${missing.join(', ')} is not in MASTER_KEY_RETIRED, so its keys cannot be read. Nothing was changed.`
			);
		}
		await confirmChange(
			ctx,
			[
				`re-encrypt the provider keys of version ${stale.join(', ')} with version ${keyring.currentVersion}`
			],
			{ yes: flag(values, 'yes') }
		);
		const result = await rotateProviderKeys(ctx.db(), keyring);
		ctx.out(`Re-encrypted ${result.rotated} provider keys with version ${keyring.currentVersion}.`);
		try {
			await recordAudit(ctx.db(), {
				actorId: null,
				action: 'cli.keys.rotate',
				detail: { ...via(ctx), rotated: result.rotated, version: keyring.currentVersion }
			});
		} catch (error) {
			throw new Failure(
				`The keys are rotated, but the audit entry could not be written (${printable(describeError(error))}).`
			);
		}
		ctx.out('The retired keys can be removed from MASTER_KEY_RETIRED now.');
		return 0;
	}
};

export const keysGenerate: Command = {
	path: ['keys', 'generate'],
	summary: 'Print a new master key, one version above the current one.',
	usage: '',
	description: [
		'Prints version:base64 of 32 random bytes. It is the one place where the command line prints a',
		'key: it is new, and nothing stores it. Put it in the secret file of MASTER_KEY, never in a',
		'shell history or a chat.',
		rotationSteps
	].join('\n'),
	options: {},
	positionals: [],
	env: ['MASTER_KEY', 'MASTER_KEY_RETIRED'],
	// eslint-disable-next-line @typescript-eslint/require-await -- nothing here waits; a command is async
	async run(ctx) {
		const next = ctx.env.MASTER_KEY === undefined ? 1 : keyringOf(ctx).currentVersion + 1;
		ctx.err(`Version ${next}. Keep this out of shell history and logs.`);
		ctx.out(`${next}:${randomBytes(32).toString('base64')}`);
		return 0;
	}
};
