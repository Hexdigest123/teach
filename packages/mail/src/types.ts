export type MailLocale = 'de' | 'en';

export type MessageKind =
	| 'invitation'
	| 'sign-in-code'
	| 'new-passkey'
	| 'code-sign-in'
	| 'email-changed'
	| 'course-invitation'
	| 'daily-reminder'
	| 'course-processed';

/** What each message needs. `timeZone` is an IANA name and defaults to UTC. */
export interface MessageData {
	invitation: { inviterName: string | null; link: string; expiresAt: Date; timeZone?: string };
	'sign-in-code': { code: string; expiresInMinutes: number };
	'new-passkey': { deviceName: string | null; at: Date; timeZone?: string; settingsLink: string };
	'code-sign-in': { at: Date; timeZone?: string; settingsLink: string };
	/** Goes to the old address and to the new one; `at` is the moment of the change. */
	'email-changed': { oldAddress: string; newAddress: string; at: Date; timeZone?: string };
	/** An owner invites a person who has an account into a course. `role` is what they become. */
	'course-invitation': {
		inviterName: string | null;
		courseTitle: string;
		role: 'editor' | 'learner';
		link: string;
		expiresAt: Date;
		timeZone?: string;
	};
	/**
	 * What is due and how long it takes, nothing else: no streak, no loss. `unsubscribeLink` is
	 * also sent as the List-Unsubscribe header.
	 */
	'daily-reminder': { dueCount: number; minutes: number; link: string; unsubscribeLink: string };
	/**
	 * A course has been through the pipeline. `failed` counts the steps that gave up, which makes
	 * the message one that asks for attention; `pagesToCheck` the pages the parse was unsure of.
	 */
	'course-processed': {
		courseTitle: string;
		link: string;
		skills: number;
		pagesToCheck: number;
		failed: number;
	};
}

export interface RenderedMessage {
	subject: string;
	text: string;
	html: string;
}

/** The caller reads these from SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS and MAIL_FROM. */
export interface MailConfig {
	host: string;
	port: number;
	/** True for implicit TLS (port 465). False upgrades with STARTTLS where the server offers it. */
	secure: boolean;
	user?: string;
	pass?: string;
	/** The sender address, without a display name. */
	from: string;
}

export interface MailMessage<K extends MessageKind = MessageKind> {
	to: string;
	kind: K;
	locale: MailLocale;
	data: MessageData[K];
}

export interface Mailer {
	/** Resolves when the server has accepted the message. */
	send<K extends MessageKind>(message: MailMessage<K>): Promise<void>;
	/** Connects and, where credentials are set, logs in. Rejects if the server is unusable. */
	verify(): Promise<void>;
	close(): void;
}
