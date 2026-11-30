import { productName } from '../content';
import type { Content, Copy } from '../content';
import {
	cleanName,
	count,
	formatInstant,
	positiveInteger,
	safeAddress,
	safeCode,
	safeLink
} from '../format';

const footer = `This email was sent automatically by ${productName}.`;
const linkFallback = 'If the button does not work, copy this link into your browser:';
const settingsLabel = 'Open the settings';

export const en: Copy = {
	invitation(data) {
		const inviter = cleanName(data.inviterName);
		const link = safeLink('link', data.link);
		const expires = formatInstant('expiresAt', data.expiresAt, 'en', data.timeZone);
		return {
			subject:
				inviter === null
					? `Invitation to ${productName}`
					: `${inviter} invited you to ${productName}`,
			heading: `Invitation to ${productName}`,
			blocks: [
				{
					type: 'paragraph',
					text:
						inviter === null
							? `You have been invited to ${productName}.`
							: `${inviter} invited you to ${productName}.`
				},
				{
					type: 'paragraph',
					text: 'Use the link to create your account. Afterwards you set up a passkey that you use to sign in.'
				},
				{ type: 'action', label: 'Accept the invitation', url: link, fallback: linkFallback },
				{
					type: 'paragraph',
					text: `The link is valid until ${expires} and can be used once.`
				},
				{
					type: 'paragraph',
					text: 'If you do not know who invited you or did not expect an invitation, ignore this email. Nothing happens unless you open the link.'
				}
			],
			footer
		};
	},

	'sign-in-code'(data) {
		const code = safeCode(data.code);
		const minutes = positiveInteger('expiresInMinutes', data.expiresInMinutes);
		return {
			subject: `Your ${productName} sign-in code`,
			heading: 'Your sign-in code',
			blocks: [
				{ type: 'paragraph', text: `Enter this code to sign in to ${productName}:` },
				{ type: 'code', value: code },
				{
					type: 'paragraph',
					text: `The code is valid for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
				},
				{
					type: 'paragraph',
					text: 'If you did not request a code, ignore this email. Do not share the code with anyone.'
				}
			],
			footer
		};
	},

	'new-passkey'(data) {
		const device = cleanName(data.deviceName);
		const when = formatInstant('at', data.at, 'en', data.timeZone);
		const settings = safeLink('settingsLink', data.settingsLink);
		return {
			subject: `New passkey on your ${productName} account`,
			heading: 'New passkey added',
			blocks: [
				{
					type: 'paragraph',
					text:
						device === null
							? `On ${when}, a passkey was added to your account.`
							: `On ${when}, the passkey “${device}” was added to your account.`
				},
				{
					type: 'paragraph',
					text: 'If this was you, you do not need to do anything. You can see your passkeys and signed-in devices in the settings.'
				},
				{ type: 'action', label: settingsLabel, url: settings, fallback: linkFallback },
				{
					type: 'paragraph',
					text: `If this was not you, remove the passkey in the settings, end any sessions you do not recognise and contact the ${productName} administrator.`
				}
			],
			footer
		};
	},

	'code-sign-in'(data) {
		const when = formatInstant('at', data.at, 'en', data.timeZone);
		const settings = safeLink('settingsLink', data.settingsLink);
		return {
			subject: `Sign-in to ${productName} with an email code`,
			heading: 'Sign-in with an email code',
			blocks: [
				{
					type: 'paragraph',
					text: `On ${when}, someone signed in to your account with an email code.`
				},
				{
					type: 'paragraph',
					text: 'If this was you, you do not need to do anything. You can review your passkeys and sessions in the settings.'
				},
				{ type: 'action', label: settingsLabel, url: settings, fallback: linkFallback },
				{
					type: 'paragraph',
					text: `If this was not you, end any sessions you do not recognise in the settings and contact the ${productName} administrator.`
				}
			],
			footer
		};
	},

	'email-changed'(data) {
		const oldAddress = safeAddress('oldAddress', data.oldAddress);
		const newAddress = safeAddress('newAddress', data.newAddress);
		const when = formatInstant('at', data.at, 'en', data.timeZone);
		return {
			subject: `The email address of your ${productName} account was changed`,
			heading: 'Email address changed',
			blocks: [
				{
					type: 'paragraph',
					text: `On ${when}, an administrator changed the email address of your account from ${oldAddress} to ${newAddress}.`
				},
				{
					type: 'paragraph',
					text: `From now on you sign in with the new address, and ${productName} writes to it. This message went to the old and to the new address.`
				},
				{
					type: 'paragraph',
					text: `If you did not expect this change, contact the ${productName} administrator at once.`
				}
			],
			footer
		};
	},

	'course-invitation'(data) {
		const inviter = cleanName(data.inviterName);
		const course = cleanName(data.courseTitle) ?? 'a course';
		const link = safeLink('link', data.link);
		const expires = formatInstant('expiresAt', data.expiresAt, 'en', data.timeZone);
		const role = data.role === 'editor' ? 'editor' : 'learner';
		return {
			subject:
				inviter === null
					? `Invitation to the course “${course}”`
					: `${inviter} invited you to the course “${course}”`,
			heading: `Invitation to “${course}”`,
			blocks: [
				{
					type: 'paragraph',
					text:
						inviter === null
							? `You have been invited to the course “${course}” as ${role}.`
							: `${inviter} invited you to the course “${course}” as ${role}.`
				},
				{
					type: 'paragraph',
					text: 'Sign in with this email address and open the link to join. Your answers stay yours alone: other members of the course never see them.'
				},
				{ type: 'action', label: 'Join the course', url: link, fallback: linkFallback },
				{
					type: 'paragraph',
					text: `The link is valid until ${expires} and can be used once.`
				},
				{
					type: 'paragraph',
					text: 'If you do not know who invited you or did not expect this, ignore this email. Nothing happens unless you open the link.'
				}
			],
			footer
		};
	},

	'daily-reminder'(data) {
		const count = positiveInteger('dueCount', data.dueCount);
		const minutes = positiveInteger('minutes', data.minutes);
		const link = safeLink('link', data.link);
		const unsubscribe = safeLink('unsubscribeLink', data.unsubscribeLink);
		const unit = minutes === 1 ? 'minute' : 'minutes';
		const what = count === 1 ? '1 check is due' : `${count} checks are due`;
		return {
			subject: `${what}, about ${minutes} ${unit}.`,
			heading: 'Checks are due',
			blocks: [
				{ type: 'paragraph', text: `${what}, about ${minutes} ${unit}.` },
				{ type: 'action', label: 'Open the checks', url: link, fallback: linkFallback },
				{
					type: 'action',
					label: 'Stop these reminders',
					url: unsubscribe,
					fallback: 'To stop these emails, open this link:'
				}
			],
			footer
		};
	},

	'course-processed'(data) {
		const title = cleanName(data.courseTitle) ?? 'your course';
		const link = safeLink('link', data.link);
		const skills = count('skills', data.skills);
		const pages = count('pagesToCheck', data.pagesToCheck);
		const failed = count('failed', data.failed);
		const attention = failed > 0;
		const blocks: Content['blocks'] = [
			{
				type: 'paragraph',
				text: attention
					? `${failed} ${failed === 1 ? 'step' : 'steps'} of the processing of “${title}” did not finish. The rest is done.`
					: `“${title}” has been processed and waits for your review.`
			},
			{
				type: 'paragraph',
				text: `${skills} ${skills === 1 ? 'skill was' : 'skills were'} found. ${pages === 0 ? 'No page needs a second look.' : `${pages} ${pages === 1 ? 'page needs' : 'pages need'} a second look.`}`
			},
			{
				type: 'action',
				label: attention ? 'Open the processing' : 'Review the skills',
				url: link,
				fallback: linkFallback
			}
		];
		return {
			subject: attention
				? `Processing of “${title}” needs your attention`
				: `“${title}” is ready for your review`,
			heading: attention ? 'Processing needs your attention' : 'Your course is ready for review',
			blocks,
			footer
		};
	}
};
