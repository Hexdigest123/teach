/**
 * Who may open a route. `public` is anyone, `user` is anyone who is signed in
 * and `admin` is an admin. A route that is not listed needs a signed-in user.
 */
export type Access = 'public' | 'user' | 'admin';

/**
 * Every route of the app and who may open it, by route id. A new route is a
 * new line here, which is the decision. routes.spec.ts fails for a route file
 * without a line, and the guard in hooks.server.ts enforces the lines.
 *
 * The keys are SvelteKit route ids: the folders under src/routes without
 * group names, with parameters in brackets.
 */
export const routeAccess = {
	// The Today screen of a signed-in person.
	'/': 'user',
	// The event stream of a signed-in person: their own channels, and those of their courses.
	'/events': 'user',
	// Streak, XP, badges and quests of the signed-in person, and nobody else's.
	'/profile': 'user',
	'/health': 'public',
	'/styleguide': 'public',
	// Where a person signs in, and where an invitation link leads. Everyone must
	// be able to open both.
	'/sign-in': 'public',
	'/invite/[token]': 'public',
	// A form that is posted. Someone who is not signed in is sent to the sign-in page.
	'/sign-out': 'user',
	// Where a new account lands to add a passkey. It needs the session the invitation started.
	'/welcome': 'user',
	// The session player. Each load, action and endpoint under it asks for a signed-in person and for
	// a course that is theirs.
	'/courses/[id]/study': 'user',
	'/courses/[id]/study/answer': 'user',
	'/courses/[id]/study/attempt/[attemptId]': 'user',
	// Practice: the hint ladder, the tutor and the passages an explanation cites. Each asks for a
	// signed-in person with a session or a course of their own.
	'/courses/[id]/study/hint': 'user',
	'/courses/[id]/study/tutor': 'user',
	'/courses/[id]/study/passage/[passageId]': 'user',
	// The proof screens: the same rule, with the person's own attempts.
	'/courses/[id]/study/proof': 'user',
	'/courses/[id]/study/proof/[itemId]': 'user',
	'/courses/[id]/study/proof/[itemId]/[attemptId]': 'user',
	'/courses/[id]/study/proof/[itemId]/answer': 'user',
	'/courses/[id]/study/proof/attempt/[attemptId]': 'user',
	// The summary of a finished session: the person whose session it is, and nobody else.
	'/courses/[id]/study/summary': 'user',
	// The placement and the introductions of a skill: the same, a signed-in member of the course.
	'/courses/[id]/diagnose': 'user',
	'/courses/[id]/diagnose/answer': 'user',
	'/courses/[id]/introduce': 'user',
	'/courses/[id]/introduce/answer': 'user',
	'/courses/[id]/introduce/advance': 'user',
	'/courses/[id]/introduce/explain': 'user',
	// The photo of a handwritten answer: its own captures only, each route asks for a member of the course.
	'/courses/[id]/study/photo': 'user',
	'/courses/[id]/study/photo/upload': 'user',
	'/courses/[id]/study/photo/[captureId]': 'user',
	'/courses/[id]/study/photo/[captureId]/page/[page]': 'user',
	'/courses/[id]/study/photo/[captureId]/retry': 'user',
	'/courses/[id]/study/photo/[captureId]/confirm': 'user',
	// The mock exams. Each load, action and endpoint under them asks for a signed-in person and for a
	// course that is theirs; the tasks of an exam reach only the person whose sitting is open.
	'/courses/[id]/mock': 'user',
	'/courses/[id]/mock/calibration': 'user',
	'/courses/[id]/mock/[examId]': 'user',
	'/courses/[id]/mock/[examId]/answer': 'user',
	// The settings of a signed-in person. Each load, action and endpoint under them asks for one as well.
	'/settings': 'user',
	'/settings/profile': 'user',
	'/settings/passkeys': 'user',
	'/settings/sessions': 'user',
	// The export of a person's data and the deletion of their account: each asks for the signed-in person.
	'/settings/data': 'user',
	'/settings/data/export/[id]': 'user',
	'/settings/game': 'user',
	// The language switch of the header, for someone who is signed in.
	'/settings/language': 'user',
	// Confirming it is them, for a sensitive action: a passkey or a code from the last minutes.
	'/step-up/passkey/options': 'user',
	'/step-up/passkey/verify': 'user',
	'/step-up/code': 'user',
	// Courses: each load, action and endpoint under them asks for a member of the course as well.
	'/courses': 'user',
	'/courses/new': 'user',
	'/courses/[id]': 'user',
	'/courses/[id]/sources': 'user',
	// The parse preview of a file, its page images, the processing and the reviews of what was made
	// of the files: for those who build the course; every load, action and endpoint asks for it.
	'/courses/[id]/sources/[docId]': 'user',
	'/courses/[id]/sources/[docId]/pages/[n]/image': 'user',
	'/courses/[id]/processing': 'user',
	'/courses/[id]/review': 'user',
	'/courses/[id]/review/graph': 'user',
	'/courses/[id]/review/mapping': 'user',
	'/courses/[id]/review/weights': 'user',
	'/courses/[id]/files/[docId]': 'user',
	// The progress, skills and settings of a course are the learner's own, and for every member.
	'/courses/[id]/progress': 'user',
	'/courses/[id]/skills': 'user',
	'/courses/[id]/skills/list': 'user',
	'/courses/[id]/skills/map': 'user',
	'/courses/[id]/skills/[skillId]': 'user',
	'/courses/[id]/settings': 'user',
	'/courses/[id]/author': 'user',
	'/courses/[id]/author/skills': 'user',
	'/courses/[id]/author/skills/new': 'user',
	'/courses/[id]/author/skills/[skillId]': 'user',
	'/courses/[id]/author/templates': 'user',
	'/courses/[id]/author/templates/new': 'user',
	'/courses/[id]/author/templates/[templateId]': 'user',
	'/courses/[id]/author/templates/[templateId]/edit': 'user',
	'/courses/[id]/author/items': 'user',
	'/courses/[id]/author/items/new': 'user',
	'/courses/[id]/author/items/[itemId]': 'user',
	// Sharing (M10). Each load and action asks `requireCourseAction` for the action of the role.
	'/courses/[id]/members': 'user',
	'/courses/[id]/board': 'user',
	'/courses/[id]/statistics': 'user',
	'/courses/join/[token]': 'user',
	'/settings/notifications': 'user',
	// The link of a reminder: signed with the secret of the app, it can only stop the mail.
	'/unsubscribe/[token]': 'public',
	// Which provider and model processes what: for every person who is signed in.
	'/transparency': 'user',
	// The review of the Lean statements: for those who build the course, as the sources are.
	'/courses/[id]/review/statements': 'user',
	// The review of templates, flags and coverage: owners and editors, as the authoring screens.
	'/courses/[id]/review/templates': 'user',
	'/courses/[id]/review/templates/[templateId]': 'user',
	'/courses/[id]/review/templates/bulk/[batchId]': 'user',
	'/courses/[id]/review/flags': 'user',
	'/courses/[id]/review/flags/[flagId]': 'user',
	'/courses/[id]/review/coverage': 'user',
	// The report of a problem under a verdict, by any member of the course who answered.
	'/courses/[id]/flag': 'user',
	// The admin area. Each load, action and endpoint under it asks for an admin as well.
	'/admin': 'admin',
	'/admin/invitations': 'admin',
	'/admin/audit': 'admin',
	// Model providers, slots, budgets, usage and jobs. Changes of keys and budgets also need a step-up.
	'/admin/providers': 'admin',
	'/admin/slots': 'admin',
	'/admin/budgets': 'admin',
	'/admin/usage': 'admin',
	'/admin/jobs': 'admin'
} as const satisfies Record<string, Access>;

/**
 * Routes that have a line above before their files exist. The work that adds a
 * route removes it from this list; routes.spec.ts requires that.
 */
export const announcedRoutes: readonly string[] = [];

/**
 * The access a route needs. A route that has no line needs a signed-in user,
 * so forgetting a line closes a route and never opens one. `null` is a request
 * that matched no route and gets a 404 anyway.
 */
export function accessFor(routeId: string): Access {
	return Object.hasOwn(routeAccess, routeId)
		? routeAccess[routeId as keyof typeof routeAccess]
		: 'user';
}
