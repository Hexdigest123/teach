import { createRawSnippet } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import Card from './Card.svelte';
import Chip from './Chip.svelte';
import Disclosure from './Disclosure.svelte';
import EmptyState from './EmptyState.svelte';
import Link from './Link.svelte';
import Skeleton from './Skeleton.svelte';

/** A snippet of markup. The one element that a raw snippet must be is added around plain text. */
const raw = (html: string) =>
	createRawSnippet(() => ({
		render: () => (html.startsWith('<') ? html : `<span>${html}</span>`)
	}));

describe('EmptyState', () => {
	it('says what belongs here, in a heading, with a sentence and one action', async () => {
		const screen = await render(EmptyState, {
			title: 'No invitations yet',
			text: 'Invite someone to begin.',
			icon: 'mail',
			action: raw('<button type="button">Invite</button>')
		});
		await expect
			.element(screen.getByRole('heading', { level: 2, name: 'No invitations yet' }))
			.toBeVisible();
		await expect.element(screen.getByText('Invite someone to begin.')).toBeVisible();
		await expect.element(screen.getByRole('button', { name: 'Invite' })).toBeVisible();
	});

	it('takes the level of its heading from where it sits', async () => {
		const screen = await render(EmptyState, { title: 'Nothing', headingLevel: 3 });
		await expect.element(screen.getByRole('heading', { level: 3, name: 'Nothing' })).toBeVisible();
	});

	it('keeps a place for an illustration, and hides it from assistive technology', async () => {
		const screen = await render(EmptyState, {
			title: 'Nothing',
			illustration: raw('<svg viewBox="0 0 10 10" data-testid="mascot"></svg>')
		});
		const picture = screen.container.querySelector('.picture')!;
		expect(picture.getAttribute('aria-hidden')).toBe('true');
		expect(picture.querySelector('[data-testid="mascot"]')).not.toBeNull();
		// With an illustration there is no icon as well.
		expect(screen.container.querySelector('.glyph')).toBeNull();
	});

	it('works with a title alone', async () => {
		const screen = await render(EmptyState, { title: 'Nothing' });
		await expect.element(screen.getByRole('heading', { name: 'Nothing' })).toBeVisible();
		expect(screen.container.querySelectorAll('p').length).toBe(0);
	});
});

describe('EmptyState, compact', () => {
	it('has less room around it than the regular one, for use inside a card', async () => {
		const regular = await render(EmptyState, { title: 'Nothing' });
		const compact = await render(EmptyState, { title: 'Nothing', compact: true });
		const padding = (screen: typeof regular) =>
			parseFloat(getComputedStyle(screen.container.querySelector('.empty')!).paddingTop);
		expect(padding(compact)).toBeLessThan(padding(regular));
	});
});

describe('Skeleton', () => {
	it('is an outline only: hidden from assistive technology', async () => {
		const screen = await render(Skeleton, { width: '50%' });
		const outline = screen.container.querySelector('.skeleton') as HTMLElement;
		expect(outline.getAttribute('aria-hidden')).toBe('true');
		expect(outline.style.width).toBe('50%');
	});

	it.each(['line', 'block', 'circle'] as const)('has a %s shape', async (variant) => {
		const screen = await render(Skeleton, { variant });
		const box = screen.container.querySelector('.skeleton')!.getBoundingClientRect();
		expect(box.height).toBeGreaterThan(0);
		if (variant === 'circle') expect(box.width).toBe(box.height);
	});
});

describe('Link', () => {
	it('is a plain link to an address in the app', async () => {
		const screen = await render(Link, { href: '/admin/audit', children: raw('Audit log') });
		const link = screen.getByRole('link', { name: 'Audit log' });
		await expect.element(link).toHaveAttribute('href', '/admin/audit');
		await expect.element(link).not.toHaveAttribute('target');
	});

	it('opens an external address in a new tab, without the opener, and says so', async () => {
		const screen = await render(Link, {
			href: 'https://example.test/help',
			external: true,
			externalLabel: 'opens in a new tab',
			children: raw('Help')
		});
		const link = screen.getByRole('link', { name: 'Help opens in a new tab' });
		await expect.element(link).toHaveAttribute('target', '_blank');
		await expect.element(link).toHaveAttribute('rel', 'noopener noreferrer');
	});

	it('keeps the attributes of an anchor, such as aria-current and rel', async () => {
		const screen = await render(Link, {
			href: '/next',
			rel: 'next',
			'aria-current': 'page',
			children: raw('Next')
		});
		const link = screen.getByRole('link', { name: 'Next' });
		await expect.element(link).toHaveAttribute('rel', 'next');
		await expect.element(link).toHaveAttribute('aria-current', 'page');
	});

	it('has a target of 32 px when it stands on a line of its own', async () => {
		const screen = await render(Link, { href: '/x', children: raw('Reset filters') });
		const box = screen.getByRole('link').element().getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(32);
	});

	it.each([
		['dense', 32, 40],
		['regular', 44, 52]
	] as const)(
		'has a target of the %s size on a phone: between %d and %d px high',
		async (size, least, most) => {
			await page.viewport(360, 740);
			const screen = await render(Link, {
				href: '/sign-in',
				variant: 'standalone',
				size,
				children: raw('Go to sign-in')
			});
			const box = screen.getByRole('link').element().getBoundingClientRect();
			expect(box.height).toBeGreaterThanOrEqual(least);
			expect(box.height).toBeLessThan(most);
		}
	);

	it('is dense unless it is told otherwise, so that admin screens keep their rows', async () => {
		const screen = await render(Link, { href: '/x', children: raw('Reset filters') });
		expect(screen.getByRole('link').element().getBoundingClientRect().height).toBeLessThan(40);
	});

	it('does not change the height of a link in running text', async () => {
		const screen = await render(Link, {
			href: '/x',
			variant: 'inline',
			size: 'regular',
			children: raw('a link')
		});
		expect(screen.getByRole('link').element().getBoundingClientRect().height).toBeLessThan(32);
	});
});

describe('Disclosure', () => {
	it('opens and closes with the keyboard and says whether it is open', async () => {
		const screen = await render(Disclosure, {
			summary: 'Technical details',
			children: raw('<p>Status 500</p>')
		});
		const details = screen.container.querySelector('details')!;
		const summary = screen.getByText('Technical details');
		expect(details.open).toBe(false);
		await expect.element(screen.getByText('Status 500')).not.toBeVisible();
		(summary.element().closest('summary') as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		expect(details.open).toBe(true);
		await expect.element(screen.getByText('Status 500')).toBeVisible();
		await userEvent.keyboard('{Enter}');
		expect(details.open).toBe(false);
	});

	it('can start open', async () => {
		const screen = await render(Disclosure, {
			summary: 'Details',
			open: true,
			children: raw('<p>Shown</p>')
		});
		await expect.element(screen.getByText('Shown')).toBeVisible();
	});
});

describe('Card', () => {
	it('is a div unless it is told to be a part of the page', async () => {
		const plain = await render(Card, { children: raw('Content') });
		expect(plain.container.querySelector('.card')?.tagName).toBe('DIV');
		const part = await render(Card, { as: 'section', 'aria-label': 'Part', children: raw('x') });
		await expect.element(part.getByRole('region', { name: 'Part' })).toBeVisible();
	});

	it('can leave out its padding, so that a table reaches the border', async () => {
		const padded = await render(Card, { children: raw('x') });
		const flush = await render(Card, { padding: 'none', children: raw('x') });
		expect(getComputedStyle(padded.container.querySelector('.card')!).paddingTop).toBe('20px');
		expect(getComputedStyle(flush.container.querySelector('.card')!).paddingTop).toBe('0px');
	});

	it('keeps its class and its attributes', async () => {
		const screen = await render(Card, { class: 'mt-4', 'data-x': '1', children: raw('x') });
		const card = screen.container.querySelector('.card')!;
		expect(card.classList.contains('mt-4')).toBe(true);
		expect(card.getAttribute('data-x')).toBe('1');
	});
});

describe('Chip', () => {
	it('takes an icon before its text', async () => {
		const screen = await render(Chip, { icon: 'check', children: raw('Done') });
		const chip = screen.container.querySelector('.chip')!;
		expect(chip.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		expect(chip.textContent?.trim()).toBe('Done');
	});

	it('is neutral without a tone, and coloured with one', async () => {
		const neutral = await render(Chip, { children: raw('Neutral') });
		const accent = await render(Chip, { tone: 'accent', children: raw('Open') });
		const fill = (screen: typeof neutral) =>
			getComputedStyle(screen.container.querySelector('.chip')!).backgroundColor;
		expect(fill(neutral)).not.toBe(fill(accent));
	});

	it('forwards attributes such as a title', async () => {
		const screen = await render(Chip, { title: 'Open invitation', children: raw('Open') });
		expect(screen.container.querySelector('.chip')?.getAttribute('title')).toBe('Open invitation');
	});
});
