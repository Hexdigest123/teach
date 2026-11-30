import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { courseAllowedRoles, type CourseAction, type CourseMemberRole } from '@teach/core';
import { addCourseMember, type Db } from '@teach/db';
import { seedM2Course } from '@teach/db/seeds';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routeAccess } from '../auth/access.ts';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { requireAuthor } from '../author/access.ts';
import { eventFor, thrownBy } from '../settings/testing.ts';
import { studiedCourse } from '../study/access.ts';
import { mayDoInCourse, requireCourseAction } from './access.ts';
import {
	actionOfCourseRoute,
	courseRouteActions,
	courseRoutesWithoutAction
} from './route-actions.ts';

type Outcome = 'ok' | 'redirect' | 401 | 403 | 404;
type Who = 'anonymous' | 'other user' | CourseMemberRole;
const everyone: readonly Who[] = ['anonymous', 'other user', 'learner', 'editor', 'owner'];

/** What the single table says a person gets for an action. */
function expected(who: Who, action: CourseAction): Outcome {
	if (who === 'anonymous') return 'redirect';
	if (who === 'other user') return 404;
	return courseAllowedRoles[action].includes(who) ? 'ok' : 403;
}

async function outcomeOf(run: () => Promise<unknown>): Promise<Outcome> {
	const thrown = await thrownBy(async () => {
		await run();
	});
	if (thrown === undefined) return 'ok';
	if (isRedirect(thrown)) return 'redirect';
	if (isHttpError(thrown)) return thrown.status as Outcome;
	throw thrown instanceof Error ? thrown : new Error('Unexpected throw', { cause: thrown });
}

/** The code each family of routes puts between a request and its data. */
type Guard = (
	db: Db,
	person: TestPerson | null,
	courseId: string,
	action: CourseAction
) => Promise<unknown>;

describe('the course routes against the one table of roles', () => {
	let t: TestAuth;
	let db: Db;
	let courseId: string;
	const people = {} as Record<Exclude<Who, 'anonymous'>, TestPerson>;

	const eventOf = (person: TestPerson | null) =>
		eventFor(t, { person, path: `/courses/${courseId}/progress` });

	// The three ways a route reaches the guard, each ending in the same function.
	const viaGuard: Guard = async (database, person, id, action) =>
		requireCourseAction(database, await eventOf(person), id, action);
	const viaStudy: Guard = async (database, person, id) => {
		await eventOf(person);
		return studiedCourse(database, person === null ? null : { id: person.id }, id);
	};
	const viaAuthor: Guard = async (database, person, id) =>
		requireAuthor(
			{ db: database } as Parameters<typeof requireAuthor>[0],
			await eventOf(person),
			id
		);

	/** Which guard a route's family uses; the outcome has to be the same through all of them. */
	function guardsOf(routeId: string, action: CourseAction): Guard[] {
		const guards: Guard[] = [viaGuard];
		if (action === 'study' && !routeId.includes('/mock/')) guards.push(viaStudy);
		if (routeId.startsWith('/courses/[id]/author')) guards.push(viaAuthor);
		return guards;
	}

	beforeAll(async () => {
		t = await createTestAuth();
		db = t.database.db;
		people.owner = await createPerson(t, { name: 'Olga Owner' });
		people.editor = await createPerson(t, { name: 'Edda Editor' });
		people.learner = await createPerson(t, { name: 'Lena Learner' });
		people['other user'] = await createPerson(t, { name: 'Sam Stranger' });
		courseId = (await seedM2Course(db, people.owner.id)).course.id;
		await addCourseMember(db, courseId, people.editor.id, 'editor');
		await addCourseMember(db, courseId, people.learner.id, 'learner');
	});
	afterAll(async () => {
		await t.cleanup();
	});

	const courseRoutes = Object.keys(routeAccess).filter(
		(id) => id === '/courses' || id.startsWith('/courses/')
	);

	it('has a line for every course route, and every line is a route', () => {
		const unlisted = courseRoutes.filter(
			(id) => actionOfCourseRoute(id) === undefined && !(id in courseRoutesWithoutAction)
		);
		expect(unlisted).toEqual([]);
		const unknown = Object.keys(courseRouteActions).filter((id) => !(id in routeAccess));
		expect(unknown).toEqual([]);
	});

	const rows = courseRoutes.flatMap((routeId) => {
		const action = actionOfCourseRoute(routeId);
		return action === undefined ? [] : [{ routeId, action }];
	});

	for (const { routeId, action } of rows) {
		it(`${routeId} asks ${action}: every role gets what the table says`, async () => {
			for (const guard of guardsOf(routeId, action)) {
				for (const who of everyone) {
					const person = who === 'anonymous' ? null : people[who];
					const got = await outcomeOf(() => guard(db, person, courseId, action));
					// A person who is not signed in is sent to sign in, or gets 401 from the study services.
					const want = expected(who, action);
					const accepted = who === 'anonymous' ? [want, 401] : [want];
					expect(accepted, `${routeId} as ${who}`).toContain(got);
				}
			}
		});
	}

	it('answers a course that does not exist like one of somebody else', async () => {
		for (const id of [crypto.randomUUID(), 'not-an-id']) {
			expect(await outcomeOf(() => viaGuard(db, people.owner, id, 'view'))).toBe(404);
			expect(await outcomeOf(() => viaAuthor(db, people.owner, id, 'edit_content'))).toBe(404);
			expect(await mayDoInCourse(db, people.owner.id, id, 'view')).toBe(false);
		}
	});

	it('lets the event stream ask the same question without throwing', async () => {
		for (const who of ['owner', 'editor', 'learner', 'other user'] as const) {
			for (const action of Object.keys(courseAllowedRoles) as CourseAction[]) {
				expect(await mayDoInCourse(db, people[who].id, courseId, action)).toBe(
					expected(who, action) === 'ok'
				);
			}
		}
	});

	it('keeps every comparison of a role with an action inside the guard', () => {
		const root = join(import.meta.dirname, '..', '..', '..');
		// The guard itself, the narrowing of the author's role, and the invitation that makes a member.
		const allowed = new Set([
			'lib/server/courses/access.ts',
			'lib/server/author/access.ts',
			'lib/server/sharing/members.ts'
		]);
		const found: string[] = [];
		const walk = (dir: string) => {
			for (const name of readdirSync(dir)) {
				const path = join(dir, name);
				if (statSync(path).isDirectory()) {
					if (name !== 'node_modules') walk(path);
				} else if (/\.ts$/.test(name) && !/\.(spec|test)\.ts$/.test(name)) {
					const file = relative(root, path);
					const source = readFileSync(path, 'utf8');
					if (
						!allowed.has(file) &&
						/\b(findMembership|canAuthor|canManageSources)\(/.test(source)
					) {
						found.push(file);
					}
				}
			}
		};
		walk(join(root, 'lib', 'server'));
		walk(join(root, 'routes'));
		expect(found).toEqual([]);
	});
});
