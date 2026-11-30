import { parseEnv } from '@teach/config';
import { createMailer, type Mailer } from '@teach/mail';

let mailer: Mailer | undefined;

/** The mailer of the worker at the SMTP settings of the environment, made when first needed. */
export function workerMailer(): Mailer {
	if (mailer) return mailer;
	const env = parseEnv(process.env, [
		'SMTP_HOST',
		'SMTP_PORT',
		'SMTP_SECURE',
		'SMTP_USER',
		'SMTP_PASS',
		'MAIL_FROM'
	]);
	mailer = createMailer({
		host: env.SMTP_HOST,
		port: env.SMTP_PORT,
		secure: env.SMTP_SECURE,
		user: env.SMTP_USER,
		pass: env.SMTP_PASS,
		from: env.MAIL_FROM
	});
	return mailer;
}
