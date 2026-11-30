/** What a table of the app asks of a list query: the same four things for every list. */
export interface TableRequest<Sort extends string> {
	/** Free text; what it is looked for in is each query's own choice. */
	search?: string;
	/** The column to order by. A column the query does not know is ignored. */
	sort?: Sort;
	direction?: 'asc' | 'desc';
	/** Counted from 1. A page past the last one gives the last page. */
	page?: number;
	/** Defaults to 25. At most 200. */
	pageSize?: number;
}

/** One page of a list, with how many rows there are in all and which page this is. */
export interface TablePage<Item> {
	items: Item[];
	/** The rows that match, on all pages. */
	total: number;
	/** The page that was read: the one asked for, kept between the first and the last. */
	page: number;
	pageSize: number;
}

export const DEFAULT_TABLE_PAGE_SIZE = 25;
export const MAX_TABLE_PAGE_SIZE = 200;

/** The page and the offset to read for a number of rows, with a page that does not exist moved to the nearest one. */
export function placePage(
	request: Pick<TableRequest<string>, 'page' | 'pageSize'>,
	total: number
): { page: number; pageSize: number; offset: number } {
	const size = Math.trunc(request.pageSize ?? DEFAULT_TABLE_PAGE_SIZE);
	const pageSize = Math.min(
		Math.max(size > 0 ? size : DEFAULT_TABLE_PAGE_SIZE, 1),
		MAX_TABLE_PAGE_SIZE
	);
	const last = Math.max(1, Math.ceil(total / pageSize));
	const asked = Math.trunc(request.page ?? 1);
	const page = Math.min(Math.max(Number.isFinite(asked) ? asked : 1, 1), last);
	return { page, pageSize, offset: (page - 1) * pageSize };
}
