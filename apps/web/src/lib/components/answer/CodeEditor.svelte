<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { EditorView } from '@codemirror/view';
	import { m } from '#lib/paraglide/messages.js';
	import Field from '../Field.svelte';
	import Textarea from '../Textarea.svelte';
	import type { CodeValue } from './types.ts';

	interface Props {
		label: string;
		value?: CodeValue;
		onchange?: (value: CodeValue) => void;
		hint?: string;
		error?: string | null;
		labelHidden?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		/** Height in lines. */
		rows?: number;
		class?: string;
	}

	let {
		label,
		value = $bindable(''),
		onchange,
		hint,
		error,
		labelHidden = false,
		disabled = false,
		readonly = false,
		rows = 10,
		class: className
	}: Props = $props();

	let host: HTMLDivElement | undefined = $state();
	let view: EditorView | undefined = $state();
	let focused = $state(false);
	let leaving = $state(false);
	const uid = $props.id();
	const labelId = $derived(`${uid}-label`);

	function report(next: string) {
		value = next;
		onchange?.(next);
	}

	export function focus() {
		if (view) view.focus();
		else host?.querySelector('textarea')?.focus();
	}

	onMount(() => {
		let gone = false;
		const styleNonce = document.querySelector<HTMLMetaElement>('meta[name="style-nonce"]')?.content;

		void (async () => {
			try {
				const [
					{ EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine },
					{ EditorState, Compartment },
					{ history, historyKeymap, defaultKeymap, indentMore, indentLess },
					{ python },
					{ HighlightStyle, syntaxHighlighting, bracketMatching, indentOnInput },
					{ tags }
				] = await Promise.all([
					import('@codemirror/view'),
					import('@codemirror/state'),
					import('@codemirror/commands'),
					import('@codemirror/lang-python'),
					import('@codemirror/language'),
					import('@lezer/highlight')
				]);
				if (gone || !host) return;

				const highlight = HighlightStyle.define([
					{
						tag: [tags.keyword, tags.operatorKeyword],
						color: 'var(--accent-text)',
						fontWeight: '700'
					},
					{ tag: [tags.string, tags.special(tags.string)], color: 'var(--course-violet-text)' },
					{ tag: [tags.number, tags.bool, tags.null], color: 'var(--course-teal-text)' },
					{ tag: [tags.comment], color: 'var(--ink-muted)', fontStyle: 'italic' },
					{
						tag: [tags.function(tags.variableName), tags.definition(tags.variableName)],
						color: 'var(--course-orange-text)'
					}
				]);

				const theme = EditorView.theme({
					'&': {
						color: 'var(--ink)',
						backgroundColor: 'var(--surface-raised)',
						fontFamily: 'var(--font-mono)',
						fontSize: '0.9375rem'
					},
					'&.cm-focused': { outline: '3px solid var(--focus)', outlineOffset: '2px' },
					'.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.6' },
					'.cm-content': { caretColor: 'var(--ink)', padding: '0.5rem 0' },
					'.cm-cursor': { borderLeftColor: 'var(--ink)', borderLeftWidth: '2px' },
					'.cm-gutters': {
						backgroundColor: 'var(--surface-sunken)',
						color: 'var(--ink-muted)',
						border: 'none'
					},
					'.cm-activeLine': { backgroundColor: 'var(--accent-tint)' },
					'.cm-activeLineGutter': { backgroundColor: 'var(--accent-tint)' },
					'&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
						backgroundColor: 'var(--accent-tint)'
					},
					'.cm-matchingBracket': {
						backgroundColor: 'var(--surface-sunken)',
						outline: '1px solid var(--line-strong)'
					}
				});

				/**
				 * Tab indents, so that code can be written from the keyboard. Escape lets go: the next
				 * Tab or Shift+Tab then moves the focus on, so that nobody is trapped in the editor.
				 */
				const keys = keymap.of([
					{
						key: 'Escape',
						run: () => {
							leaving = true;
							return true;
						}
					},
					{ key: 'Tab', run: (target) => (leaving ? false : indentMore(target)) },
					{ key: 'Shift-Tab', run: (target) => (leaving ? false : indentLess(target)) },
					...defaultKeymap,
					...historyKeymap
				]);

				const lock = new Compartment();
				const state = EditorState.create({
					doc: value,
					extensions: [
						lineNumbers(),
						history(),
						drawSelection(),
						highlightActiveLine(),
						indentOnInput(),
						bracketMatching(),
						python(),
						syntaxHighlighting(highlight),
						theme,
						keys,
						// The rules of the editor are written into a style element, which the policy of the
						// page allows with the nonce of the response.
						...(styleNonce === undefined ? [] : [EditorView.cspNonce.of(styleNonce)]),
						EditorView.contentAttributes.of({
							'aria-labelledby': labelId,
							'aria-multiline': 'true'
						}),
						lock.of([]),
						EditorView.updateListener.of((update) => {
							if (update.docChanged) report(update.state.doc.toString());
							if (update.focusChanged) {
								focused = update.view.hasFocus;
								if (!focused) leaving = false;
							}
						}),
						EditorView.domEventHandlers({
							keydown: (event) => {
								if (event.key !== 'Escape' && event.key !== 'Tab' && event.key !== 'Shift') {
									leaving = false;
								}
								return false;
							}
						})
					]
				});

				const made = new EditorView({ state, parent: host });
				const hadFocus = host.contains(document.activeElement);
				host.querySelector('.fallback')?.remove();
				view = made;
				if (hadFocus) made.focus();
				compartment = lock;
				modules = { EditorView, EditorState };
			} catch {
				// The plain text area stays: the code can be typed in it.
			}
		})();

		return () => {
			gone = true;
			view?.destroy();
			view = undefined;
		};
	});

	// What follows keeps the editor in step with the props, once it is loaded.
	let compartment: import('@codemirror/state').Compartment | undefined;
	let modules:
		| { EditorView: typeof EditorView; EditorState: typeof import('@codemirror/state').EditorState }
		| undefined;

	$effect(() => {
		const next = value;
		untrack(() => {
			if (view && view.state.doc.toString() !== next) {
				view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });
			}
		});
	});

	$effect(() => {
		const locked = disabled || readonly;
		if (!view || !modules || !compartment) return;
		const { EditorView: Editor, EditorState } = modules;
		view.dispatch({
			effects: compartment.reconfigure([
				EditorState.readOnly.of(locked),
				Editor.editable.of(!disabled)
			])
		});
	});
</script>

<!--
	@component
	A code editor for Python, in the monospaced face: CodeMirror, loaded in the
	browser when the page is interactive. Until then, and wherever it cannot be
	loaded, a plain text area takes the code. Tab indents; Escape lets go of
	the editor so that the next Tab moves on, and the editor says so while it
	has the focus.
-->
<div class={['code', className]}>
	<Field {label} {hint} {error} {labelHidden}>
		<div
			class="frame"
			bind:this={host}
			data-invalid={!!error || undefined}
			data-disabled={disabled || undefined}
			data-ready={!!view || undefined}
			style:--lines={rows}
		>
			{#if !view}
				<div class="fallback">
					<Textarea
						bind:value
						{rows}
						{disabled}
						{readonly}
						class="font-mono"
						spellcheck={false}
						autocapitalize="off"
						autocomplete="off"
						oninput={() => onchange?.(value)}
					/>
				</div>
			{/if}
		</div>
		{#if focused}
			<p class="leave">{leaving ? m.answer_code_leaving() : m.answer_code_leave()}</p>
		{/if}
	</Field>
	<span id={labelId} hidden>{label}</span>
</div>

<style>
	.frame {
		min-width: 0;
		border: 2px solid var(--line-strong);
		border-radius: var(--radius-control);
		background-color: var(--surface-raised);
		overflow: hidden;
	}

	.frame[data-invalid] {
		border-color: var(--danger-deep);
	}

	.frame[data-disabled] {
		border-color: var(--line);
		background-color: var(--surface-sunken);
		color: var(--ink-muted);
	}

	.frame :global(.cm-editor) {
		min-height: calc(var(--lines) * 1.6 * 0.9375rem + 1rem);
		max-height: 32rem;
	}

	.frame :global(.cm-scroller) {
		overflow: auto;
	}

	.fallback :global(textarea) {
		border: 0;
		border-radius: 0;
	}

	.leave {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		line-height: var(--text-caption--line-height);
	}
</style>
