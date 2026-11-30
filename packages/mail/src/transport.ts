import { createTransport } from 'nodemailer';
import type { MailConfig, MailLocale, RenderedMessage } from './types';
import { safeLink } from './format';
import { MailError, assertHeaderValue, hasControlCharacter, parseAddress } from './validate';

export interface OutgoingMail extends RenderedMessage {
	to: string;
	locale: MailLocale;
	/** A link that ends the mails of this kind: sent as the List-Unsubscribe header. No one-click post: it comes without an Origin header, which the web app refuses. */
	unsubscribeUrl?: string;
}

export interface SmtpTransport {
	send(mail: OutgoingMail): Promise<void>;
	verify(): Promise<void>;
	close(): void;
}

const locales: readonly string[] = ['de', 'en'] satisfies MailLocale[];

// Sign-in codes are sent from the web request, so a dead server must fail fast.
const connectionTimeout = 10_000;
const greetingTimeout = 10_000;
const socketTimeout = 30_000;

/**
 * One SMTP code path for Mailpit and Lettermint. `secure` selects implicit TLS;
 * otherwise Nodemailer upgrades with STARTTLS when the server offers it.
 * Certificates are always verified. When credentials are set, a connection that
 * cannot be encrypted is refused instead of sending them in the clear.
 *
 * Every value that becomes part of a header is checked before a connection is made.
 */
export function createSmtpTransport(config: MailConfig): SmtpTransport {
	const from = parseAddress('from', config.from);
	if (config.host === '' || /\s/.test(config.host) || hasControlCharacter(config.host)) {
		throw new MailError('invalid-config', 'host is not a valid host name');
	}
	if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
		throw new MailError('invalid-config', 'port is not a valid port number');
	}
	const user = config.user === '' ? undefined : config.user;
	const pass = config.pass === '' ? undefined : config.pass;
	if ((user === undefined) !== (pass === undefined)) {
		throw new MailError('invalid-config', 'user and pass are set together or not at all');
	}

	const transporter = createTransport({
		host: config.host,
		port: config.port,
		secure: config.secure,
		requireTLS: user !== undefined && !config.secure,
		auth: user !== undefined && pass !== undefined ? { user, pass } : undefined,
		connectionTimeout,
		greetingTimeout,
		socketTimeout,
		// The templates never attach or embed anything, so no message may make
		// Nodemailer read a file or fetch a URL.
		disableFileAccess: true,
		disableUrlAccess: true
	});

	return {
		async send(mail) {
			const to = parseAddress('to', mail.to);
			assertHeaderValue('subject', mail.subject);
			if (!locales.includes(mail.locale)) {
				throw new MailError('invalid-header', 'locale is not supported');
			}
			await transporter.sendMail({
				from,
				to,
				subject: mail.subject,
				text: mail.text,
				html: mail.html,
				headers: {
					'Content-Language': mail.locale,
					...(mail.unsubscribeUrl === undefined
						? {}
						: {
								'List-Unsubscribe': `<${safeLink('unsubscribeUrl', mail.unsubscribeUrl)}>`
							})
				},
				envelope: { from, to }
			});
		},
		async verify() {
			await transporter.verify();
		},
		close() {
			transporter.close();
		}
	};
}
