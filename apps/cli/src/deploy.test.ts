import { spawnSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The tests of what `deploy/` and `compose.prod.yaml` hold: the scripts run against a fake `docker`, the
// secrets script in a scratch directory, and the compose file is validated by Docker Compose itself and
// then read for the rules of docs/13 (what is published, what is hardened, what is pinned).

const root = new URL('../../..', import.meta.url).pathname;
const deploy = join(root, 'deploy');
const scratch = mkdtempSync(join(tmpdir(), 'teach-deploy-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function sh(script: string, args: string[], env: Record<string, string> = {}, cwd = scratch) {
	const result = spawnSync('sh', [script, ...args], {
		cwd,
		env: { PATH: process.env.PATH ?? '', HOME: scratch, ...env },
		encoding: 'utf8'
	});
	return { status: result.status, out: result.stdout, err: result.stderr };
}

describe('deploy/entrypoint.sh', () => {
	const script = join(deploy, 'entrypoint.sh');
	const file = (name: string, content: string) => {
		const path = join(scratch, name);
		writeFileSync(path, content);
		return path;
	};

	it('turns NAME_FILE into NAME, without the newline, and drops NAME_FILE', () => {
		const secret = file('secret-a', 'value with $dollar and spaces\n\n');
		const result = sh(
			script,
			['sh', '-c', 'printf "[%s][%s]" "$A_SECRET" "${A_SECRET_FILE:-gone}"'],
			{
				A_SECRET_FILE: secret
			}
		);
		expect(result.status).toBe(0);
		expect(result.out).toBe('[value with $dollar and spaces][gone]');
	});

	it('makes an empty file an empty value, and passes its arguments on as they are', () => {
		const empty = file('secret-empty', '');
		const result = sh(script, ['printf', '%s|%s', 'a b', '$c'], { SMTP_PASS_FILE: empty });
		expect(result.out).toBe('a b|$c');
	});

	it('refuses an unreadable file and a name that is set twice, with status 78 and no value in the message', () => {
		const missing = sh(script, ['true'], { X_KEY_FILE: join(scratch, 'does-not-exist') });
		expect(missing.status).toBe(78);
		expect(missing.err).toContain('X_KEY_FILE names a file that cannot be read');

		const secret = file('secret-b', 'the-secret-value');
		const twice = sh(script, ['true'], { X_KEY_FILE: secret, X_KEY: 'other' });
		expect(twice.status).toBe(78);
		expect(twice.err).toContain('both X_KEY and X_KEY_FILE are set');
		expect(twice.err).not.toContain('the-secret-value');
		expect(twice.err).not.toContain('other');
	});

	it('leaves a process without any _FILE variable alone', () => {
		expect(sh(script, ['printf', 'ok']).out).toBe('ok');
	});
});

describe('deploy/configure.sh', () => {
	const script = join(deploy, 'configure.sh');
	const directory = join(scratch, 'configure');
	mkdirSync(directory, { recursive: true });
	const read = (name: string) => readFileSync(join(directory, name), 'utf8');
	const github = {
		POSTGRES_PASSWORD: 'pg-pass-1',
		BETTER_AUTH_SECRET: 'auth-secret-1-0123456789abcdef0123456789',
		BACKUP_PASSPHRASE: 'backup-pass-1',
		SMTP_USER: 'lettermint',
		SMTP_PASS: 'smtp-pass-1',
		MISTRAL_API_KEY: 'mistral-key-1',
		DOMAIN: 'teach.example.org',
		SMTP_HOST: 'smtp.lettermint.co',
		MAIL_FROM: 'teach@example.org',
		WEB_ADDRESS: '127.0.0.1:2010'
	};
	const configure = (env: Record<string, string>) => sh(script, [], env, directory);

	it('writes every secret file and .env.production from the environment, and prints no value', () => {
		const first = configure({ ...github, ANTHROPIC_API_KEY: 'anthropic-key-1' });
		expect(first.status).toBe(0);
		expect(first.out.split('\n').filter(Boolean)).toEqual([
			'postgres_password',
			'database_url',
			'better_auth_secret',
			'backup_passphrase',
			'health_token',
			'smtp_user',
			'smtp_pass',
			'mistral_api_key',
			'anthropic_api_key'
		]);
		expect(read('secrets/database_url')).toBe('postgres://teach:pg-pass-1@postgres:5432/teach');
		expect(read('secrets/mistral_api_key')).toBe('mistral-key-1');
		expect(read('secrets/health_token')).toBe('');
		expect(statSync(join(directory, 'secrets')).mode & 0o777).toBe(0o700);
		expect(statSync(join(directory, 'secrets/smtp_pass')).mode & 0o777).toBe(0o444);
		expect(statSync(join(directory, '.env.production')).mode & 0o777).toBe(0o600);
		const settings = read('.env.production');
		expect(settings).toContain("DOMAIN='teach.example.org'\n");
		expect(settings).toContain("WEB_ADDRESS='127.0.0.1:2010'\n");
		expect(settings).toContain("AI_BACKGROUND_MODE=''\n");
		expect(settings).not.toMatch(/pass-1|secret-1|key-1/);
		expect(first.out + first.err).not.toMatch(/pass-1|secret-1|key-1/);
	});

	it('names only the secret files that changed', () => {
		const same = configure({ ...github, ANTHROPIC_API_KEY: 'anthropic-key-1' });
		expect(same).toMatchObject({ status: 0, out: '' });
		const dropped = configure(github);
		expect(dropped.out.trim()).toBe('anthropic_api_key');
		expect(read('secrets/anthropic_api_key')).toBe('');
	});

	it('refuses a missing, short or unusable value before it writes anything', () => {
		const missing = configure({ ...github, MISTRAL_API_KEY: '' });
		expect(missing.status).toBe(1);
		expect(missing.err).toContain('MISTRAL_API_KEY is empty');
		expect(configure({ ...github, DOMAIN: '' }).err).toContain('DOMAIN is empty');
		expect(configure({ ...github, BETTER_AUTH_SECRET: 'short' }).err).toContain('32 characters');
		expect(configure({ ...github, HEALTH_TOKEN: 'short' }).err).toContain('32 characters');
		expect(configure({ ...github, POSTGRES_PASSWORD: 'a@b/c' }).err).toContain('POSTGRES_PASSWORD');
		expect(configure({ ...github, MAIL_FROM: "a'b@example.org" }).err).toContain('quote');
		expect(read('secrets/mistral_api_key')).toBe('mistral-key-1');
		expect(read('.env.production')).toContain("MAIL_FROM='teach@example.org'");
	});
});

/**
 * A `docker` that records how it was called and answers as the test says. `docker volume ls` lists
 * `volumes`: by default the database volume of an installed instance.
 */
function fakeDocker(
	name: string,
	answer: { status: number; output: string },
	volumes = 'teach-prod_postgres-data'
) {
	const bin = join(scratch, `${name}-bin`);
	mkdirSync(bin, { recursive: true });
	const log = join(bin, 'calls.log');
	writeFileSync(
		join(bin, 'docker'),
		`#!/bin/sh\necho "docker $*" >> '${log}'\nif [ "$1" = "inspect" ]; then exit 0; fi\nif [ "$1" = "volume" ]; then printf '%s' '${volumes}'; exit 0; fi\ncat <<'REPORT'\n${answer.output}\nREPORT\nexit ${answer.status}\n`
	);
	chmodSync(join(bin, 'docker'), 0o755);
	return { bin, log, calls: () => (existsSync(log) ? readFileSync(log, 'utf8') : '') };
}

describe('deploy/backup.sh', () => {
	const script = join(deploy, 'backup.sh');

	it('makes the backup in the web container and copies the directory off the server', () => {
		const docker = fakeDocker('backup-ok', { status: 0, output: 'Backup teach-1: 40 tables' });
		const copied = join(scratch, 'copied');
		const result = sh(script, [], {
			PATH: `${docker.bin}:${process.env.PATH}`,
			COMPOSE: 'docker compose -f x.yaml',
			BACKUP_PATH: '/var/backups/example',
			OFFSITE_COMMAND: `printf '%s' "$1" > '${copied}'`
		});
		expect(result.status).toBe(0);
		expect(docker.calls()).toBe('docker compose -f x.yaml exec -T web teach backup create\n');
		expect(readFileSync(copied, 'utf8')).toBe('/var/backups/example');
	});

	it('exits 1 when the backup fails, and 2 when it could not be copied', () => {
		const failing = fakeDocker('backup-bad', { status: 1, output: 'pg_dump failed' });
		const failed = sh(script, [], {
			PATH: `${failing.bin}:${process.env.PATH}`,
			OFFSITE_COMMAND: 'true'
		});
		expect(failed.status).toBe(1);
		expect(failed.err).toContain('the backup failed');

		const working = fakeDocker('backup-copy', { status: 0, output: 'ok' });
		const notCopied = sh(script, [], {
			PATH: `${working.bin}:${process.env.PATH}`,
			OFFSITE_COMMAND: 'false'
		});
		expect(notCopied.status).toBe(2);
		expect(notCopied.err).toContain('could not be copied off the server');

		const local = sh(script, [], { PATH: `${working.bin}:${process.env.PATH}` });
		expect(local.status).toBe(0);
		expect(local.err).toContain('on this server only');
	});
});

describe('deploy/monitor.sh', () => {
	const script = join(deploy, 'monitor.sh');

	it('is silent and exits 0 when nothing is past a threshold', () => {
		const docker = fakeDocker('monitor-ok', { status: 0, output: 'ok    Database: answers' });
		const result = sh(script, [], {
			PATH: `${docker.bin}:${process.env.PATH}`,
			COMPOSE: 'docker compose'
		});
		expect(result).toMatchObject({ status: 0, out: '', err: '' });
		expect(docker.calls()).toBe('docker compose exec -T web teach monitor\n');
	});

	it('hands the report to ALERT_COMMAND when something is past a threshold, and asks the site when told to', () => {
		const docker = fakeDocker('monitor-alert', {
			status: 1,
			output: 'ALERT Disk /data/storage: 91 percent used'
		});
		const received = join(scratch, 'alert.txt');
		const result = sh(script, [], {
			PATH: `${docker.bin}:${process.env.PATH}`,
			COMPOSE: 'docker compose',
			SITE_URL: 'https://teach.example.org',
			ALERT_COMMAND: `cat > '${received}'`
		});
		expect(result.status).toBe(1);
		expect(docker.calls()).toBe(
			'docker compose exec -T web teach monitor --url https://teach.example.org\n'
		);
		const report = readFileSync(received, 'utf8');
		expect(report).toContain('teach monitor exited with status 1');
		expect(report).toContain('ALERT Disk /data/storage: 91 percent used');
	});

	it('writes the report to standard error without an ALERT_COMMAND, for cron to mail', () => {
		const docker = fakeDocker('monitor-stderr', {
			status: 1,
			output: 'ALERT Redis: does not answer'
		});
		const result = sh(script, [], { PATH: `${docker.bin}:${process.env.PATH}` });
		expect(result.status).toBe(1);
		expect(result.err).toContain('ALERT Redis: does not answer');
	});
});

describe('deploy/update.sh', () => {
	it('backs up before it builds, migrates before it starts, and does not go on after a failed backup', () => {
		const script = join(deploy, 'update.sh');
		const ok = fakeDocker('update-ok', { status: 0, output: 'fine' });
		const repo = join(scratch, 'repo');
		mkdirSync(repo, { recursive: true });
		spawnSync('git', ['init', '-q'], { cwd: repo });
		spawnSync(
			'git',
			[
				'-c',
				'user.name=t',
				'-c',
				'user.email=t@t.test',
				'commit',
				'-q',
				'--allow-empty',
				'-m',
				'x'
			],
			{ cwd: repo }
		);
		const result = sh(
			script,
			[],
			{ PATH: `${ok.bin}:${process.env.PATH}`, COMPOSE: 'docker compose' },
			repo
		);
		expect(result.status).toBe(0);
		const steps = (calls: string) =>
			calls
				.split('\n')
				.filter(
					(line) =>
						line !== '' &&
						!line.startsWith('docker inspect') &&
						!line.startsWith('docker volume') &&
						!line.includes(' ps ')
				);
		expect(steps(ok.calls())).toEqual([
			'docker compose exec -T web teach backup create',
			'docker compose build',
			'docker compose up -d --wait postgres redis',
			'docker compose run --rm --no-deps web teach db migrate --yes',
			'docker compose up -d --wait'
		]);

		const fresh = fakeDocker('update-fresh', { status: 0, output: 'fine' }, '');
		const installed = sh(
			script,
			[],
			{ PATH: `${fresh.bin}:${process.env.PATH}`, COMPOSE: 'docker compose' },
			repo
		);
		expect(installed.status).toBe(0);
		expect(installed.out).toContain('first install');
		expect(steps(fresh.calls())).toEqual([
			'docker compose build',
			'docker compose up -d --wait postgres redis',
			'docker compose run --rm --no-deps web teach db migrate --yes',
			'docker compose up -d --wait'
		]);

		const bad = fakeDocker('update-bad', { status: 1, output: 'nope' });
		const stopped = sh(
			script,
			[],
			{ PATH: `${bad.bin}:${process.env.PATH}`, COMPOSE: 'docker compose' },
			repo
		);
		expect(stopped.status).toBe(1);
		expect(stopped.err).toContain('nothing was changed');
		expect(bad.calls()).not.toContain('build');
	});
});

describe('compose.prod.yaml', () => {
	const dockerAvailable = spawnSync('docker', ['compose', 'version']).status === 0;
	const environment = join(deploy, 'production.env.example');
	const config = () => {
		const result = spawnSync(
			'docker',
			[
				'compose',
				'--env-file',
				environment,
				'-f',
				join(root, 'compose.prod.yaml'),
				'config',
				'--format',
				'json'
			],
			{ cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: scratch } }
		);
		return { status: result.status, out: result.stdout, err: result.stderr };
	};
	interface Service {
		image?: string;
		ports?: { host_ip?: string; published?: string; target: number }[];
		healthcheck?: { test: string[] };
		networks?: Record<string, unknown>;
		runtime?: string;
		read_only?: boolean;
		cap_drop?: string[];
		environment?: Record<string, string>;
		secrets?: { source: string }[];
		stop_grace_period?: string;
	}
	interface Config {
		services: Record<string, Service>;
		networks: Record<string, { internal?: boolean }>;
	}

	it.skipIf(!dockerAvailable)('validates with `docker compose config`', () => {
		const result = config();
		expect(result.err).toBe('');
		expect(result.status).toBe(0);
	});

	it.skipIf(!dockerAvailable)('refuses to start without the domain or the mail settings', () => {
		const result = spawnSync(
			'docker',
			['compose', '-f', join(root, 'compose.prod.yaml'), 'config', '-q'],
			{
				cwd: root,
				encoding: 'utf8',
				env: { PATH: process.env.PATH ?? '', HOME: scratch }
			}
		);
		expect(result.status).not.toBe(0);
		expect(result.stderr).toContain('DOMAIN');
	});

	it.skipIf(!dockerAvailable)(
		'has the services of docs/13, and publishes web on the loopback address only',
		() => {
			const { services } = JSON.parse(config().out) as Config;
			expect(Object.keys(services).sort()).toEqual(
				['postgres', 'redis', 'runner', 'verifier', 'web', 'worker'].sort()
			);
			const published = Object.entries(services).flatMap(([name, service]) =>
				(service.ports ?? []).map((port) => `${name}:${port.host_ip}:${port.published}`)
			);
			expect(published).toEqual(['web:127.0.0.1:2010']);
		}
	);

	it.skipIf(!dockerAvailable)('gives every service a healthcheck and a pinned image', () => {
		const { services } = JSON.parse(config().out) as Config;
		for (const [name, service] of Object.entries(services)) {
			expect(service.healthcheck?.test, `${name} has no healthcheck`).toBeDefined();
			if (service.image !== undefined) {
				expect(service.image, name).toMatch(/:[\w.-]+$/);
				expect(service.image, name).not.toMatch(/:latest$/);
			}
		}
	});

	it.skipIf(!dockerAvailable)('runs the runner under gVisor and refuses to without it', () => {
		const { services } = JSON.parse(config().out) as Config;
		const runner = services.runner as Service;
		expect(runner.runtime).toBe('runsc');
		expect(runner.environment?.REQUIRE_SANDBOX).toBe('true');
		expect(runner.read_only).toBe(true);
		expect(runner.cap_drop).toEqual(['ALL']);
	});

	it.skipIf(!dockerAvailable)(
		'keeps the networks of docs/13: the sandbox has no route out, the stores are on data only',
		() => {
			const { services, networks } = JSON.parse(config().out) as Config;
			const on = (name: string) => Object.keys(services[name]?.networks ?? {}).sort();
			expect(networks.sandbox?.internal).toBe(true);
			expect(on('web')).toEqual(['data', 'sandbox']);
			expect(on('worker')).toEqual(['data', 'sandbox']);
			expect(on('postgres')).toEqual(['data']);
			expect(on('redis')).toEqual(['data']);
			expect(on('verifier')).toEqual(['sandbox']);
			expect(on('runner')).toEqual(['sandbox']);
		}
	);

	it.skipIf(!dockerAvailable)(
		'holds no secret in the environment and hardens the application containers',
		() => {
			const { services } = JSON.parse(config().out) as Config;
			const secretNames = /(SECRET|PASS|PASSWORD|API_KEY|TOKEN|DATABASE_URL|SMTP_USER|PASSPHRASE)$/;
			for (const [name, service] of Object.entries(services)) {
				for (const [variable, value] of Object.entries(service.environment ?? {})) {
					if (secretNames.test(variable)) {
						expect(variable, `${name} gets ${variable} as a value`).toMatch(/_FILE$/);
						expect(value).toMatch(/^\/run\/secrets\//);
					}
				}
			}
			const secretsOf = (name: string) =>
				(services[name]?.secrets ?? []).map((secret) => secret.source);
			expect(secretsOf('web')).toEqual(
				expect.arrayContaining([
					'database_url',
					'mistral_api_key',
					'backup_passphrase',
					'health_token'
				])
			);
			expect(secretsOf('worker')).not.toContain('backup_passphrase');
			expect(secretsOf('verifier')).toEqual([]);
			expect(secretsOf('runner')).toEqual([]);
			for (const name of ['web', 'worker', 'verifier', 'runner']) {
				expect(services[name]?.read_only, name).toBe(true);
				expect(services[name]?.cap_drop, name).toEqual(['ALL']);
			}
			expect(services.web?.environment?.ORIGIN).toBe('https://teach.example.org');
			expect(services.web?.environment?.NODE_ENV).toBe('production');
		}
	);
});
