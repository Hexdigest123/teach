import { call, type TestAuth } from './testing.ts';

/**
 * Stands in for the `fetch` of a browser in tests of the code that runs there:
 * a request to /api/auth/... is answered by the handler of the test instance,
 * and the cookies it sets are kept and sent back, as a browser does.
 */
export function createBrowserFetch(t: TestAuth) {
	const cookies = new Map<string, string>();

	function remember(setCookie: string[]) {
		for (const line of setCookie) {
			const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
			const at = pair.indexOf('=');
			const name = pair.slice(0, at);
			const value = pair.slice(at + 1);
			if (value === '' || attributes.includes('Max-Age=0')) cookies.delete(name);
			else cookies.set(name, value);
		}
	}

	async function browserFetch(url: string, init: RequestInit = {}): Promise<Response> {
		const prefix = '/api/auth';
		if (!url.startsWith(prefix)) throw new Error(`Only ${prefix} is answered here: ${url}`);
		const response = await call(t, url.slice(prefix.length), {
			method: init.method === 'POST' ? 'POST' : 'GET',
			body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
			cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
		});
		remember(response.headers.getSetCookie());
		return response;
	}

	return {
		cookies,
		/** Stands in for the global `fetch`. */
		fetch: browserFetch,
		/** Makes the cookies of a `Cookie` header, such as a signed-in person's, the browser's own. */
		useCookieHeader(header: string) {
			cookies.clear();
			for (const pair of header.split('; ')) {
				const at = pair.indexOf('=');
				cookies.set(pair.slice(0, at), pair.slice(at + 1));
			}
		}
	};
}
