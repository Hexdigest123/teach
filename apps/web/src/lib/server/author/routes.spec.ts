import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const routes = resolve(import.meta.dirname, '../../../routes/courses/[id]/author');

function files(directory: string): string[] {
	return readdirSync(directory).flatMap((name) => {
		const path = join(directory, name);
		return statSync(path).isDirectory() ? files(path) : [path];
	});
}

const serverFiles = files(routes).filter((path) => /\+(page|layout)\.server\.ts$/.test(path));

/**
 * The authorisation tests call the handlers of `lib/server/author` with every kind of person.
 * A route file is only safe when it does nothing but call those handlers, or the guard itself:
 * it must not reach the database or read the session on its own.
 */
describe('the routes of the authoring screens', () => {
	it('are all found', () => {
		expect(serverFiles.length).toBeGreaterThanOrEqual(12);
	});

	it.each(serverFiles.map((path) => [relative(routes, path), path]))(
		'%s only calls the guarded handlers',
		(_name, path) => {
			const text = readFileSync(path, 'utf8');
			expect(text).toMatch(/from '#lib\/server\/author\//);
			expect(text).not.toMatch(/getDb|connections\.ts|locals\.|from '@teach\/db'/);
			// Each load and each action asks for the course through a handler or the guard.
			const handlers = [...text.matchAll(/(?:load[A-Za-z]+|[a-z]+Action|requireAuthor)\(/g)];
			expect(handlers.length).toBeGreaterThan(0);
		}
	);

	it('have a page for every server file', () => {
		for (const path of serverFiles) {
			const page = path.replace(/\+(page|layout)\.server\.ts$/, '+$1.svelte');
			expect(() => statSync(page), page).not.toThrow();
		}
	});
});
