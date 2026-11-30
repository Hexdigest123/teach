import { expect, vi } from 'vitest';

/** MathLive is loaded after the page is up: the field is there once its element is. */
export async function mathField(container: HTMLElement, name: string) {
	let found: HTMLElement | null = null;
	await vi.waitFor(
		() => {
			found = container.querySelector<HTMLElement>(`math-field[aria-label="${name}"]`);
			expect(found).not.toBeNull();
		},
		{ timeout: 15_000 }
	);
	return found as unknown as HTMLElement & { value: string };
}

/** Writes a formula into a field the way typing does: the value changes and the field says so. */
export function write(field: { value: string } & HTMLElement, latex: string) {
	field.value = latex;
	field.dispatchEvent(new Event('input', { bubbles: true }));
}
