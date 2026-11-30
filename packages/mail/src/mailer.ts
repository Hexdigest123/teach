import { renderMessage } from './render';
import { createSmtpTransport } from './transport';
import type { MailConfig, Mailer, MessageData } from './types';

/**
 * Renders and sends. Throws a MailError for a configuration or message that is
 * refused before any connection is made; SMTP failures reject from `send`.
 */
export function createMailer(config: MailConfig): Mailer {
	const transport = createSmtpTransport(config);
	return {
		async send(message) {
			const rendered = renderMessage(message.kind, message.locale, message.data);
			await transport.send({
				...rendered,
				to: message.to,
				locale: message.locale,
				...(message.kind === 'daily-reminder'
					? { unsubscribeUrl: (message.data as MessageData['daily-reminder']).unsubscribeLink }
					: {})
			});
		},
		verify: () => transport.verify(),
		close: () => transport.close()
	};
}
