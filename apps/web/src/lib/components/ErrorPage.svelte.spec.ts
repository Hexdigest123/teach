import { render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '#lib/paraglide/runtime.js';
import ErrorPage from './ErrorPage.svelte';

type Row = [status: number, title: string, action: string, role: 'link' | 'button'];

const german: Row[] = [
	[401, 'Bitte melde dich an', 'Anmelden', 'link'],
	[403, 'Kein Zugriff', 'Zur Startseite', 'link'],
	[404, 'Seite nicht gefunden', 'Zur Startseite', 'link'],
	[429, 'Zu viele Anfragen', 'Neu laden', 'button'],
	[500, 'Das hat nicht geklappt', 'Neu laden', 'button'],
	[503, 'Gerade nicht erreichbar', 'Neu laden', 'button'],
	[418, 'Das hat nicht geklappt', 'Neu laden', 'button']
];

const english: Row[] = [
	[401, 'Sign in to continue', 'Sign in', 'link'],
	[403, 'No access', 'Go to the start page', 'link'],
	[404, 'Page not found', 'Go to the start page', 'link'],
	[429, 'Too many requests', 'Reload', 'button'],
	[500, 'That did not work', 'Reload', 'button'],
	[503, 'Not available right now', 'Reload', 'button'],
	[418, 'That did not work', 'Reload', 'button']
];

// The browser of the test asks for English; the base language of the app is German.
beforeEach(() => setLocale('de', { reload: false }));
afterEach(() => setLocale('de', { reload: false }));

describe('ErrorPage', () => {
	it.each(german)(
		'says what %d means in German and offers one action',
		async (status, title, action, role) => {
			const screen = await render(ErrorPage, { status });
			await expect.element(screen.getByRole('heading', { level: 1, name: title })).toBeVisible();
			await expect.element(screen.getByRole(role, { name: action })).toBeVisible();
			expect(document.title).toBe(`${title} · teach`);
		}
	);

	it.each(english)(
		'says what %d means in English and offers one action',
		async (status, title, action, role) => {
			await setLocale('en', { reload: false });
			const screen = await render(ErrorPage, { status });
			await expect.element(screen.getByRole('heading', { level: 1, name: title })).toBeVisible();
			await expect.element(screen.getByRole(role, { name: action })).toBeVisible();
		}
	);

	it('is announced as an alert', async () => {
		const screen = await render(ErrorPage, { status: 404 });
		await expect.element(screen.getByRole('alert')).toBeVisible();
	});

	it('leads a signed-out person back to the place they asked for after signing in', async () => {
		const screen = await render(ErrorPage, { status: 401, returnTo: '/admin/audit?page=2' });
		const link = screen.getByRole('link', { name: 'Anmelden' });
		expect(link.element().getAttribute('href')).toBe(
			'/sign-in?redirectTo=%2Fadmin%2Faudit%3Fpage%3D2'
		);
	});

	it.each(['//evil.example/x', 'https://evil.example/', 'admin', ''])(
		'does not lead sign-in back to %j',
		async (returnTo) => {
			const screen = await render(ErrorPage, { status: 401, returnTo });
			const link = screen.getByRole('link', { name: 'Anmelden' });
			expect(link.element().getAttribute('href')).toBe('/sign-in');
		}
	);

	it('links to the start page', async () => {
		const screen = await render(ErrorPage, { status: 403 });
		const link = screen.getByRole('link', { name: 'Zur Startseite' });
		expect(link.element().getAttribute('href')).toBe('/');
	});

	it('shows the status under the technical details, and the message only when it is passed', async () => {
		const plain = await render(ErrorPage, { status: 403 });
		await plain.getByText('Technische Details').click();
		await expect.element(plain.getByText('Status 403', { exact: true })).toBeVisible();
		expect(plain.container.textContent).not.toContain('Only admins may do this');
		await plain.unmount();

		const detailed = await render(ErrorPage, { status: 403, message: 'Only admins may do this' });
		await detailed.getByText('Technische Details').click();
		await expect.element(detailed.getByText('Status 403: Only admins may do this')).toBeVisible();
	});

	it('takes the dense size of the admin screens', async () => {
		const screen = await render(ErrorPage, { status: 500, size: 'dense' });
		expect(
			screen.getByRole('button', { name: 'Neu laden' }).element().getAttribute('data-size')
		).toBe('dense');
	});
});
