/** A slug as the `skill` table accepts it: lower case words joined by single dashes. */
export function slugify(name: string): string {
	const base = name
		.normalize('NFKD')
		.replace(/ß/g, 'ss')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	return base === '' ? 'skill' : base.slice(0, 60).replace(/-+$/, '');
}

/** The first slug from `name` that is not in `taken`: `name`, `name-2`, `name-3`. */
export function uniqueSlug(name: string, taken: ReadonlySet<string>): string {
	const base = slugify(name);
	if (!taken.has(base)) return base;
	for (let n = 2; ; n += 1) {
		const candidate = `${base}-${n}`;
		if (!taken.has(candidate)) return candidate;
	}
}
