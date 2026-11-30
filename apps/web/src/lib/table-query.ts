/**
 * The state of a table lives in the address: search, order, page, size and the
 * filters. This file reads it on the server and writes it for the links and the
 * form of the table, so that a reload, the back button and a shared link all
 * show the same rows. Nothing here knows a database or a component.
 *
 *   ?q=ada&sort=-time&size=50&page=2&action=invitation.create
 *
 * `sort` names a column, with a minus in front for descending. A value that is
 * the default is left out of the address, so the plain address is the default.
 */

export type SortDirection = 'asc' | 'desc';

export const defaultPageSizes = [10, 25, 50, 100] as const;

export interface TableSpec<Sort extends string = string, Filter extends string = string> {
	/** The columns the list can be ordered by. */
	sorts: readonly Sort[];
	defaultSort: { column: Sort; direction: SortDirection };
	/** Each filter reads its value from the address and returns it cleaned, or undefined to drop it. */
	filters?: { [Id in Filter]: (value: string) => string | undefined };
	pageSizes?: readonly number[];
	defaultPageSize?: number;
	/** The longest search text. */
	searchLength?: number;
}

/**
 * What the table component is given: the state as text, ready to be written
 * into links. It is plain data, so a load can return it as it is.
 */
export interface TableView {
	q: string;
	/** The order in use, as in the address: `time` or `-time`. */
	sort: string;
	/** The order when the address names none. */
	defaultSort: string;
	page: number;
	pageSize: number;
	defaultPageSize: number;
	/** The sizes that can be chosen. */
	pageSizes: number[];
	/** Rows on all pages. */
	total: number;
	/** The value of each filter; an empty text for a filter that is off. */
	filters: Record<string, string>;
}

/** The state of a table as a server reads it, before it knows how many rows there are. */
export interface TableState<Sort extends string = string, Filter extends string = string> {
	q: string;
	sort: Sort;
	direction: SortDirection;
	page: number;
	pageSize: number;
	filters: Record<Filter, string>;
	/** The view for the component, with `total` still 0. */
	view: TableView;
}

export const signedSort = (column: string, direction: SortDirection) =>
	direction === 'desc' ? `-${column}` : column;

/** The column and the direction of `time` or `-time`. */
export function parseSort(value: string): { column: string; direction: SortDirection } {
	return value.startsWith('-')
		? { column: value.slice(1), direction: 'desc' }
		: { column: value, direction: 'asc' };
}

function positiveInteger(text: string | null): number | undefined {
	if (text === null || !/^\d{1,9}$/.test(text)) return undefined;
	const value = Number(text);
	return value >= 1 ? value : undefined;
}

/** Reads the state of a table from the address. Whatever is not understood falls back to the default. */
export function readTableState<Sort extends string, Filter extends string>(
	params: { get(name: string): string | null },
	spec: TableSpec<Sort, Filter>
): TableState<Sort, Filter> {
	const pageSizes = [...(spec.pageSizes ?? defaultPageSizes)];
	const defaultPageSize = spec.defaultPageSize ?? pageSizes[0] ?? 25;

	const asked = parseSort(params.get('sort') ?? '');
	const known = spec.sorts.find((column) => column === asked.column);
	const sort = known ?? spec.defaultSort.column;
	// A direction goes with a column that was asked for; a made-up one gets the default order.
	const direction = known === undefined ? spec.defaultSort.direction : asked.direction;

	const size = positiveInteger(params.get('size'));
	const pageSize = size !== undefined && pageSizes.includes(size) ? size : defaultPageSize;

	const filters = {} as Record<Filter, string>;
	for (const id of Object.keys(spec.filters ?? {}) as Filter[]) {
		const read = spec.filters?.[id];
		filters[id] = read?.((params.get(id) ?? '').trim()) ?? '';
	}

	const q = (params.get('q') ?? '').trim().slice(0, spec.searchLength ?? 200);
	const page = positiveInteger(params.get('page')) ?? 1;

	return {
		q,
		sort,
		direction,
		page,
		pageSize,
		filters,
		view: {
			q,
			sort: signedSort(sort, direction),
			defaultSort: signedSort(spec.defaultSort.column, spec.defaultSort.direction),
			page,
			pageSize,
			defaultPageSize,
			pageSizes,
			total: 0,
			filters
		}
	};
}

/** The view once the rows are counted. The page is the one that was really read, which may differ from the one asked for. */
export function finishView(state: { view: TableView }, total: number, page: number): TableView {
	return { ...state.view, total, page };
}

/** A change to the state: only what is named changes. A change of anything but the page goes back to page 1. */
export interface TableChange {
	q?: string;
	sort?: string;
	page?: number;
	pageSize?: number;
	filters?: Record<string, string>;
}

/** The query of the address for a state, without what is the default, and with a leading `?` unless it is empty. */
export function tableQuery(view: TableView, change: TableChange = {}): string {
	const params = new URLSearchParams();
	const q = change.q ?? view.q;
	const sort = change.sort ?? view.sort;
	const pageSize = change.pageSize ?? view.pageSize;
	const filters = { ...view.filters, ...change.filters };
	const keepsPage =
		change.q === undefined &&
		change.sort === undefined &&
		change.pageSize === undefined &&
		change.filters === undefined;
	const page = change.page ?? (keepsPage ? view.page : 1);

	if (q !== '') params.set('q', q);
	for (const [id, value] of Object.entries(filters)) if (value !== '') params.set(id, value);
	if (sort !== view.defaultSort) params.set('sort', sort);
	if (pageSize !== view.defaultPageSize) params.set('size', String(pageSize));
	if (page > 1) params.set('page', String(page));

	const text = params.toString();
	return text === '' ? '' : `?${text}`;
}

/** The address of a state: the path of the page and its query. */
export function tableHref(path: string, view: TableView, change: TableChange = {}): string {
	return `${path}${tableQuery(view, change)}`;
}

/** Whether anything narrows the list: a search or a filter. The order and the size do not. */
export function isNarrowed(view: TableView): boolean {
	return view.q !== '' || Object.values(view.filters).some((value) => value !== '');
}

/** The number of the last page. */
export function lastPage(view: TableView): number {
	return Math.max(1, Math.ceil(view.total / view.pageSize));
}

/** The numbers of the first and the last row on the page, counted from 1; both 0 when there are none. */
export function rowRange(view: TableView, rowsOnPage: number): { from: number; to: number } {
	if (view.total === 0 || rowsOnPage === 0) return { from: 0, to: 0 };
	const from = (view.page - 1) * view.pageSize + 1;
	return { from, to: from + rowsOnPage - 1 };
}

/** The sort to ask for when a column header is pressed: the other direction for the column in use, the first direction for another. */
export function nextSort(view: TableView, column: string, first: SortDirection = 'asc'): string {
	const current = parseSort(view.sort);
	if (current.column !== column) return signedSort(column, first);
	return signedSort(column, current.direction === 'asc' ? 'desc' : 'asc');
}
