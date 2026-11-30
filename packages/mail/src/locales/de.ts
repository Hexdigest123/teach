import { productName } from '../content';
import type { Copy } from '../content';
import {
	cleanName,
	formatInstant,
	positiveInteger,
	safeAddress,
	safeCode,
	safeLink
} from '../format';

const footer = `Diese E-Mail wurde automatisch von ${productName} versendet.`;
const linkFallback =
	'Funktioniert die Schaltfläche nicht, kopiere diesen Link in die Adresszeile deines Browsers:';
const settingsLabel = 'Einstellungen öffnen';

export const de: Copy = {
	invitation(data) {
		const inviter = cleanName(data.inviterName);
		const link = safeLink('link', data.link);
		const expires = formatInstant('expiresAt', data.expiresAt, 'de', data.timeZone);
		return {
			subject:
				inviter === null
					? `Einladung zu ${productName}`
					: `${inviter} lädt dich zu ${productName} ein`,
			heading: `Einladung zu ${productName}`,
			blocks: [
				{
					type: 'paragraph',
					text:
						inviter === null
							? `Du wurdest zu ${productName} eingeladen.`
							: `${inviter} hat dich zu ${productName} eingeladen.`
				},
				{
					type: 'paragraph',
					text: 'Mit dem Link legst du dein Konto an. Danach richtest du einen Passkey ein, mit dem du dich künftig anmeldest.'
				},
				{ type: 'action', label: 'Einladung annehmen', url: link, fallback: linkFallback },
				{
					type: 'paragraph',
					text: `Der Link ist bis ${expires} gültig und lässt sich nur einmal verwenden.`
				},
				{
					type: 'paragraph',
					text: 'Du kennst die einladende Person nicht oder hast keine Einladung erwartet? Dann ignoriere diese E-Mail. Ohne Klick auf den Link passiert nichts.'
				}
			],
			footer
		};
	},

	'sign-in-code'(data) {
		const code = safeCode(data.code);
		const minutes = positiveInteger('expiresInMinutes', data.expiresInMinutes);
		return {
			subject: `Dein Anmeldecode für ${productName}`,
			heading: 'Dein Anmeldecode',
			blocks: [
				{
					type: 'paragraph',
					text: `Gib diesen Code ein, um dich bei ${productName} anzumelden:`
				},
				{ type: 'code', value: code },
				{
					type: 'paragraph',
					text: `Der Code ist ${minutes} ${minutes === 1 ? 'Minute' : 'Minuten'} gültig.`
				},
				{
					type: 'paragraph',
					text: 'Du hast keinen Code angefordert? Dann ignoriere diese E-Mail. Gib den Code an niemanden weiter.'
				}
			],
			footer
		};
	},

	'new-passkey'(data) {
		const device = cleanName(data.deviceName);
		const when = formatInstant('at', data.at, 'de', data.timeZone);
		const settings = safeLink('settingsLink', data.settingsLink);
		return {
			subject: `Neuer Passkey für dein ${productName}-Konto`,
			heading: 'Neuer Passkey hinzugefügt',
			blocks: [
				{
					type: 'paragraph',
					text:
						device === null
							? `Am ${when} wurde ein Passkey zu deinem Konto hinzugefügt.`
							: `Am ${when} wurde der Passkey „${device}“ zu deinem Konto hinzugefügt.`
				},
				{
					type: 'paragraph',
					text: 'Warst du das, musst du nichts tun. Deine Passkeys und angemeldeten Geräte findest du in den Einstellungen.'
				},
				{ type: 'action', label: settingsLabel, url: settings, fallback: linkFallback },
				{
					type: 'paragraph',
					text: `Warst du das nicht? Entferne den Passkey in den Einstellungen, beende fremde Sitzungen und wende dich an die Administration von ${productName}.`
				}
			],
			footer
		};
	},

	'code-sign-in'(data) {
		const when = formatInstant('at', data.at, 'de', data.timeZone);
		const settings = safeLink('settingsLink', data.settingsLink);
		return {
			subject: `Anmeldung bei ${productName} mit E-Mail-Code`,
			heading: 'Anmeldung mit E-Mail-Code',
			blocks: [
				{
					type: 'paragraph',
					text: `Am ${when} hat sich jemand mit einem E-Mail-Code bei deinem Konto angemeldet.`
				},
				{
					type: 'paragraph',
					text: 'Warst du das, musst du nichts tun. Deine Passkeys und Sitzungen kannst du in den Einstellungen prüfen.'
				},
				{ type: 'action', label: settingsLabel, url: settings, fallback: linkFallback },
				{
					type: 'paragraph',
					text: `Warst du das nicht? Beende fremde Sitzungen in den Einstellungen und wende dich an die Administration von ${productName}.`
				}
			],
			footer
		};
	},

	'email-changed'(data) {
		const oldAddress = safeAddress('oldAddress', data.oldAddress);
		const newAddress = safeAddress('newAddress', data.newAddress);
		const when = formatInstant('at', data.at, 'de', data.timeZone);
		return {
			subject: `Die E-Mail-Adresse deines ${productName}-Kontos wurde geändert`,
			heading: 'E-Mail-Adresse geändert',
			blocks: [
				{
					type: 'paragraph',
					text: `Am ${when} hat die Administration von ${productName} die E-Mail-Adresse deines Kontos von ${oldAddress} auf ${newAddress} geändert.`
				},
				{
					type: 'paragraph',
					text: `Ab jetzt meldest du dich mit der neuen Adresse an, und ${productName} schreibt an sie. Diese Nachricht ging an die alte und an die neue Adresse.`
				},
				{
					type: 'paragraph',
					text: `Hast du diese Änderung nicht erwartet? Dann wende dich sofort an die Administration von ${productName}.`
				}
			],
			footer
		};
	}
};
