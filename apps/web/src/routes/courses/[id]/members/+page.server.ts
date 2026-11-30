import { sharingDeps } from '#lib/server/sharing/services.ts';
import {
	changeRole,
	inviteMember,
	leaveCourse,
	loadMembers,
	removeFromCourse,
	revokeInvitation
} from '#lib/server/sharing/members.ts';
import type { Actions, PageServerLoad } from './$types';

// Each one asks for the right of the role itself: an action does not run the loads.
export const load: PageServerLoad = (event) => loadMembers(sharingDeps(), event, event.params.id);

export const actions = {
	invite: (event) => inviteMember(sharingDeps(), event, event.params.id),
	revoke: (event) => revokeInvitation(sharingDeps(), event, event.params.id),
	role: (event) => changeRole(sharingDeps(), event, event.params.id),
	remove: (event) => removeFromCourse(sharingDeps(), event, event.params.id),
	leave: (event) => leaveCourse(sharingDeps(), event, event.params.id)
} satisfies Actions;
