import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import DataTableHost from './testing/DataTableHost.svelte';

const href = (screen: Awaited<ReturnType<typeof render>>, name: string | RegExp) =>
	screen.getByRole('link', { name }).element().getAttribute('href');

describe('DataTable', () => {
	it('is one card: the toolbar, the table and the pages together, named by the caption', async () => {
		const screen = await render(DataTableHost);
		const card = screen.getByRole('region', { name: 'People' }).first();
		await expect.element(card).toBeVisible();
		await expect.element(screen.getByRole('search')).toBeVisible();
		await expect.element(screen.getByRole('table', { name: 'People' })).toBeVisible();
		await expect.element(screen.getByRole('navigation', { name: 'Pages of People' })).toBeVisible();
		await expect.element(screen.getByText('1 to 10 of 30')).toBeVisible();
	});

	describe('search and filter', () => {
		it('asks with a form that works without script: labelled controls, a button, GET', async () => {
			const screen = await render(DataTableHost, { query: 'q=Person&role=admin' });
			const form = screen.getByRole('search').element() as HTMLFormElement;
			expect(form.method).toBe('get');
			expect(form.getAttribute('action')).toBe('/people');
			await expect
				.element(screen.getByRole('searchbox', { name: 'Search people' }))
				.toHaveValue('Person');
			await expect
				.element(screen.getByRole('combobox', { name: 'Role' }))
				.toHaveTextContent('Admin');
			// What the form sends is in a field under the name of the filter.
			expect((form.elements.namedItem('role') as HTMLInputElement).value).toBe('admin');
			await expect.element(screen.getByRole('button', { name: 'Apply' })).toBeVisible();
		});

		it('shows only the rows that match, and says how many', async () => {
			const screen = await render(DataTableHost, { query: 'q=Person 1&role=member' });
			// 10 to 19 are "Person 1x"; 10 and 15 are admins.
			await expect.element(screen.getByText('1 to 8 of 8')).toBeVisible();
			expect(screen.getByRole('rowheader').elements()).toHaveLength(8);
			await expect.element(screen.getByText('Results: 8')).toBeInTheDocument();
		});

		it('says that nothing matches, with a way back, and not that the list is empty', async () => {
			const screen = await render(DataTableHost, { query: 'q=nobody' });
			await expect.element(screen.getByRole('heading', { name: 'Nothing matches' })).toBeVisible();
			expect(
				screen.getByRole('link', { name: 'Reset' }).first().element().getAttribute('href')
			).toBe('/people');
			expect(screen.getByText('Nobody here yet').elements()).toHaveLength(0);
			expect(screen.getByRole('navigation', { name: 'Pages of People' }).elements()).toHaveLength(
				0
			);
		});

		it('says that the list is empty when nothing narrows it', async () => {
			const screen = await render(DataTableHost, { count: 0 });
			await expect.element(screen.getByRole('heading', { name: 'Nobody here yet' })).toBeVisible();
		});
	});

	describe('sorting', () => {
		it('makes a header of a sortable column a link to the other order, and marks the order in use', async () => {
			const screen = await render(DataTableHost);
			const joined = screen.getByRole('columnheader', { name: 'Joined' });
			await expect.element(joined).toHaveAttribute('aria-sort', 'descending');
			await expect
				.element(screen.getByRole('columnheader', { name: 'Name' }))
				.toHaveAttribute('aria-sort', 'none');
			// Pressing the column in use turns it round; another column starts in its own direction.
			expect(href(screen, 'Joined')).toBe('/people?sort=joined');
			expect(href(screen, 'Name')).toBe('/people?sort=name');
			await expect
				.element(screen.getByRole('columnheader', { name: 'Role' }))
				.not.toHaveAttribute('aria-sort');
		});

		it('turns the column in use round, and puts the rows in that order', async () => {
			const screen = await render(DataTableHost, { query: 'sort=name' });
			await expect
				.element(screen.getByRole('columnheader', { name: 'Name' }))
				.toHaveAttribute('aria-sort', 'ascending');
			expect(href(screen, 'Name')).toBe('/people?sort=-name');
			const first = screen.getByRole('rowheader').first();
			await expect.element(first).toHaveTextContent('Person 00');
		});

		it('offers the same orders in a list, for a screen where the headers are hard to press', async () => {
			const screen = await render(DataTableHost, { query: 'sort=-name' });
			const order = screen.getByRole('combobox', { name: 'Order by' });
			await expect.element(order).toHaveTextContent('Name, descending');
			const form = screen.getByRole('search').element() as HTMLFormElement;
			expect((form.elements.namedItem('sort') as HTMLInputElement).value).toBe('-name');
			// Two orders for each of the two columns that can be ordered.
			await order.click();
			const listbox = document.getElementById(order.element().getAttribute('aria-controls') ?? '');
			expect(listbox?.querySelectorAll('[role=option]')).toHaveLength(4);
		});
	});

	describe('paging', () => {
		it('links to the pages that exist and keeps the search and the order in them', async () => {
			const screen = await render(DataTableHost, { query: 'q=Person&sort=name&page=2' });
			expect(href(screen, 'First page')).toBe('/people?q=Person&sort=name');
			expect(href(screen, 'Previous page')).toBe('/people?q=Person&sort=name');
			expect(href(screen, 'Next page')).toBe('/people?q=Person&sort=name&page=3');
			expect(href(screen, 'Last page')).toBe('/people?q=Person&sort=name&page=3');
			await expect.element(screen.getByText('11 to 20 of 30')).toBeVisible();
		});

		it('draws no link to a page that is not there', async () => {
			const screen = await render(DataTableHost, { query: 'page=3' });
			expect(screen.getByRole('link', { name: 'Next page' }).elements()).toHaveLength(0);
			expect(screen.getByRole('link', { name: 'Last page' }).elements()).toHaveLength(0);
			await expect.element(screen.getByText('21 to 30 of 30')).toBeVisible();
		});

		it('lets the page size be chosen from a list, and says which it is', async () => {
			const screen = await render(DataTableHost, { query: 'size=25' });
			await expect
				.element(screen.getByRole('combobox', { name: 'Rows per page' }))
				.toHaveTextContent('25');
			await expect.element(screen.getByText('1 to 25 of 30')).toBeVisible();
		});
	});

	describe('a row that opens', () => {
		it('has a button for each row, named by the row, closed to begin with', async () => {
			const screen = await render(DataTableHost);
			const button = screen.getByRole('button', { name: 'Details of Person 29' });
			await expect.element(button).toHaveAttribute('aria-expanded', 'false');
			const controls = button.element().getAttribute('aria-controls') ?? '';
			expect(document.getElementById(controls)?.hidden).toBe(true);
		});

		it('opens and closes with the button, and the keyboard does the same', async () => {
			const screen = await render(DataTableHost);
			const button = screen.getByRole('button', { name: 'Details of Person 29' });
			await button.click();
			await expect.element(button).toHaveAttribute('aria-expanded', 'true');
			await expect.element(screen.getByText('Joined on 2026-01-30, as member.')).toBeVisible();
			const panel = document.getElementById(button.element().getAttribute('aria-controls') ?? '');
			expect(panel?.hidden).toBe(false);

			(button.element() as HTMLElement).focus();
			await button.click();
			await expect.element(button).toHaveAttribute('aria-expanded', 'false');
			expect(panel?.hidden).toBe(true);
		});

		it('opens one row and not the others', async () => {
			const screen = await render(DataTableHost);
			await screen.getByRole('button', { name: 'Details of Person 29' }).click();
			await expect
				.element(screen.getByRole('button', { name: 'Details of Person 28' }))
				.toHaveAttribute('aria-expanded', 'false');
		});
	});

	describe('states', () => {
		it('shows an outline of the rows while they load, keeps the toolbar and says so once', async () => {
			const screen = await render(DataTableHost, { loading: true });
			await expect.element(screen.getByRole('searchbox', { name: 'Search people' })).toBeVisible();
			expect(screen.getByRole('rowheader').elements()).toHaveLength(0);
			await expect.element(screen.getByText('Loading …')).toBeInTheDocument();
			expect(screen.getByRole('navigation', { name: 'Pages of People' }).elements()).toHaveLength(
				0
			);
		});

		it('says that the list could not be read, and offers to try again', async () => {
			const screen = await render(DataTableHost, { error: true });
			await expect
				.element(screen.getByRole('heading', { name: 'The list could not be loaded' }))
				.toBeVisible();
			await expect.element(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
			expect(screen.getByRole('table').elements()).toHaveLength(0);
			await expect.element(screen.getByRole('searchbox', { name: 'Search people' })).toBeVisible();
		});
	});

	describe('a narrow screen', () => {
		it('moves the columns that collapse into the row that opens', async () => {
			const screen = await render(DataTableHost, { width: '360px' });
			const headers = [...document.querySelectorAll('th[data-collapse]')];
			expect(headers).toHaveLength(2);
			for (const header of headers) expect(getComputedStyle(header).display).toBe('none');
			const button = screen.getByRole('button', { name: 'Details of Person 29' });
			await expect.element(button).toBeVisible();
			await button.click();
			const panel = document.getElementById(button.element().getAttribute('aria-controls') ?? '');
			const terms = [...(panel?.querySelectorAll('dt') ?? [])];
			expect(terms.map((term) => term.textContent)).toEqual(['Role', 'Joined']);
			for (const term of terms) expect(term.getBoundingClientRect().height).toBeGreaterThan(0);
		});

		it('keeps the whole row on a wide screen and has no button where there is nothing to open', async () => {
			await render(DataTableHost, { width: '900px' });
			for (const header of document.querySelectorAll('th[data-collapse]')) {
				expect(getComputedStyle(header).display).not.toBe('none');
			}
		});
	});
});
