/**
 * Shortens a label to at most `length` characters, the ellipsis included. It cuts between words
 * where it can, so that what is shown is the first words of the name (WCAG 2.5.3, label in name:
 * a person who speaks the label they see names the control); a single word that does not fit is
 * cut inside.
 */
export function ellipsize(text: string, length: number): string {
	if (text.length <= length) return text;
	const room = text.slice(0, length - 1);
	const space = room.lastIndexOf(' ');
	return `${(space > 0 ? room.slice(0, space) : room).trimEnd()}…`;
}
