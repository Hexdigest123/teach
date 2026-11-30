<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { MathfieldElement } from 'mathlive';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import Input from '../Input.svelte';
	import { getFieldContext } from '../field-context.ts';
	import { loadMathEngine, toMathValue } from './math-engine.ts';
	import { emptyMath, type MathHandle, type MathValue } from './types.ts';

	interface Props {
		value?: MathValue;
		onchange?: (value: MathValue) => void;
		disabled?: boolean;
		readonly?: boolean;
		placeholder?: string;
		/** Shows the math keyboard when the field gets the focus: on touch devices only, or never. */
		keyboard?: 'touch' | 'off';
		/** Overrides what the Field around it says. */
		invalid?: boolean;
		/** The name of the field when no Field gives one, as for a cell of a matrix. */
		label?: string;
		/** Filled in with what the screen may ask of the field: take the focus, insert a template. */
		api?: MathHandle;
	}

	let {
		value = $bindable(emptyMath()),
		onchange,
		disabled = false,
		readonly = false,
		placeholder = '',
		keyboard = 'touch',
		invalid,
		label,
		api = $bindable()
	}: Props = $props();

	const field = getFieldContext();
	const isInvalid = $derived(invalid ?? field?.invalid ?? false);

	let node: HTMLElement | null = $state(null);
	let fallback: HTMLInputElement | null = $state(null);
	let ready = $state(false);
	let refocus = false;
	let parser: Awaited<ReturnType<typeof loadMathEngine>> = null;

	/** The editor once it is loaded and on the page; the plain input stands in until then. */
	const element = $derived(ready ? (node as MathfieldElement | null) : null);

	function report(next: MathValue) {
		value = next;
		onchange?.(next);
	}

	/** The plain input is the field until the editor is loaded, and stays when it cannot be. */
	function typed(event: Event & { currentTarget: HTMLInputElement }) {
		report(toMathValue(parser, event.currentTarget.value));
	}

	api = {
		focus() {
			if (element) element.focus();
			else fallback?.focus();
		},
		/** Puts a template at the caret; `#?` marks where the person types next. */
		insert(latex: string) {
			if (disabled || readonly) return;
			if (element) {
				element.insert(latex, { format: 'latex', selectionMode: 'placeholder', focus: true });
				return;
			}
			report(toMathValue(parser, value.latex + latex.replaceAll('#?', '')));
			fallback?.focus();
		}
	};

	onMount(() => {
		let gone = false;

		void (async () => {
			try {
				const [{ MathfieldElement: Mathfield }, engine] = await Promise.all([
					import('mathlive'),
					loadMathEngine(),
					import('mathlive/fonts.css')
				]);
				if (gone) return;
				parser = engine;

				// Fonts come from the app's own files and nothing makes a sound.
				Mathfield.fontsDirectory = null;
				Mathfield.soundsDirectory = null;
				Mathfield.plonkSound = null;
				Mathfield.keypressSound = null;
				try {
					Mathfield.locale = getLocale();
				} catch {
					// A language that the editor does not know stays in English.
				}

				refocus = document.activeElement === fallback;
				ready = true;
			} catch {
				// The plain input stays: the person can type LaTeX in it.
			}
		})();

		return () => {
			gone = true;
		};
	});

	// Once the editor is on the page: give it the value, listen to it, and hand the focus over.
	$effect(() => {
		const editor = element;
		if (!editor) return;
		untrack(() => {
			editor.mathVirtualKeyboardPolicy = keyboard === 'touch' ? 'auto' : 'manual';
			editor.value = value.latex;
			if (refocus) editor.focus();
			// The parser was not ready when a formula typed in the plain input came in.
			if (value.latex !== '' && value.json === null) report(toMathValue(parser, value.latex));
		});
		const changed = () => report(toMathValue(parser, editor.value));
		editor.addEventListener('input', changed);
		return () => editor.removeEventListener('input', changed);
	});

	// What the screen sets from outside shows in the editor. Typing sets it too, and then it is equal already.
	$effect(() => {
		const latex = value.latex;
		untrack(() => {
			if (element && element.value !== latex) element.value = latex;
		});
	});

	$effect(() => {
		if (!element) return;
		element.disabled = disabled;
		element.readOnly = readonly;
	});

	$effect(() => {
		if (!element) return;
		const named = field?.id ? document.querySelector(`label[for="${CSS.escape(field.id)}"]`) : null;
		element.id = field?.id ?? '';
		const name = named?.textContent ?? label;
		if (name) element.setAttribute('aria-label', name);
		const described = field?.describedby;
		if (described) element.setAttribute('aria-describedby', described);
		else element.removeAttribute('aria-describedby');
		if (isInvalid) element.setAttribute('aria-invalid', 'true');
		else element.removeAttribute('aria-invalid');
	});
</script>

<!--
	@component
	The editor itself, inside a Field: MathLive, loaded in the browser only. Until
	it is there, and wherever it cannot be loaded, a plain input takes LaTeX, so
	that an answer can always be typed. Either way the value is the LaTeX and
	the MathJSON of what was written.
-->
<div class="host" data-invalid={isInvalid || undefined} data-ready={ready || undefined}>
	{#if !ready}
		<Input
			bind:ref={fallback}
			value={value.latex}
			oninput={typed}
			{disabled}
			{readonly}
			{placeholder}
			aria-label={label}
			class="font-mono"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
		/>
	{:else}
		<svelte:element this={'math-field'} bind:this={node}></svelte:element>
	{/if}
</div>

<style>
	.host {
		min-width: 0;
	}

	.host :global(math-field) {
		display: block;
		min-height: 3rem;
		padding: 0.25rem 0.75rem;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
		color: var(--ink);
		font-size: 1.25rem;
		--caret-color: var(--ink);
		--selection-background-color: var(--accent-tint);
		--selection-color: var(--ink);
		--primary: var(--accent-deep);
	}

	.host :global(math-field:focus-within) {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}

	.host[data-invalid] :global(math-field) {
		border-color: var(--danger-deep);
	}

	.host :global(math-field[disabled]) {
		border-color: var(--line);
		background-color: var(--surface-sunken);
		color: var(--ink-muted);
		cursor: not-allowed;
	}

	.host :global(math-field[read-only]) {
		background-color: var(--surface-sunken);
	}

	/* The menu repeats what the keyboard and the keys already do. */
	.host :global(math-field::part(menu-toggle)) {
		display: none;
	}
</style>
