import { readFileSync } from 'node:fs';
import { isHttpError, isRedirect, type RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { load as rootLayoutLoad } from '../../../routes/+layout.server.ts';
import { load as signInLoad } from '../../../routes/sign-in/+page.server.ts';
import { loadWelcome } from '../invite/welcome.ts';
import { eventFor as settingsEvent, registerPasskeyFor } from '../settings/testing.ts';
import { updateLanguage, type ProfileDeps } from '../settings/profile.ts';
import { accessFor, routeAccess, type Access } from './access.ts';
import { createAuthentication } from './authentication.ts';
import {
	createPerson,
	createTestAuth,
	uniqueIp,
	type TestAuth,
	type TestPerson
} from './testing.ts';
import type { SessionUser } from './types.ts';
import { createVirtualAuthenticator } from './virtual-authenticator.ts';

// The layout reads the game elements setting of the person from the database of the test.
const gameDb: { current: unknown } = vi.hoisted(() => ({ current: undefined }));
vi.mock('../game/services.ts', () => ({ gameDeps: () => ({ db: gameDb.current }) }));

// M1: "Every existing data route refuses a second user in a test."
//
// This file is the one place that says, for every route file of the app that has a load,
// an action or an endpoint, who may use each of them and what proves it. A new route file,
// or a new action in an old one, has no line below and fails the first test, so whoever adds
// it decides what it is, and names the test that shows that a second person gets nothing.

/** A test that proves a line of the table: the spec file, relative to this one, and the title. */
interface Proof {
	spec: string;
	test: string;
}

type Row =
	/** Anyone may use it, and it shows nothing of any person but the one who asks. */
	| { access: 'public'; proof: Proof[] }
	/**
	 * A signed-in person's own data. `identifier` is what the handler takes from the request to
	 * name a thing of theirs (the id of a passkey, of a session), or null when it takes none.
	 * With an identifier, a proof signs in as a second person, uses an identifier of the first and
	 * one that nobody has, and shows the same refusal and nothing of the first changed.
	 */
	| { access: 'own'; identifier: string | null; proof: Proof[] }
	/** Admins only. The proofs show a person who is not signed in, a member and an admin. */
	| { access: 'admin'; proof: Proof[] };

const shell = 'data-routes.spec.ts';
const guard: Proof = {
	spec: shell,
	test: 'closes every route that is not public to a visitor, and every admin route to a member'
};
const adminShell: Proof[] = [
	{
		spec: '../admin/shell.spec.ts',
		test: 'sends a person who is not signed in to the sign-in page'
	},
	{ spec: '../admin/shell.spec.ts', test: 'refuses a member with 403' },
	{ spec: '../admin/shell.spec.ts', test: 'serves an admin the layout' }
];
const courseGuard: Proof = {
	spec: '../courses/courses.spec.ts',
	test: 'sends someone who is not signed in to the sign-in page'
};
const courseOwner: Proof = {
	spec: '../courses/courses.spec.ts',
	test: 'lets the owner change the course and nobody else'
};
const reviewGuard: Proof[] = [
	{
		spec: '../review/review.spec.ts',
		test: 'opens for the owner and the editor, and for nobody else'
	},
	{
		spec: '../review/review.spec.ts',
		test: 'shows nothing of the held-out exam on any screen, for the owner or an editor'
	}
];
const graphEdit = {
	access: 'own',
	identifier: 'the id of a course in the address and of a skill, a task or a link in the form',
	proof: reviewGuard
} satisfies Row;
const gameOwn: Proof = {
	spec: '../game/game.spec.ts',
	test: 'shows a second person nothing of the first, and changes only their own setting'
};
const gameGuard: Proof = {
	spec: '../game/game.spec.ts',
	test: 'sends a person who is not signed in to sign in, everywhere'
};
const progressGuard: Proof[] = [
	{
		spec: '../progress/progress.spec.ts',
		test: 'signed-out people are sent to sign in, outsiders get a 404'
	},
	{ spec: '../progress/progress.spec.ts', test: 'a learner, an editor and the owner may open it' }
];
const accountSpec = '../account-data/account-data.spec.ts';
const accountLoad: Proof[] = [
	{
		spec: accountSpec,
		test: 'lists the exports and the blocking courses of the signed-in person only'
	},
	{ spec: accountSpec, test: 'is closed to someone who is not signed in' }
];
const accountExport: Proof[] = [
	{
		spec: accountSpec,
		test: 'asks for the step-up check and builds nothing until the person confirmed'
	}
];
const accountDownload: Proof[] = [
	{
		spec: accountSpec,
		test: 'gives an export to its owner alone, and refuses another person, one that is not ready and one past its time alike'
	}
];
const accountHandOver: Proof[] = [
	{
		spec: accountSpec,
		test: 'works only for the owner, only to a member of the course, and after the step-up check'
	}
];
const accountDelete: Proof[] = [
	{
		spec: accountSpec,
		test: 'needs the typed address, stops while a shared course is owned, needs the step-up check, and takes only the person who asks'
	},
	{ spec: accountSpec, test: 'removes the files of the courses the person owned alone' }
];
const sharingSpec = '../sharing/sharing.spec.ts';
const sharingMembers: Proof[] = [
	{
		spec: sharingSpec,
		test: 'shows the owner the people and the invitations, and the others only their own role'
	}
];
const sharingOwnerOnly: Proof[] = [
	{
		spec: sharingSpec,
		test: 'is for the owner alone: editors, learners and others cannot invite, revoke, change roles or remove'
	}
];
const sharingLeave: Proof[] = [
	{ spec: sharingSpec, test: 'lets a member leave the course, and refuses the owner' }
];
const sharingBoard: Proof[] = [
	{
		spec: sharingSpec,
		test: 'is open to every role, and shows nobody to a member who has not joined'
	},
	{
		spec: sharingSpec,
		test: 'lists only those who joined, with display name and weekly XP, and drops them at once on leaving'
	}
];
const sharingStatistics: Proof[] = [
	{ spec: sharingSpec, test: 'gives learners no item statistics, and editors only counts' }
];
const sharingJoin: Proof[] = [
	{ spec: sharingSpec, test: 'can be accepted only by the address it was made for' }
];
const sharingSettings: Proof[] = [
	{ spec: sharingSpec, test: 'keeps the mail settings of each person to themselves' }
];
const sharingTransparency: Proof[] = [
	{
		spec: sharingSpec,
		test: 'names providers, models and what they receive to every signed-in person, and holds no key'
	}
];
const sharingUnsubscribe: Proof[] = [
	{
		spec: sharingSpec,
		test: 'switches the reminder off for the person it names, only with a valid signature'
	}
];

const adminActions: Proof[] = [
	{ spec: '../admin/invitations.spec.ts', test: 'sends nobody who is not signed in past the' },
	{ spec: '../admin/invitations.spec.ts', test: 'action with 403 and changes nothing' },
	{ spec: '../admin/invitations.spec.ts', test: 'lets an admin use all of them' }
];

const llmAdminReads: Proof[] = [
	{
		spec: '../admin/llm-admin.spec.ts',
		test: 'sends a person who is not signed in to the sign-in page'
	},
	{ spec: '../admin/llm-admin.spec.ts', test: 'refuses a member with 403 and changes nothing' },
	{ spec: '../admin/llm-admin.spec.ts', test: 'lets an admin with a step-up use all of them' }
];
const llmAdminStepUp: Proof[] = [
	...llmAdminReads,
	{
		spec: '../admin/llm-admin.spec.ts',
		test: 'refuses an admin without a step-up the changes of keys and budgets, and changes nothing'
	}
];
const proofProof: Proof[] = [
	{
		spec: '../proofs/service.spec.ts',
		test: 'refuses everyone who is not signed in or not a member, with the same answer'
	},
	{
		spec: '../proofs/service.spec.ts',
		test: 'keeps the assessment back until the learner has assessed themself, and keeps attempts private'
	}
];

const studyProof: Proof[] = [
	{
		spec: '../study/service.spec.ts',
		test: 'refuses a visitor who is not signed in, on every function'
	},
	{
		spec: '../study/service.spec.ts',
		test: 'refuses another person the course, its sessions and its answers'
	},
	{
		spec: '../study/service.spec.ts',
		test: 'refuses a session of another person, and a session of another course'
	}
];
const hintProof: Proof[] = [
	{
		spec: '../study/practice-access.spec.ts',
		test: 'asks for a signed-in person, and says the same 404 to every other person'
	},
	{
		spec: '../study/practice-access.spec.ts',
		test: 'refuses a body that does not fit, and a task that is not in the session'
	}
];
const tutorProof: Proof[] = [
	{
		spec: '../study/practice-access.spec.ts',
		test: "asks for a signed-in person, and refuses sessions that are not the person's own"
	},
	{
		spec: '../study/practice.integration.spec.ts',
		test: 'refuses the tutor, and the hints, in a check session, before the model is asked anything'
	}
];
const passageProof: Proof[] = [
	{
		spec: '../study/practice-access.spec.ts',
		test: 'is for members of the course, and a passage that is not there is a 404 for everyone'
	},
	{
		spec: '../study/practice-access.spec.ts',
		test: 'open a passage of the course for its members, and for nobody else'
	}
];
const continueProof: Proof[] = [
	{
		spec: '../study/practice-access.spec.ts',
		test: 'refuses another person the end of a session that is not theirs'
	}
];
const summaryProof: Proof[] = [
	{ spec: '../summary/service.spec.ts', test: 'is only for the person whose session it is' }
];

const photoProof: Proof[] = [
	{
		spec: '../handwriting/service.spec.ts',
		test: 'refuses a visitor who is not signed in, on every function'
	},
	{
		spec: '../handwriting/service.spec.ts',
		test: 'shows a photo, its reading and its confirmation to the person who took it and to nobody else'
	},
	{
		spec: '../handwriting/service.spec.ts',
		test: 'refuses an upload for a session, a task or a course of another person'
	}
];

const mockProof: Proof[] = [
	{
		spec: '../mock/service.spec.ts',
		test: 'refuses a visitor who is not signed in, on every function'
	},
	{
		spec: '../mock/service.spec.ts',
		test: 'is built by an owner or editor only, from tasks of the course'
	},
	{
		spec: '../mock/service.spec.ts',
		test: 'keeps its tasks out of every list and every other role'
	}
];

const diagnoseProof: Proof[] = [
	{
		spec: '../diagnose/service.spec.ts',
		test: 'refuses everybody who is not a member, and everybody who is not signed in'
	},
	{
		spec: '../diagnose/service.spec.ts',
		test: 'resumes at the same probe after leaving, and refuses a probe that is not the current one'
	}
];
const introduceProof: Proof[] = [
	{ spec: '../diagnose/introduce.spec.ts', test: 'refuses everybody who is not a member' },
	{
		spec: '../diagnose/introduce.spec.ts',
		test: 'leads through the steps, stores answers as introduction attempts and starts the skill'
	}
];

/** Route file, relative to src/routes, then the handler: `load`, `actions.<name>` or the HTTP method. */
const authorGuard: Proof[] = [
	{
		spec: '../author/author.spec.ts',
		test: 'sends a person who is not signed in to sign in, on every route'
	},
	{ spec: '../author/author.spec.ts', test: 'refuses a member who only learns, on every route' },
	{
		spec: '../author/author.spec.ts',
		test: 'answers a person of another course as if the course did not exist, on every route'
	},
	{
		spec: '../author/author.spec.ts',
		test: 'does not show a template of another course through this one'
	}
];

const leanReviewGuard: Proof[] = [
	{
		spec: '../lean/review.spec.ts',
		test: 'shows the page to the owner and the editor, and to nobody else'
	},
	{
		spec: '../lean/review.spec.ts',
		test: 'does not let a learner, a stranger or anyone signed out decide or author again'
	},
	{
		spec: '../lean/review.spec.ts',
		test: 'does not touch the statement of another course through this one'
	}
];

const itemReviewGuard: Proof[] = [
	{
		spec: '../templates-review/review.spec.ts',
		test: 'sends a person who is not signed in to sign in, on every route'
	},
	{
		spec: '../templates-review/review.spec.ts',
		test: 'refuses a member who only learns, on every route'
	},
	{
		spec: '../templates-review/review.spec.ts',
		test: 'answers a person of another course as if the course did not exist'
	}
];
const flagProof: Proof[] = [
	{
		spec: '../templates-review/review.spec.ts',
		test: 'needs a person who is signed in and belongs to the course'
	},
	{
		spec: '../templates-review/review.spec.ts',
		test: 'names an attempt of the person themself and nothing else'
	}
];

const dataRoutes: Record<string, Record<string, Row>> = {
	'+layout.server.ts': {
		load: {
			access: 'public',
			proof: [{ spec: shell, test: 'hands the page the person of the request and nobody else' }]
		}
	},
	// The courses of the person with what waits in each, and their game layer, on the Today screen.
	'+page.server.ts': {
		load: {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'lists only the courses of the person who asks'
				},
				gameOwn,
				gameGuard
			]
		}
	},
	// Streak, XP, badges and quests of the person; the one-tap switch of the game elements.
	'profile/+page.server.ts': {
		load: { access: 'own', identifier: null, proof: [gameOwn, gameGuard] },
		'actions.mode': { access: 'own', identifier: null, proof: [gameOwn, gameGuard] }
	},
	'settings/game/+page.server.ts': {
		load: { access: 'own', identifier: null, proof: [gameOwn, gameGuard] },
		'actions.default': { access: 'own', identifier: null, proof: [gameOwn, gameGuard] }
	},
	'admin/+layout.server.ts': { load: { access: 'admin', proof: adminShell } },
	'admin/+page.server.ts': { load: { access: 'admin', proof: adminShell } },
	'admin/audit/+page.server.ts': {
		load: {
			access: 'admin',
			proof: [
				{
					spec: '../admin/audit.spec.ts',
					test: 'sends a person who is not signed in to the sign-in page'
				},
				{ spec: '../admin/audit.spec.ts', test: 'refuses a member with 403' },
				{ spec: '../admin/audit.spec.ts', test: 'lets an admin read it' }
			]
		}
	},
	'admin/invitations/+page.server.ts': {
		load: {
			access: 'admin',
			proof: [
				{
					spec: '../admin/invitations.spec.ts',
					test: 'refuses a member the table, and sends nobody who is not signed in away to sign in'
				},
				{ spec: '../admin/invitations.spec.ts', test: 'lets an admin use all of them' }
			]
		},
		'actions.create': { access: 'admin', proof: adminActions },
		'actions.resend': { access: 'admin', proof: adminActions },
		'actions.revoke': { access: 'admin', proof: adminActions }
	},
	// The model and job screens. Their proofs are in one spec that calls every handler as a visitor,
	// a member, an admin without a step-up and an admin with one.
	'admin/providers/+page.server.ts': {
		load: { access: 'admin', proof: llmAdminReads },
		'actions.create': { access: 'admin', proof: llmAdminStepUp },
		'actions.update': { access: 'admin', proof: llmAdminStepUp },
		'actions.delete': { access: 'admin', proof: llmAdminStepUp },
		'actions.rotate': { access: 'admin', proof: llmAdminStepUp }
	},
	'admin/slots/+page.server.ts': {
		load: { access: 'admin', proof: llmAdminReads },
		'actions.save': { access: 'admin', proof: llmAdminReads },
		'actions.clear': { access: 'admin', proof: llmAdminReads },
		'actions.test': { access: 'admin', proof: llmAdminReads },
		'actions.discover': { access: 'admin', proof: llmAdminReads },
		'actions.preview': { access: 'admin', proof: llmAdminReads },
		'actions.apply': { access: 'admin', proof: llmAdminReads }
	},
	'admin/budgets/+page.server.ts': {
		load: { access: 'admin', proof: llmAdminReads },
		'actions.set': { access: 'admin', proof: llmAdminStepUp },
		'actions.remove': { access: 'admin', proof: llmAdminStepUp }
	},
	'admin/usage/+page.server.ts': { load: { access: 'admin', proof: llmAdminReads } },
	'admin/jobs/+page.server.ts': {
		load: { access: 'admin', proof: llmAdminReads },
		'actions.retry': { access: 'admin', proof: llmAdminReads }
	},
	// The stream of events that the worker publishes. The channel names in the query are the
	// identifiers: a person gets their own, and a course's when they belong to it.
	// The session player: the course in the address and the session or attempt in the request are the
	// identifiers; another person gets the 404 of a course that is not there.
	'courses/[id]/study/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course and of a session', proof: studyProof },
		'actions.start': { access: 'own', identifier: 'the id of a course', proof: studyProof },
		'actions.continue': {
			access: 'own',
			identifier: 'the ids of a course and of a session',
			proof: continueProof
		}
	},
	'courses/[id]/study/hint/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course, a session and an item',
			proof: hintProof
		}
	},
	'courses/[id]/study/tutor/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course, a session and an item',
			proof: tutorProof
		}
	},
	'courses/[id]/study/passage/[passageId]/+server.ts': {
		GET: { access: 'own', identifier: 'the ids of a course and of a passage', proof: passageProof }
	},
	'courses/[id]/study/answer/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course, a session and an item',
			proof: studyProof
		}
	},
	'courses/[id]/study/attempt/[attemptId]/+server.ts': {
		GET: { access: 'own', identifier: 'the ids of a course and of an attempt', proof: studyProof }
	},
	'courses/[id]/study/summary/+page.server.ts': {
		load: { access: 'own', identifier: 'the ids of a course and of a session', proof: summaryProof }
	},
	'courses/[id]/study/photo/+page.server.ts': {
		load: { access: 'own', identifier: 'the ids of a course and of a session', proof: photoProof }
	},
	'courses/[id]/study/photo/upload/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course, a session and an item',
			proof: photoProof
		}
	},
	'courses/[id]/study/photo/[captureId]/+server.ts': {
		GET: { access: 'own', identifier: 'the ids of a course and of a capture', proof: photoProof }
	},
	'courses/[id]/study/photo/[captureId]/page/[page]/+server.ts': {
		GET: { access: 'own', identifier: 'the ids of a course and of a capture', proof: photoProof }
	},
	'courses/[id]/study/photo/[captureId]/retry/+server.ts': {
		POST: { access: 'own', identifier: 'the ids of a course and of a capture', proof: photoProof }
	},
	'courses/[id]/study/photo/[captureId]/confirm/+server.ts': {
		POST: { access: 'own', identifier: 'the ids of a course and of a capture', proof: photoProof }
	},
	// The mock exams: the course in the address and the exam in the address or the request are the
	// identifiers. The tasks of an exam are served only to the person whose sitting is open, and
	// owners and editors alone build exams and read the calibration report.
	'courses/[id]/mock/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course', proof: mockProof },
		'actions.create': { access: 'own', identifier: 'the id of a course', proof: mockProof },
		'actions.calibrate': { access: 'own', identifier: 'the id of a course', proof: mockProof }
	},
	'courses/[id]/mock/calibration/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course', proof: mockProof }
	},
	'courses/[id]/mock/[examId]/+page.server.ts': {
		load: { access: 'own', identifier: 'the ids of a course and of an exam', proof: mockProof },
		'actions.start': {
			access: 'own',
			identifier: 'the ids of a course and of an exam',
			proof: mockProof
		},
		'actions.submit': {
			access: 'own',
			identifier: 'the ids of a course and of an exam',
			proof: mockProof
		},
		'actions.self': {
			access: 'own',
			identifier: 'the ids of a course, an exam and a part',
			proof: mockProof
		}
	},
	'courses/[id]/mock/[examId]/answer/+server.ts': {
		PUT: {
			access: 'own',
			identifier: 'the ids of a course, an exam and a part',
			proof: mockProof
		}
	},
	'courses/[id]/study/proof/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course', proof: proofProof }
	},
	'courses/[id]/study/proof/[itemId]/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the ids of a course and of a proof task',
			proof: proofProof
		}
	},
	'courses/[id]/study/proof/[itemId]/[attemptId]/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the ids of a course, a proof task and an attempt',
			proof: proofProof
		}
	},
	'courses/[id]/study/proof/[itemId]/answer/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course and of a proof task',
			proof: proofProof
		}
	},
	'courses/[id]/study/proof/attempt/[attemptId]/+server.ts': {
		GET: { access: 'own', identifier: 'the ids of a course and of an attempt', proof: proofProof },
		POST: { access: 'own', identifier: 'the ids of a course and of an attempt', proof: proofProof }
	},
	// The placement and the introductions: the course in the address, and the session and the task in
	// the request, are the identifiers; another person gets the 404 of a course that is not there.
	'courses/[id]/diagnose/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course', proof: diagnoseProof },
		'actions.start': { access: 'own', identifier: 'the id of a course', proof: diagnoseProof },
		'actions.skip': { access: 'own', identifier: 'the id of a course', proof: diagnoseProof },
		'actions.stop': { access: 'own', identifier: 'the id of a course', proof: diagnoseProof },
		'actions.reviewed': { access: 'own', identifier: 'the id of a course', proof: diagnoseProof },
		'actions.confirm': { access: 'own', identifier: 'the id of a course', proof: diagnoseProof }
	},
	'courses/[id]/diagnose/answer/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course, a session and an item',
			proof: diagnoseProof
		}
	},
	'courses/[id]/introduce/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the ids of a course, a skill and a session',
			proof: introduceProof
		},
		'actions.start': {
			access: 'own',
			identifier: 'the ids of a course and of a skill',
			proof: introduceProof
		}
	},
	'courses/[id]/introduce/answer/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course, a session and an item',
			proof: introduceProof
		}
	},
	'courses/[id]/introduce/advance/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course and of a session',
			proof: introduceProof
		}
	},
	'courses/[id]/introduce/explain/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course and of a session, and a step of the example in front',
			proof: [
				{ spec: '../diagnose/introduce.spec.ts', test: 'refuses everybody who is not a member' },
				{
					spec: '../diagnose/introduce.spec.ts',
					test: 'cuts the completion step from a worked example, asks why each step holds, and counts a read example as seen'
				}
			]
		}
	},
	'events/+server.ts': {
		GET: {
			access: 'own',
			identifier: 'the channel names in the query',
			proof: [
				{
					spec: '../events/events.spec.ts',
					test: 'refuses the channel of another person with 403 and opens no connection'
				},
				{
					spec: '../events/events.spec.ts',
					test: 'refuses a course channel to someone who is not a member, with 403'
				}
			]
		}
	},
	'courses/+page.server.ts': {
		load: {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'lists only the courses of the person who asks'
				}
			]
		}
	},
	'courses/new/+page.server.ts': {
		load: {
			access: 'own',
			identifier: null,
			proof: [courseGuard]
		},
		'actions.default': { access: 'own', identifier: null, proof: [courseGuard] }
	},
	// The frame of every page of a course: the band and the tabs, for any member; the page asks for its own role.
	'courses/[id]/+layout.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'is the same 404 for a person who is not a member and for a course that does not exist'
				}
			]
		}
	},
	'courses/[id]/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'shows a member the dashboard of the course, a learner without its processing, and is a 404 for a stranger'
				}
			]
		}
	},
	'courses/[id]/sources/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'is for those who build the course: a learner gets 403, a stranger 404'
				}
			]
		},
		'actions.upload': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'is refused for a learner, a stranger and someone who is not signed in, and stores nothing'
				}
			]
		},
		'actions.classify': {
			access: 'own',
			identifier: 'the id of a course in the address, and of a source in the form',
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'lets the owner and an editor classify, refuses a learner and a stranger'
				}
			]
		},
		'actions.remove': {
			access: 'own',
			identifier: 'the id of a course in the address, and of a source in the form',
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'removes a source and its file for those who build the course only'
				}
			]
		}
	},
	// The review of the Lean statements: the owner and the editors; a learner gets 403 and a stranger 404.
	'courses/[id]/review/statements/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: leanReviewGuard
		},
		'actions.decide': {
			access: 'own',
			identifier: 'the id of a course in the address and the id of a statement in the form',
			proof: leanReviewGuard
		},
		'actions.again': {
			access: 'own',
			identifier: 'the id of a course in the address and the id of a statement in the form',
			proof: leanReviewGuard
		}
	},
	// The review of the item factory: only the owner and the editors of a course; a learner gets 403 and a
	// stranger 404. A batch of a bulk approval is the person's own, and anybody else's is a 404.
	'courses/[id]/review/templates/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.bulk': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		}
	},
	'courses/[id]/review/templates/[templateId]/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.approve': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.reject': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.retire': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.reinstate': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		}
	},
	'courses/[id]/review/templates/bulk/[batchId]/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.looked': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.reject': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.approve': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		}
	},
	'courses/[id]/review/flags/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: itemReviewGuard }
	},
	'courses/[id]/review/flags/[flagId]/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.accept': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.dismiss': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		},
		'actions.reinstate': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: itemReviewGuard
		}
	},
	'courses/[id]/review/coverage/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: itemReviewGuard }
	},
	// A learner reports a problem with the item of one of their own answers, or appeals its verdict.
	'courses/[id]/flag/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the ids of a course and of an attempt',
			proof: flagProof
		}
	},
	// What was made of the files: the parse preview with its page images, the processing, the graph, the
	// mapping of tasks and the exam weights. The owner and the editors; a learner gets 403 and a
	// stranger 404, and nothing of the held-out exam is on any of them.
	'courses/[id]/sources/[docId]/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course and of a file in the address',
			proof: reviewGuard
		},
		'actions.correct': {
			access: 'own',
			identifier: 'the id of a course and of a file in the address',
			proof: reviewGuard
		}
	},
	'courses/[id]/sources/[docId]/pages/[n]/image/+server.ts': {
		GET: {
			access: 'own',
			identifier: 'the id of a course and of a file in the address',
			proof: reviewGuard
		}
	},
	'courses/[id]/processing/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: reviewGuard },
		'actions.retry': {
			access: 'own',
			identifier: 'the id of a course in the address and of a step in the form',
			proof: reviewGuard
		}
	},
	'courses/[id]/review/+layout.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: reviewGuard }
	},
	// Only a redirect to the graph, which asks for the role itself.
	'courses/[id]/review/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: reviewGuard }
	},
	'courses/[id]/review/graph/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: reviewGuard },
		'actions.rename': graphEdit,
		'actions.merge': graphEdit,
		'actions.split': graphEdit,
		'actions.addEdge': graphEdit,
		'actions.removeEdge': graphEdit,
		'actions.remove': graphEdit,
		'actions.approve': graphEdit,
		'actions.approveAll': graphEdit
	},
	'courses/[id]/review/mapping/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: reviewGuard },
		'actions.primary': graphEdit,
		'actions.remap': graphEdit
	},
	'courses/[id]/review/weights/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: reviewGuard }
	},
	// The authoring screens: only the owner and the editors of a course; a learner gets 403 and a stranger 404.
	'courses/[id]/author/+layout.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard }
	},
	'courses/[id]/author/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard }
	},
	'courses/[id]/author/skills/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard }
	},
	'courses/[id]/author/skills/new/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard },
		'actions.save': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		}
	},
	'courses/[id]/author/skills/[skillId]/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard },
		'actions.save': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		}
	},
	'courses/[id]/author/templates/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard }
	},
	'courses/[id]/author/templates/new/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard },
		'actions.save': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		}
	},
	'courses/[id]/author/templates/[templateId]/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard },
		'actions.gates': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		},
		'actions.approve': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		},
		'actions.reject': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		},
		'actions.retire': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		}
	},
	'courses/[id]/author/templates/[templateId]/edit/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard },
		'actions.save': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		}
	},
	'courses/[id]/author/items/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard }
	},
	'courses/[id]/author/items/new/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard },
		'actions.save': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		}
	},
	'courses/[id]/author/items/[itemId]/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course in the address', proof: authorGuard },
		'actions.save': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		},
		'actions.activate': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		},
		'actions.retire': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: authorGuard
		}
	},
	// The file route: the exam files of a course are never served to a learner, and the held-out
	// mock exam to nobody; every refusal is the same 404.
	'courses/[id]/files/[docId]/+server.ts': {
		GET: {
			access: 'own',
			identifier: 'the id of a course and of a file in the address',
			proof: [
				{
					spec: '../courses/courses.spec.ts',
					test: 'refuses a person who is not a member, and someone who is not signed in'
				},
				{
					spec: '../courses/courses.spec.ts',
					test: 'never serves a file with an exam role to a learner, and the mock exam to nobody'
				}
			]
		}
	},
	'courses/[id]/progress/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: progressGuard
		}
	},
	'courses/[id]/skills/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: progressGuard
		}
	},
	'courses/[id]/skills/list/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: progressGuard
		}
	},
	'courses/[id]/skills/map/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: progressGuard
		}
	},
	'courses/[id]/skills/[skillId]/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course and of a skill in the address',
			proof: progressGuard
		}
	},
	'courses/[id]/settings/+page.server.ts': {
		load: {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: [
				...progressGuard,
				{
					spec: '../courses/courses.spec.ts',
					test: 'are for the owner; every other member gets none'
				}
			]
		},
		'actions.save': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: progressGuard
		},
		'actions.update': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: [courseOwner]
		},
		'actions.archive': {
			access: 'own',
			identifier: 'the id of a course in the address',
			proof: [courseOwner]
		}
	},
	// Sharing (M10). Every handler asks `requireCourseAction` for the action of the role, or a
	// signed-in person for their own settings. The proofs are in one spec that brings a second
	// member, an editor, a learner, a stranger and a visitor to every handler.
	'courses/[id]/members/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course', proof: sharingMembers },
		'actions.invite': { access: 'own', identifier: 'the id of a course', proof: sharingOwnerOnly },
		'actions.revoke': { access: 'own', identifier: 'the id of a course', proof: sharingOwnerOnly },
		'actions.role': { access: 'own', identifier: 'the id of a course', proof: sharingOwnerOnly },
		'actions.remove': { access: 'own', identifier: 'the id of a course', proof: sharingOwnerOnly },
		'actions.leave': { access: 'own', identifier: 'the id of a course', proof: sharingLeave }
	},
	'courses/[id]/board/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course', proof: sharingBoard },
		'actions.join': { access: 'own', identifier: 'the id of a course', proof: sharingBoard },
		'actions.leave': { access: 'own', identifier: 'the id of a course', proof: sharingBoard }
	},
	'courses/[id]/statistics/+page.server.ts': {
		load: { access: 'own', identifier: 'the id of a course', proof: sharingStatistics }
	},
	// The token in the address is the capability, looked up by its hash, and only the person whose
	// address it was made for can use it.
	'courses/join/[token]/+page.server.ts': {
		load: { access: 'own', identifier: 'the token in the address', proof: sharingJoin },
		'actions.default': {
			access: 'own',
			identifier: 'the token in the address',
			proof: sharingJoin
		}
	},
	'settings/notifications/+page.server.ts': {
		load: { access: 'own', identifier: null, proof: sharingSettings },
		'actions.default': { access: 'own', identifier: null, proof: sharingSettings }
	},
	'transparency/+page.server.ts': {
		load: { access: 'own', identifier: null, proof: sharingTransparency }
	},
	// The link of a reminder: signed with the key of the app, it can only stop mail for the person
	// it names.
	'unsubscribe/[token]/+page.server.ts': {
		load: { access: 'public', proof: sharingUnsubscribe },
		'actions.default': { access: 'public', proof: sharingUnsubscribe }
	},
	'health/+server.ts': {
		GET: {
			access: 'public',
			proof: [
				{ spec: '../health.spec.ts', test: 'reports a reason without the message of the error' },
				// `?detail` is the same handler: closed to anyone without the monitor's bearer token.
				{
					spec: '../../../routes/health/detail.spec.ts',
					test: 'refuses a request without the token or with a wrong one, with 401 and nothing of the report'
				}
			]
		}
	},
	// The token in the address is the capability itself and is looked up by its hash: a link that
	// is unknown, used or withdrawn gets one answer.
	'invite/[token]/+page.server.ts': {
		load: {
			access: 'public',
			proof: [
				{
					spec: '../invite/page.spec.ts',
					test: 'says the same for a link that is unknown, used or withdrawn'
				}
			]
		},
		'actions.default': {
			access: 'public',
			proof: [
				{
					spec: '../invite/page.spec.ts',
					test: 'says the same for a link that is used, withdrawn, unknown or too long to be one'
				}
			]
		}
	},
	'settings/+layout.server.ts': { load: { access: 'own', identifier: null, proof: [guard] } },
	'settings/+page.server.ts': { load: { access: 'own', identifier: null, proof: [guard] } },
	'settings/language/+server.ts': {
		POST: {
			access: 'own',
			identifier: null,
			proof: [
				{ spec: shell, test: 'changes the language of the person who asks and of nobody else' },
				{ spec: '../settings/profile.spec.ts', test: 'is refused for someone who is not signed in' }
			]
		}
	},
	'settings/data/+page.server.ts': {
		load: { access: 'own', identifier: null, proof: accountLoad },
		'actions.export': { access: 'own', identifier: null, proof: accountExport },
		'actions.handover': {
			access: 'own',
			identifier: 'the ids of a course and of a member',
			proof: accountHandOver
		},
		'actions.delete': { access: 'own', identifier: null, proof: accountDelete }
	},
	'settings/data/export/[id]/+server.ts': {
		GET: { access: 'own', identifier: 'the id of an export', proof: accountDownload }
	},
	'settings/passkeys/+page.server.ts': {
		load: {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: '../settings/passkeys.spec.ts',
					test: 'lists the passkeys of the signed-in person, and never those of another or key material'
				}
			]
		},
		'actions.rename': {
			access: 'own',
			identifier: 'the id of a passkey',
			proof: [
				{
					spec: '../settings/passkeys.spec.ts',
					test: 'refuses the passkey of another person as it refuses an id that nobody has'
				}
			]
		},
		'actions.remove': {
			access: 'own',
			identifier: 'the id of a passkey',
			proof: [
				{
					spec: '../settings/passkeys.spec.ts',
					test: 'refuses the passkey of another person, even with a confirmation, as it refuses an id nobody has'
				},
				{
					spec: '../settings/passkeys.spec.ts',
					test: 'does not count the passkeys of another person when it decides what the last one is'
				}
			]
		}
	},
	'settings/profile/+page.server.ts': {
		load: {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: '../settings/profile.spec.ts',
					test: 'gives the name, address, language and time zone of the signed-in person only'
				}
			]
		},
		'actions.default': {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: '../settings/profile.spec.ts',
					test: 'changes only the account of the signed-in person'
				}
			]
		}
	},
	'settings/sessions/+page.server.ts': {
		load: {
			access: 'own',
			identifier: null,
			proof: [
				{ spec: '../settings/sessions.spec.ts', test: 'lists the sessions of no other person' }
			]
		},
		'actions.end': {
			access: 'own',
			identifier: 'the id of a session, or its token',
			proof: [
				{
					spec: '../settings/sessions.spec.ts',
					test: 'refuses the sessions of another person, by id and by token, as it refuses an id that nobody has'
				}
			]
		},
		'actions.others': {
			access: 'own',
			identifier: null,
			proof: [
				{ spec: '../settings/sessions.spec.ts', test: 'never ends the sessions of another person' }
			]
		}
	},
	'sign-in/+page.server.ts': {
		load: {
			access: 'public',
			proof: [
				{
					spec: shell,
					test: 'gives a visitor where to go after signing in and the limits, and nothing else'
				}
			]
		}
	},
	'sign-out/+page.server.ts': {
		load: { access: 'own', identifier: null, proof: [guard] },
		'actions.default': {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: './sign-out.spec.ts',
					test: 'ends the session and records who signed out, with the address the server saw'
				}
			]
		}
	},
	'step-up/code/+server.ts': {
		POST: {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: './step-up.spec.ts',
					test: "takes the address from the session: the code of another person's address does not confirm"
				}
			]
		}
	},
	'step-up/passkey/options/+server.ts': {
		POST: {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: './step-up.spec.ts',
					test: 'offers a challenge that only the passkeys of the person can answer'
				}
			]
		}
	},
	'step-up/passkey/verify/+server.ts': {
		POST: {
			access: 'own',
			identifier: 'the credential id in the answer',
			proof: [
				{
					spec: './step-up.spec.ts',
					test: 'refuses the passkey of another person, and says what it says of one that nobody has'
				},
				{
					spec: './step-up.spec.ts',
					test: 'only for the person, not for another person with a session of their own'
				}
			]
		}
	},
	'styleguide/+page.server.ts': {
		load: {
			access: 'public',
			proof: [
				{
					spec: './routes.spec.ts',
					test: 'are public only where the line says so, and these are all that are'
				}
			]
		}
	},
	'welcome/+page.server.ts': {
		load: {
			access: 'own',
			identifier: null,
			proof: [
				{
					spec: shell,
					test: 'shows the welcome page to a person who has no passkey while another person has one'
				}
			]
		}
	}
};

// ---- What exists ----

type RouteModule = Record<string, unknown>;

/** Every route module that answers requests, by its file relative to src/routes. */
function routeModules(): Record<string, RouteModule> {
	const found = {
		...import.meta.glob('../../../routes/**/+{page,layout}{.server,}.{ts,js}', { eager: true }),
		...import.meta.glob('../../../routes/**/+server.{ts,js}', { eager: true })
	} as Record<string, RouteModule>;
	return Object.fromEntries(
		Object.entries(found).map(([file, module]) => [file.replace('../../../routes/', ''), module])
	);
}

/** Exports that configure a page and answer nothing. */
const pageOptions = new Set(['prerender', 'ssr', 'csr', 'trailingSlash', 'config', 'entries']);

function handlersOf(module: RouteModule): string[] {
	const handlers: string[] = [];
	for (const [name, value] of Object.entries(module)) {
		if (pageOptions.has(name)) continue;
		if (name === 'actions') {
			handlers.push(...Object.keys(value as object).map((action) => `actions.${action}`));
		} else {
			handlers.push(name);
		}
	}
	return handlers.sort();
}

/** The route id SvelteKit gives the files of a folder: the folder, without (groups). */
function routeIdOf(file: string): string {
	const folder = file.split('/').slice(0, -1);
	return `/${folder.filter((segment) => !/^\(.*\)$/.test(segment)).join('/')}`;
}

const accessOfRow: Record<Row['access'], Access> = {
	public: 'public',
	own: 'user',
	admin: 'admin'
};

describe('the data routes of the app', () => {
	const modules = routeModules();

	it('are found: the inventory is not empty', () => {
		expect(Object.keys(modules).length).toBeGreaterThan(15);
		expect(Object.keys(modules)).toContain('settings/passkeys/+page.server.ts');
	});

	it('are each a decision: a route file or a handler without a line in the table fails here', () => {
		const found = Object.fromEntries(
			Object.entries(modules).map(([file, module]) => [file, handlersOf(module)])
		);
		const classified = Object.fromEntries(
			Object.entries(dataRoutes).map(([file, rows]) => [file, Object.keys(rows).sort()])
		);
		// Add the file, or the action, to dataRoutes above: public, own or admin, with its proof.
		const unclassified = Object.entries(found).flatMap(([file, handlers]) =>
			handlers
				.filter((handler) => !classified[file]?.includes(handler))
				.map((handler) => `${file}: ${handler}`)
		);
		expect(unclassified).toEqual([]);
		const stale = Object.entries(classified).flatMap(([file, handlers]) =>
			handlers
				.filter((handler) => !found[file]?.includes(handler))
				.map((handler) => `${file}: ${handler}`)
		);
		expect(stale).toEqual([]);
	});

	it('agree with who may open the route in access.ts, which the hook enforces', () => {
		const disagreeing: string[] = [];
		for (const [file, rows] of Object.entries(dataRoutes)) {
			// The layout of the root runs for every page, public ones too; no route id is its own.
			const expectedOf = (row: Row): Access | undefined =>
				file === '+layout.server.ts' ? undefined : accessOfRow[row.access];
			for (const [handler, row] of Object.entries(rows)) {
				const expected = expectedOf(row);
				if (expected !== undefined && accessFor(routeIdOf(file)) !== expected) {
					disagreeing.push(
						`${file}: ${handler} is ${row.access}, the route is ${accessFor(routeIdOf(file))}`
					);
				}
			}
		}
		expect(disagreeing).toEqual([]);
	});

	it('each name tests that exist, in spec files that exist', () => {
		const missing: string[] = [];
		for (const [file, rows] of Object.entries(dataRoutes)) {
			for (const [handler, row] of Object.entries(rows)) {
				expect(row.proof.length, `${file}: ${handler} has no proof`).toBeGreaterThan(0);
				for (const { spec, test } of row.proof) {
					let source: string;
					try {
						source = readFileSync(new URL(spec, import.meta.url), 'utf8');
					} catch {
						missing.push(`${file}: ${handler}: no file ${spec}`);
						continue;
					}
					if (!source.includes(test))
						missing.push(`${file}: ${handler}: ${spec} has no test "${test}"`);
				}
			}
		}
		expect(missing).toEqual([]);
	});

	it('name an identifier for every handler that takes one, and the table is the whole of them', () => {
		const identifiers = Object.entries(dataRoutes).flatMap(([file, rows]) =>
			Object.entries(rows).flatMap(([handler, row]) =>
				row.access === 'own' && row.identifier !== null ? [`${file}: ${handler}`] : []
			)
		);
		expect(identifiers.sort()).toEqual([
			'courses/[id]/+layout.server.ts: load',
			'courses/[id]/+page.server.ts: load',
			'courses/[id]/author/+layout.server.ts: load',
			'courses/[id]/author/+page.server.ts: load',
			'courses/[id]/author/items/+page.server.ts: load',
			'courses/[id]/author/items/[itemId]/+page.server.ts: actions.activate',
			'courses/[id]/author/items/[itemId]/+page.server.ts: actions.retire',
			'courses/[id]/author/items/[itemId]/+page.server.ts: actions.save',
			'courses/[id]/author/items/[itemId]/+page.server.ts: load',
			'courses/[id]/author/items/new/+page.server.ts: actions.save',
			'courses/[id]/author/items/new/+page.server.ts: load',
			'courses/[id]/author/skills/+page.server.ts: load',
			'courses/[id]/author/skills/[skillId]/+page.server.ts: actions.save',
			'courses/[id]/author/skills/[skillId]/+page.server.ts: load',
			'courses/[id]/author/skills/new/+page.server.ts: actions.save',
			'courses/[id]/author/skills/new/+page.server.ts: load',
			'courses/[id]/author/templates/+page.server.ts: load',
			'courses/[id]/author/templates/[templateId]/+page.server.ts: actions.approve',
			'courses/[id]/author/templates/[templateId]/+page.server.ts: actions.gates',
			'courses/[id]/author/templates/[templateId]/+page.server.ts: actions.reject',
			'courses/[id]/author/templates/[templateId]/+page.server.ts: actions.retire',
			'courses/[id]/author/templates/[templateId]/+page.server.ts: load',
			'courses/[id]/author/templates/[templateId]/edit/+page.server.ts: actions.save',
			'courses/[id]/author/templates/[templateId]/edit/+page.server.ts: load',
			'courses/[id]/author/templates/new/+page.server.ts: actions.save',
			'courses/[id]/author/templates/new/+page.server.ts: load',
			'courses/[id]/board/+page.server.ts: actions.join',
			'courses/[id]/board/+page.server.ts: actions.leave',
			'courses/[id]/board/+page.server.ts: load',
			'courses/[id]/diagnose/+page.server.ts: actions.confirm',
			'courses/[id]/diagnose/+page.server.ts: actions.reviewed',
			'courses/[id]/diagnose/+page.server.ts: actions.skip',
			'courses/[id]/diagnose/+page.server.ts: actions.start',
			'courses/[id]/diagnose/+page.server.ts: actions.stop',
			'courses/[id]/diagnose/+page.server.ts: load',
			'courses/[id]/diagnose/answer/+server.ts: POST',
			'courses/[id]/files/[docId]/+server.ts: GET',
			'courses/[id]/flag/+server.ts: POST',
			'courses/[id]/introduce/+page.server.ts: actions.start',
			'courses/[id]/introduce/+page.server.ts: load',
			'courses/[id]/introduce/advance/+server.ts: POST',
			'courses/[id]/introduce/answer/+server.ts: POST',
			'courses/[id]/introduce/explain/+server.ts: POST',
			'courses/[id]/members/+page.server.ts: actions.invite',
			'courses/[id]/members/+page.server.ts: actions.leave',
			'courses/[id]/members/+page.server.ts: actions.remove',
			'courses/[id]/members/+page.server.ts: actions.revoke',
			'courses/[id]/members/+page.server.ts: actions.role',
			'courses/[id]/members/+page.server.ts: load',
			'courses/[id]/mock/+page.server.ts: actions.calibrate',
			'courses/[id]/mock/+page.server.ts: actions.create',
			'courses/[id]/mock/+page.server.ts: load',
			'courses/[id]/mock/[examId]/+page.server.ts: actions.self',
			'courses/[id]/mock/[examId]/+page.server.ts: actions.start',
			'courses/[id]/mock/[examId]/+page.server.ts: actions.submit',
			'courses/[id]/mock/[examId]/+page.server.ts: load',
			'courses/[id]/mock/[examId]/answer/+server.ts: PUT',
			'courses/[id]/mock/calibration/+page.server.ts: load',
			'courses/[id]/processing/+page.server.ts: actions.retry',
			'courses/[id]/processing/+page.server.ts: load',
			'courses/[id]/progress/+page.server.ts: load',
			'courses/[id]/review/+layout.server.ts: load',
			'courses/[id]/review/+page.server.ts: load',
			'courses/[id]/review/coverage/+page.server.ts: load',
			'courses/[id]/review/flags/+page.server.ts: load',
			'courses/[id]/review/flags/[flagId]/+page.server.ts: actions.accept',
			'courses/[id]/review/flags/[flagId]/+page.server.ts: actions.dismiss',
			'courses/[id]/review/flags/[flagId]/+page.server.ts: actions.reinstate',
			'courses/[id]/review/flags/[flagId]/+page.server.ts: load',
			'courses/[id]/review/graph/+page.server.ts: actions.addEdge',
			'courses/[id]/review/graph/+page.server.ts: actions.approve',
			'courses/[id]/review/graph/+page.server.ts: actions.approveAll',
			'courses/[id]/review/graph/+page.server.ts: actions.merge',
			'courses/[id]/review/graph/+page.server.ts: actions.remove',
			'courses/[id]/review/graph/+page.server.ts: actions.removeEdge',
			'courses/[id]/review/graph/+page.server.ts: actions.rename',
			'courses/[id]/review/graph/+page.server.ts: actions.split',
			'courses/[id]/review/graph/+page.server.ts: load',
			'courses/[id]/review/mapping/+page.server.ts: actions.primary',
			'courses/[id]/review/mapping/+page.server.ts: actions.remap',
			'courses/[id]/review/mapping/+page.server.ts: load',
			'courses/[id]/review/statements/+page.server.ts: actions.again',
			'courses/[id]/review/statements/+page.server.ts: actions.decide',
			'courses/[id]/review/statements/+page.server.ts: load',
			'courses/[id]/review/templates/+page.server.ts: actions.bulk',
			'courses/[id]/review/templates/+page.server.ts: load',
			'courses/[id]/review/templates/[templateId]/+page.server.ts: actions.approve',
			'courses/[id]/review/templates/[templateId]/+page.server.ts: actions.reinstate',
			'courses/[id]/review/templates/[templateId]/+page.server.ts: actions.reject',
			'courses/[id]/review/templates/[templateId]/+page.server.ts: actions.retire',
			'courses/[id]/review/templates/[templateId]/+page.server.ts: load',
			'courses/[id]/review/templates/bulk/[batchId]/+page.server.ts: actions.approve',
			'courses/[id]/review/templates/bulk/[batchId]/+page.server.ts: actions.looked',
			'courses/[id]/review/templates/bulk/[batchId]/+page.server.ts: actions.reject',
			'courses/[id]/review/templates/bulk/[batchId]/+page.server.ts: load',
			'courses/[id]/review/weights/+page.server.ts: load',
			'courses/[id]/settings/+page.server.ts: actions.archive',
			'courses/[id]/settings/+page.server.ts: actions.save',
			'courses/[id]/settings/+page.server.ts: actions.update',
			'courses/[id]/settings/+page.server.ts: load',
			'courses/[id]/skills/+page.server.ts: load',
			'courses/[id]/skills/[skillId]/+page.server.ts: load',
			'courses/[id]/skills/list/+page.server.ts: load',
			'courses/[id]/skills/map/+page.server.ts: load',
			'courses/[id]/sources/+page.server.ts: actions.classify',
			'courses/[id]/sources/+page.server.ts: actions.remove',
			'courses/[id]/sources/+page.server.ts: actions.upload',
			'courses/[id]/sources/+page.server.ts: load',
			'courses/[id]/sources/[docId]/+page.server.ts: actions.correct',
			'courses/[id]/sources/[docId]/+page.server.ts: load',
			'courses/[id]/sources/[docId]/pages/[n]/image/+server.ts: GET',
			'courses/[id]/statistics/+page.server.ts: load',
			'courses/[id]/study/+page.server.ts: actions.continue',
			'courses/[id]/study/+page.server.ts: actions.start',
			'courses/[id]/study/+page.server.ts: load',
			'courses/[id]/study/answer/+server.ts: POST',
			'courses/[id]/study/attempt/[attemptId]/+server.ts: GET',
			'courses/[id]/study/hint/+server.ts: POST',
			'courses/[id]/study/passage/[passageId]/+server.ts: GET',
			'courses/[id]/study/photo/+page.server.ts: load',
			'courses/[id]/study/photo/[captureId]/+server.ts: GET',
			'courses/[id]/study/photo/[captureId]/confirm/+server.ts: POST',
			'courses/[id]/study/photo/[captureId]/page/[page]/+server.ts: GET',
			'courses/[id]/study/photo/[captureId]/retry/+server.ts: POST',
			'courses/[id]/study/photo/upload/+server.ts: POST',
			'courses/[id]/study/proof/+page.server.ts: load',
			'courses/[id]/study/proof/[itemId]/+page.server.ts: load',
			'courses/[id]/study/proof/[itemId]/[attemptId]/+page.server.ts: load',
			'courses/[id]/study/proof/[itemId]/answer/+server.ts: POST',
			'courses/[id]/study/proof/attempt/[attemptId]/+server.ts: GET',
			'courses/[id]/study/proof/attempt/[attemptId]/+server.ts: POST',
			'courses/[id]/study/summary/+page.server.ts: load',
			'courses/[id]/study/tutor/+server.ts: POST',
			'courses/join/[token]/+page.server.ts: actions.default',
			'courses/join/[token]/+page.server.ts: load',
			'events/+server.ts: GET',
			'settings/data/+page.server.ts: actions.handover',
			'settings/data/export/[id]/+server.ts: GET',
			'settings/passkeys/+page.server.ts: actions.remove',
			'settings/passkeys/+page.server.ts: actions.rename',
			'settings/sessions/+page.server.ts: actions.end',
			'step-up/passkey/verify/+server.ts: POST'
		]);
	});

	it('are public only where the table says so, and there is no admin route without admin access', () => {
		const open = Object.entries(dataRoutes).flatMap(([file, rows]) =>
			Object.values(rows).some((row) => row.access === 'public') ? [file] : []
		);
		expect(open.sort()).toEqual([
			'+layout.server.ts',
			'health/+server.ts',
			'invite/[token]/+page.server.ts',
			'sign-in/+page.server.ts',
			'styleguide/+page.server.ts',
			'unsubscribe/[token]/+page.server.ts'
		]);
		for (const [file, rows] of Object.entries(dataRoutes)) {
			if (!file.startsWith('admin/')) continue;
			for (const row of Object.values(rows)) expect(row.access, file).toBe('admin');
		}
	});
});

// ---- The real hook, for every route ----

describe('the hook that guards the routes', () => {
	let t: TestAuth;
	let member: TestPerson;
	let admin: TestPerson;
	const resolved = new Response('page');
	const resolve = vi.fn(() => Promise.resolve(resolved));

	beforeAll(async () => {
		t = await createTestAuth();
		member = await createPerson(t);
		admin = await createPerson(t, { role: 'admin' });
	});
	afterAll(() => t.cleanup());

	function eventFor(
		routeId: string,
		options: { cookie?: string; method?: string; json?: boolean }
	): RequestEvent {
		const headers = new Headers({ origin: t.origin });
		if (options.cookie !== undefined) headers.set('cookie', options.cookie);
		if (options.json === true) headers.set('accept', 'application/json');
		const url = new URL(t.origin + routeId.replace(/\[[^\]]+\]/g, 'x'));
		return {
			request: new Request(url, { method: options.method ?? 'GET', headers }),
			url,
			route: { id: routeId },
			locals: { theme: 'system', user: null, session: null },
			isDataRequest: false,
			getClientAddress: () => uniqueIp()
		} as unknown as RequestEvent;
	}

	async function run(event: RequestEvent): Promise<unknown> {
		resolve.mockClear();
		const handle = createAuthentication(() => t);
		try {
			return await handle({ event, resolve });
		} catch (thrown) {
			return thrown;
		}
	}

	it('closes every route that is not public to a visitor, and every admin route to a member', async () => {
		const routeIds = Object.keys(routeAccess);
		expect(routeIds.length).toBeGreaterThan(15);
		for (const routeId of routeIds) {
			const access = accessFor(routeId);

			const asVisitor = await run(eventFor(routeId, {}));
			const asForm = await run(eventFor(routeId, { method: 'POST' }));
			const asScript = await run(eventFor(routeId, { json: true }));
			const asMember = await run(eventFor(routeId, { cookie: member.cookie }));
			const asAdmin = await run(eventFor(routeId, { cookie: admin.cookie }));

			expect(asAdmin, `${routeId}: an admin`).toBe(resolved);
			if (access === 'public') {
				for (const outcome of [asVisitor, asForm, asScript, asMember])
					expect(outcome).toBe(resolved);
				continue;
			}
			// A visitor is sent to sign in, or gets a 401 where a script asks for JSON.
			expect(isRedirect(asVisitor) && asVisitor.location, `${routeId}: a visitor`).toMatch(
				/^\/sign-in/
			);
			expect(isRedirect(asForm) && asForm.location, `${routeId}: a form`).toBe('/sign-in');
			expect(isHttpError(asScript) && asScript.status, `${routeId}: a script`).toBe(401);
			if (access === 'user') {
				expect(asMember, `${routeId}: a member`).toBe(resolved);
			} else {
				expect(isHttpError(asMember) && asMember.status, `${routeId}: a member`).toBe(403);
			}
		}
	});
});

// ---- What the table points at here ----

describe('the routes that have no test of their own elsewhere', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
		gameDb.current = t.database.db;
	});
	afterAll(() => t.cleanup());

	const user = (person: TestPerson, name: string): SessionUser => ({
		id: person.id,
		email: person.email,
		name,
		role: 'member',
		locale: 'de',
		timeZone: 'UTC'
	});

	it('hands the page the person of the request and nobody else', async () => {
		const first = await createPerson(t, { name: 'First' });
		const second = await createPerson(t, { name: 'Second' });
		const asSecond = await rootLayoutLoad({
			locals: { theme: 'dark', user: user(second, 'Second'), session: null }
		} as never);
		expect(asSecond).toEqual({
			theme: 'dark',
			user: user(second, 'Second'),
			game: { mode: 'full', sound: false }
		});
		expect(JSON.stringify(asSecond)).not.toContain(first.id);
		const asVisitor = await rootLayoutLoad({
			locals: { theme: 'system', user: null, session: null }
		} as never);
		expect(asVisitor).toEqual({
			theme: 'system',
			user: null,
			game: { mode: 'full', sound: false }
		});
	});

	it('gives a visitor where to go after signing in and the limits, and nothing else', async () => {
		const visitor = await signInLoad({
			locals: { theme: 'system', user: null, session: null },
			url: new URL(`${t.origin}/sign-in?redirectTo=%2Fsettings`)
		} as never);
		expect(visitor).toEqual({ redirectTo: '/settings', codeAttempts: 5, codeValidMinutes: 10 });

		// Someone who is signed in has nothing to do there, and is sent on.
		let thrown: unknown;
		try {
			await signInLoad({
				locals: { theme: 'system', user: user(await createPerson(t), 'Ada'), session: null },
				url: new URL(`${t.origin}/sign-in`)
			} as never);
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown)).toBe(true);
	});

	it('changes the language of the person who asks and of nobody else', async () => {
		const first = await createPerson(t);
		const second = await createPerson(t);
		const deps: ProfileDeps = {
			auth: t.auth,
			audit: (event, entry) => t.auditor.fromEvent(event, entry)
		};
		expect(await updateLanguage(deps, await settingsEvent(t, { person: second }), 'en')).toBe(true);

		const locales = async (person: TestPerson) =>
			(
				await t.database.pool.query<{ locale: string }>('select locale from "user" where id = $1', [
					person.id
				])
			).rows[0]?.locale;
		expect(await locales(second)).toBe('en');
		expect(await locales(first)).toBe('de');
		const audit = await t.database.pool.query(
			"select 1 from audit_log where action = 'profile.update' and actor_id = $1",
			[first.id]
		);
		expect(audit.rowCount).toBe(0);
	});

	it('shows the welcome page to a person who has no passkey while another person has one', async () => {
		const first = await createPerson(t);
		const second = await createPerson(t);
		await registerPasskeyFor(t, first, createVirtualAuthenticator(t.origin), 'First laptop');
		const deps = {
			listPasskeys: (headers: Headers) => t.auth.api.listPasskeys({ headers })
		};

		// The second person has none, whatever the first has: the page is for them.
		expect(await loadWelcome(deps, await settingsEvent(t, { person: second }))).toMatchObject({
			name: 'Test Person'
		});
		// The first person has one, and is led on.
		let thrown: unknown;
		try {
			await loadWelcome(deps, await settingsEvent(t, { person: first }));
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown) && thrown.location).toBe('/');
	});
});
