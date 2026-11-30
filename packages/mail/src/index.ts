export { createMailer } from './mailer';
export { renderMessage } from './render';
export { MailError } from './validate';
export type { MailErrorReason } from './validate';
export type {
	MailConfig,
	MailLocale,
	MailMessage,
	Mailer,
	MessageData,
	MessageKind,
	RenderedMessage
} from './types';
export { signUnsubscribeToken, unsubscribeKey, verifyUnsubscribeToken } from './unsubscribe';
