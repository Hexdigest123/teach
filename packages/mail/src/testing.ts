/**
 * Reads mail back from Mailpit in tests. Import it from "@teach/mail/testing".
 *
 * An end-to-end test that triggers a message:
 *
 *   const since = new Date();
 *   // ... click "send me a code" for a unique address such as `${randomUUID()}@example.test`
 *   const message = await waitForMessage(address, { since });
 *   const code = extractCode(message);      // six digits on a line of their own
 *   const link = extractLink(message);      // first link in the text part
 *
 * Always use an address that only this test uses and pass `since`, so that
 * messages from an earlier step or another test file are never picked up.
 * Nothing here deletes messages. Mailpit is expected at http://localhost:8025,
 * which `bun run infra:up` and the CI workflow provide.
 */

export { sampleData } from './samples';

const defaultBaseUrl = 'http://localhost:8025';

export interface MailpitOptions {
	/** Where Mailpit's web interface and API listen. */
	baseUrl?: string;
}

export interface WaitOptions extends MailpitOptions {
	/** How long to wait for the message. */
	timeoutMs?: number;
	/** How long to wait between two looks at the mailbox. */
	intervalMs?: number;
	/** Only a message whose subject is this text or matches this expression. */
	subject?: string | RegExp;
	/** Only a message that arrived at or after this moment. */
	since?: Date;
}

export interface ReceivedMessage {
	id: string;
	from: string;
	to: string[];
	cc: string[];
	bcc: string[];
	subject: string;
	/** Line endings are "\n". */
	text: string;
	/** Line endings are "\n". */
	html: string;
	/** The Content-Language header, or null. */
	locale: string | null;
	created: Date;
}

function unexpected(): Error {
	return new Error('Mailpit sent a response in a shape that this helper does not know');
}

function asRecord(value: unknown): Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unexpected();
	return value as Record<string, unknown>;
}

function asString(value: unknown): string {
	if (typeof value !== 'string') throw unexpected();
	return value;
}

function addresses(value: unknown): string[] {
	if (value === null || value === undefined) return [];
	if (!Array.isArray(value)) throw unexpected();
	return value.map((entry: unknown) => asString(asRecord(entry).Address));
}

async function getJson(url: URL): Promise<unknown> {
	let response: Response;
	try {
		response = await fetch(url, { signal: AbortSignal.timeout(5000) });
	} catch (cause) {
		throw new Error(
			`Mailpit is not reachable at ${url.origin}. Start the development stack with "bun run infra:up".`,
			{ cause }
		);
	}
	if (!response.ok) throw new Error(`Mailpit answered ${response.status} for ${url.pathname}`);
	return response.json();
}

function normaliseNewlines(value: string): string {
	return value.replaceAll('\r\n', '\n');
}

interface Summary {
	id: string;
	to: string[];
	subject: string;
	created: Date;
}

async function search(baseUrl: string, recipient: string): Promise<Summary[]> {
	const url = new URL('/api/v1/search', baseUrl);
	url.searchParams.set('query', `to:"${recipient}"`);
	url.searchParams.set('limit', '50');
	const messages = asRecord(await getJson(url)).messages;
	if (!Array.isArray(messages)) throw unexpected();
	return messages.map((entry: unknown) => {
		const summary = asRecord(entry);
		return {
			id: asString(summary.ID),
			to: addresses(summary.To),
			subject: asString(summary.Subject),
			created: new Date(asString(summary.Created))
		};
	});
}

function matches(summary: Summary, recipient: string, options: WaitOptions): boolean {
	// Mailpit's search matches parts of an address; only the exact recipient counts.
	if (!summary.to.some((address) => address.toLowerCase() === recipient)) return false;
	if (options.since !== undefined && summary.created < options.since) return false;
	const { subject } = options;
	if (typeof subject === 'string' && summary.subject !== subject) return false;
	if (subject instanceof RegExp && !subject.test(summary.subject)) return false;
	return true;
}

async function load(baseUrl: string, summary: Summary): Promise<ReceivedMessage> {
	const id = encodeURIComponent(summary.id);
	const message = asRecord(await getJson(new URL(`/api/v1/message/${id}`, baseUrl)));
	const headers = asRecord(await getJson(new URL(`/api/v1/message/${id}/headers`, baseUrl)));
	const language = Object.entries(headers).find(
		([name]) => name.toLowerCase() === 'content-language'
	);
	const languageValue = Array.isArray(language?.[1]) ? (language[1][0] as unknown) : null;
	return {
		id: summary.id,
		from: asString(asRecord(message.From).Address),
		to: addresses(message.To),
		cc: addresses(message.Cc),
		bcc: addresses(message.Bcc),
		subject: asString(message.Subject),
		text: normaliseNewlines(asString(message.Text)),
		html: normaliseNewlines(asString(message.HTML)),
		locale: typeof languageValue === 'string' ? languageValue : null,
		created: summary.created
	};
}

/**
 * Waits until a message to exactly this address is in Mailpit and returns the
 * newest one that fits the options. Rejects when none arrives in time.
 */
export async function waitForMessage(
	to: string,
	options: WaitOptions = {}
): Promise<ReceivedMessage> {
	if (/["\\\p{Cc}]/u.test(to)) throw new Error('to must be a plain email address');
	const { baseUrl = defaultBaseUrl, timeoutMs = 10_000, intervalMs = 100 } = options;
	const recipient = to.toLowerCase();
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const found = (await search(baseUrl, to)).filter((summary) =>
			matches(summary, recipient, options)
		);
		// Mailpit lists the newest first; the sort keeps that order for equal times.
		const newest = found.sort((a, b) => b.created.getTime() - a.created.getTime())[0];
		if (newest !== undefined) return load(baseUrl, newest);
		if (Date.now() >= deadline) {
			throw new Error(`No message to ${to} arrived within ${timeoutMs} ms`);
		}
		await new Promise((resolve) => setTimeout(resolve, intervalMs));
	}
}

/**
 * The sign-in code of a "sign-in-code" message: by default six digits on a line
 * of their own. Pass `pattern`, with one capture group, for another shape.
 */
export function extractCode(
	message: Pick<ReceivedMessage, 'text'>,
	pattern: RegExp = /^(\d{6})$/m
): string {
	const code = pattern.exec(message.text)?.[1];
	if (code === undefined) throw new Error('The message contains no sign-in code');
	return code;
}

/**
 * The first link in the text part, or the first that starts with `startsWith`,
 * for example the site's origin plus "/invitation/".
 */
export function extractLink(
	message: Pick<ReceivedMessage, 'text'>,
	options: { startsWith?: string } = {}
): string {
	const links = message.text.match(/https?:\/\/\S+/g) ?? [];
	const link = links.find((candidate) => candidate.startsWith(options.startsWith ?? ''));
	if (link === undefined) throw new Error('The message contains no matching link');
	return link;
}
