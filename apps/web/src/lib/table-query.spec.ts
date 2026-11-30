import { describe, expect, it } from 'vitest';
import {
	finishView,
	isNarrowed,
	lastPage,
	nextSort,
	readTableState,
	rowRange,
	tableHref,
	type TableSpec
} from './table-query.ts';

const spec = {
	sorts: ['time', 'actor', 'action'],
	defaultSort: { column: 'time', direction: 'desc' },
	defaultPageSize: 25,
	pageSizes: [10, 25, 50],
	filters: {
		action: (value: string) => (value === '' ? undefined : value),
		from: (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined)
	}
} as const satisfies TableSpec<'time' | 'actor' | 'action', 'action' | 'from'>;

const read = (query: string) => readTableState(new URLSearchParams(query), spec);

describe('reading the state of a table from the address', () => {
	it('gives the defaults for the plain address', () => {
		const state = read('');
		expect(state).toMatchObject({ q: '', sort: 'time', direction: 'desc', page: 1, pageSize: 25 });
		expect(state.view.sort).toBe('-time');
		expect(state.view.defaultSort).toBe('-time');
	});

	it('reads the sort, with a minus for descending', () => {
		expect(read('sort=actor')).toMatchObject({ sort: 'actor', direction: 'asc' });
		expect(read('sort=-action')).toMatchObject({ sort: 'action', direction: 'desc' });
	});

	it('ignores a column that is not in the list, with its direction', () => {
		expect(read('sort=password')).toMatchObject({ sort: 'time', direction: 'desc' });
		expect(read('sort=-password')).toMatchObject({ sort: 'time', direction: 'desc' });
		expect(read("sort=time';drop")).toMatchObject({ sort: 'time', direction: 'desc' });
	});

	it('takes only a page size from the list and only a page that is a positive number', () => {
		expect(read('size=50').pageSize).toBe(50);
		expect(read('size=51').pageSize).toBe(25);
		expect(read('size=-5').pageSize).toBe(25);
		expect(read('page=3').page).toBe(3);
		for (const bad of ['0', '-1', 'abc', '1.5', '99999999999999']) {
			expect(read(`page=${bad}`).page).toBe(1);
		}
	});

	it('trims and cuts the search, and cleans each filter by its own rule', () => {
		expect(read('q=%20%20ada%20').q).toBe('ada');
		expect(
			readTableState(new URLSearchParams(`q=${'x'.repeat(500)}`), { ...spec, searchLength: 20 }).q
		).toHaveLength(20);
		expect(read('from=2026-03-01&action=a.b').filters).toEqual({
			action: 'a.b',
			from: '2026-03-01'
		});
		expect(read('from=yesterday').filters.from).toBe('');
	});
});

describe('writing the address of a state', () => {
	const view = finishView(read('q=ada&sort=actor&size=50&page=3&action=x'), 240, 3);

	it('leaves out what is the default', () => {
		const plain = finishView(read(''), 10, 1);
		expect(tableHref('/admin/audit', plain)).toBe('/admin/audit');
		expect(tableHref('/admin/audit', plain, { sort: '-time', pageSize: 25, page: 1 })).toBe(
			'/admin/audit'
		);
	});

	it('keeps the state and changes only what is named', () => {
		expect(tableHref('/a', view, { page: 4 })).toBe('/a?q=ada&action=x&sort=actor&size=50&page=4');
		expect(tableHref('/a', view, { page: 1 })).toBe('/a?q=ada&action=x&sort=actor&size=50');
	});

	it('goes back to the first page when anything but the page changes', () => {
		expect(tableHref('/a', view, { sort: 'action' })).toBe('/a?q=ada&action=x&sort=action&size=50');
		expect(tableHref('/a', view, { q: 'bob' })).toContain('q=bob');
		expect(tableHref('/a', view, { q: 'bob' })).not.toContain('page=');
		expect(tableHref('/a', view, { filters: { action: '' } })).not.toContain('action=');
		expect(tableHref('/a', view, { pageSize: 10 })).not.toContain('page=');
	});

	it('encodes what is searched for', () => {
		const searched = finishView(read(''), 0, 1);
		expect(tableHref('/a', searched, { q: 'a&b=c d' })).toBe('/a?q=a%26b%3Dc+d');
	});
});

describe('what the table says about itself', () => {
	it('knows when the list is narrowed: by a search or a filter, not by order or size', () => {
		expect(isNarrowed(read('').view)).toBe(false);
		expect(isNarrowed(read('sort=actor&size=50').view)).toBe(false);
		expect(isNarrowed(read('q=a').view)).toBe(true);
		expect(isNarrowed(read('action=x').view)).toBe(true);
	});

	it('counts pages and rows', () => {
		const view = finishView(read('size=10&page=3'), 134, 3);
		expect(lastPage(view)).toBe(14);
		expect(rowRange(view, 10)).toEqual({ from: 21, to: 30 });
		expect(rowRange(finishView(read(''), 0, 1), 0)).toEqual({ from: 0, to: 0 });
		expect(lastPage(finishView(read(''), 0, 1))).toBe(1);
	});

	it('turns a header into the next order: the other direction for the column in use', () => {
		const view = read('').view;
		expect(nextSort(view, 'time')).toBe('time');
		expect(nextSort(view, 'actor')).toBe('actor');
		expect(nextSort(view, 'actor', 'desc')).toBe('-actor');
		expect(nextSort(read('sort=actor').view, 'actor')).toBe('-actor');
		expect(nextSort(read('sort=-actor').view, 'actor')).toBe('actor');
	});
});
