import { parseChannel, userChannel } from '@teach/jobs/events';

/** How many channels one stream may follow. */
export const maxChannels = 8;

export interface ChannelDeps {
	/**
	 * Whether the person belongs to the course. The course tables arrive in M4; until then the
	 * route passes a function that says no, so that nobody hears a course channel.
	 */
	isCourseMember(userId: string, courseId: string): Promise<boolean>;
}

export type ChannelDecision =
	| { ok: true; channels: string[] }
	/** `bad_request`: a name that is not a channel. `forbidden`: a channel that is not theirs. */
	| { ok: false; reason: 'bad_request' | 'forbidden' };

/**
 * The channels a person may follow out of the ones they asked for. Without a request they get
 * their own. One channel that is not theirs refuses the whole request, and says the same for a
 * channel that exists and one that does not, so that the answer tells nothing about others.
 * Admins are not an exception: a person hears their own channels, whatever their role.
 */
export async function authorizeChannels(
	user: { id: string },
	requested: readonly string[],
	deps: ChannelDeps
): Promise<ChannelDecision> {
	if (requested.length === 0) return { ok: true, channels: [userChannel(user.id)] };
	if (requested.length > maxChannels) return { ok: false, reason: 'bad_request' };

	const channels: string[] = [];
	let forbidden = false;
	for (const name of requested) {
		const channel = parseChannel(name);
		if (channel === undefined) return { ok: false, reason: 'bad_request' };
		const canonical = `${channel.scope}:${channel.id}`;
		const allowed =
			channel.scope === 'user'
				? channel.id === user.id.toLowerCase()
				: await deps.isCourseMember(user.id, channel.id);
		if (!allowed) forbidden = true;
		if (!channels.includes(canonical)) channels.push(canonical);
	}
	return forbidden ? { ok: false, reason: 'forbidden' } : { ok: true, channels };
}
