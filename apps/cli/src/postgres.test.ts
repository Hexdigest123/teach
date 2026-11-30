import { describe, expect, it } from 'vitest';
import {
	connectionEnvironment,
	connectionOf,
	connectionOptions,
	majorVersionOf,
	splitCommand,
	toolFor
} from './postgres';

describe('splitting a command', () => {
	it('splits at white space, and keeps what is quoted together', () => {
		expect(splitCommand('pg_dump')).toEqual(['pg_dump']);
		expect(splitCommand('docker compose exec -T postgres pg_dump')).toEqual([
			'docker',
			'compose',
			'exec',
			'-T',
			'postgres',
			'pg_dump'
		]);
		expect(splitCommand(`ssh host 'pg_dump -Fp' "a b" c\\ d ""`)).toEqual([
			'ssh',
			'host',
			'pg_dump -Fp',
			'a b',
			'c d',
			''
		]);
		expect(splitCommand('  spaced   out  ')).toEqual(['spaced', 'out']);
	});

	it('refuses a quote that is not closed', () => {
		expect(() => splitCommand('a "b')).toThrow(/quote/);
	});
});

describe('choosing the client program', () => {
	it('is the one on the path unless the variable names another', () => {
		expect(toolFor({}, 'pg_dump', 'PG_DUMP')).toMatchObject({ command: 'pg_dump', prefix: [] });
		expect(toolFor({ PG_DUMP: '  ' }, 'pg_dump', 'PG_DUMP')).toMatchObject({ command: 'pg_dump' });
		expect(toolFor({ PG_DUMP: 'docker exec -T db pg_dump' }, 'pg_dump', 'PG_DUMP')).toMatchObject({
			command: 'docker',
			prefix: ['exec', '-T', 'db', 'pg_dump']
		});
		expect(toolFor({ PSQL: '/opt/pg/psql' }, 'psql', 'PSQL')).toMatchObject({
			command: '/opt/pg/psql'
		});
	});
});

describe('the version of a client program', () => {
	it('is read from what --version says', () => {
		expect(majorVersionOf('pg_dump (PostgreSQL) 18.7 (Debian 18.7-1.pgdg13+1)\n')).toBe(18);
		expect(majorVersionOf('psql (PostgreSQL) 14.5\n')).toBe(14);
		expect(majorVersionOf('something else')).toBeUndefined();
	});
});

describe('the connection of a client program', () => {
	const url = 'postgres://some%40one:p%40ss%2Fword@db.internal:6543/teach_prod?sslmode=require';

	it('is taken from the database URL, and the password stays out of the options', () => {
		const connection = connectionOf(url);
		expect(connection).toEqual({
			host: 'db.internal',
			port: '6543',
			user: 'some@one',
			database: 'teach_prod',
			password: 'p@ss/word',
			sslmode: 'require'
		});
		const options = connectionOptions(connection);
		expect(options).toEqual([
			'--host=db.internal',
			'--port=6543',
			'--username=some@one',
			'--dbname=teach_prod',
			'--no-password'
		]);
		expect(options.join(' ')).not.toContain('p@ss');
		expect(connectionEnvironment(connection, { PATH: '/bin' })).toEqual({
			PATH: '/bin',
			PGPASSWORD: 'p@ss/word',
			PGSSLMODE: 'require'
		});
	});

	it('has the defaults of PostgreSQL for what the URL leaves out, and no password variable without one', () => {
		const connection = connectionOf('postgres://teach@[::1]/teach');
		expect(connection).toMatchObject({ host: '::1', port: '5432', user: 'teach', password: '' });
		expect(connectionEnvironment(connection, { PATH: '/bin' })).toEqual({ PATH: '/bin' });
	});

	it('refuses a database name that the program would read as an option or a connection string', () => {
		for (const name of ['-c', 'x%20host=evil', 'a b', '']) {
			expect(() => connectionOf(`postgres://u:p@localhost/${name}`), name).toThrow(/database name/);
		}
	});
});
