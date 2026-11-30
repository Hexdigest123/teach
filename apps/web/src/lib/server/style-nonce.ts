import { withHeaders } from './response-headers.ts';

/**
 * A style element that a script makes is allowed by the content security policy only with the
 * nonce of the response. CodeMirror makes one: it writes its rules into a style element, which
 * is the one inline style of the app that is not known when the page is built. A new nonce is
 * made for every response and written into the page in a meta tag, from where the editor reads
 * it. Style sheets stay files, and style attributes stay as they are.
 */
export function createStyleNonce(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return btoa(String.fromCharCode(...bytes));
}

/**
 * The policy with `style-src-elem` made to allow the nonce, next to what `style-src` allows
 * already. A policy without `style-src` is as it was, and so is one that allows inline styles
 * as the development server does: a nonce there would make the browser ignore that.
 */
export function allowStyleElements(policy: string, nonce: string): string {
	const directives = policy.split(';').map((part) => part.trim());
	const valuesOf = (name: string) => {
		const found = directives.find((part) => part.split(/\s+/)[0] === name);
		return found === undefined ? undefined : found.split(/\s+/).slice(1);
	};
	const styles = valuesOf('style-src');
	if (styles === undefined) return policy;
	const elements = valuesOf('style-src-elem') ?? styles;
	if (elements.includes("'unsafe-inline'")) return policy;
	const next = `style-src-elem ${[...elements, `'nonce-${nonce}'`].join(' ')}`;
	const rest = directives.filter(
		(part) => part !== '' && part.split(/\s+/)[0] !== 'style-src-elem'
	);
	return [...rest, next].join('; ');
}

/** The response with the nonce allowed in its policy, if it has one. */
export function withStyleNonce(response: Response, nonce: string): Response {
	const policy = response.headers.get('content-security-policy');
	if (policy === null) return response;
	return withHeaders(response, {
		'content-security-policy': allowStyleElements(policy, nonce)
	});
}
