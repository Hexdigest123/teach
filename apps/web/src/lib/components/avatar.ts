/** The letters of the placeholder picture: the first of the first and of the last word of the name. */
export function initials(name: string, email = ''): string {
	const words = name
		.trim()
		.split(/\s+/)
		.filter((word) => word !== '');
	if (words.length === 0) {
		// Nothing to say about a person without a name: the part of the address before the @.
		const local = email.trim().split('@')[0] ?? '';
		const first = [...local][0];
		return first ? first.toLocaleUpperCase() : '';
	}
	const first = [...words[0]][0];
	const last = words.length > 1 ? [...words[words.length - 1]][0] : '';
	return (first + last).toLocaleUpperCase();
}
