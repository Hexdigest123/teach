import { existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { accessFor, announcedRoutes, routeAccess } from './access.ts';

const routesDirectory = fileURLToPath(new URL('../../../routes', import.meta.url));

/** The files that make a folder under src/routes a route that answers requests. */
const routeFile = /^\+(page(\.server)?\.(ts|js)|page\.svelte|server\.(ts|js))$/;

/** The id SvelteKit gives the route: the folder, without (groups), and "/" for the top. */
function routeIds(): string[] {
	const ids = new Set<string>();
	for (const entry of readdirSync(routesDirectory, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile() || !routeFile.test(entry.name)) continue;
		const folder = relative(routesDirectory, entry.parentPath);
		const segments = folder
			.split(sep)
			.filter((segment) => segment !== '' && !/^\(.*\)$/.test(segment));
		ids.add(`/${segments.join('/')}`);
	}
	return [...ids].sort();
}

describe('the routes of the app', () => {
	const ids = routeIds();

	it('are found: the inventory is not empty and has the routes known today', () => {
		expect(existsSync(join(routesDirectory, '+layout.svelte'))).toBe(true);
		expect(ids).toEqual(expect.arrayContaining(['/', '/health', '/styleguide']));
	});

	it('are each a decision: a route without a line in access.ts fails here', () => {
		const undecided = ids.filter((id) => !Object.hasOwn(routeAccess, id));
		// Add the route to routeAccess in access.ts: 'public', 'user' or 'admin'.
		expect(undecided).toEqual([]);
	});

	it('have no line for a route that does not exist, unless it is announced', () => {
		const stale = Object.keys(routeAccess).filter(
			(id) => !ids.includes(id) && !announcedRoutes.includes(id)
		);
		expect(stale).toEqual([]);
	});

	it('are no longer announced once they exist', () => {
		expect(announcedRoutes.filter((id) => ids.includes(id))).toEqual([]);
		expect(announcedRoutes.filter((id) => !Object.hasOwn(routeAccess, id))).toEqual([]);
	});

	it('are closed when they have no line: the guard asks for a signed-in person', () => {
		expect(accessFor('/a/route/nobody/decided')).toBe('user');
		expect(accessFor('/constructor')).toBe('user');
		expect(accessFor('toString')).toBe('user');
	});

	it('are public only where the line says so, and these are all that are', () => {
		const open = Object.entries(routeAccess)
			.filter(([, access]) => access === 'public')
			.map(([id]) => id)
			.sort();
		// The list of open routes is short on purpose: it is reviewed here.
		expect(open).toEqual([
			'/health',
			'/invite/[token]',
			'/sign-in',
			'/styleguide',
			'/unsubscribe/[token]'
		]);
	});
});
