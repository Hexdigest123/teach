<script lang="ts">
	import type { Snippet } from 'svelte';
	import Button from './Button.svelte';

	interface Props {
		open?: boolean;
		/** Says what will happen, in the form of a question, such as "Revoke this invitation?". */
		title: string;
		/** Destructive: the confirming button is the danger button, and the cancel button has the focus. */
		tone?: 'default' | 'destructive';
		/** One more sentence under the title, which assistive technology reads with it. */
		description?: string;
		/** The name of the action, not "OK": "Revoke", "Send again". Not needed with `actions`. */
		confirmLabel?: string;
		cancelLabel?: string;
		/** The id of a form in the body. The confirming button submits it, and no onconfirm is needed. */
		confirmForm?: string;
		/** The action is under way: the confirming button shows it and cannot be pressed again. */
		busy?: boolean;
		onconfirm?: () => void;
		/** Runs when the dialog has closed, whichever way: cancel, Escape or the action. */
		onclose?: () => void;
		/** The size of the two buttons: regular on screens for study and settings, dense on admin screens. */
		size?: 'regular' | 'dense';
		/**
		 * Where the first focus goes. The way out (cancel), so that a reflex on Enter cancels, or the
		 * content: the first control in the body, for a dialog that asks for something to be typed.
		 */
		initialFocus?: 'cancel' | 'content';
		/** Replaces the two buttons, for a dialog with steps or choices of its own. Without it and without labels there is no footer. */
		actions?: Snippet;
		children: Snippet;
	}

	let {
		open = $bindable(false),
		title,
		tone = 'default',
		description,
		confirmLabel,
		cancelLabel,
		confirmForm,
		busy = false,
		onconfirm,
		onclose,
		size = 'dense',
		initialFocus = 'cancel',
		actions,
		children
	}: Props = $props();

	const uid = $props.id();
	const titleId = $derived(`${uid}-title`);
	const descriptionId = $derived(`${uid}-description`);
	const footer = $derived(
		actions !== undefined || confirmLabel !== undefined || cancelLabel !== undefined
	);

	let dialog = $state<HTMLDialogElement>();

	// The element is always there; it is the browser that shows it as a modal. That puts
	// the rest of the page out of reach, closes it with Escape and gives the focus back
	// to what had it.
	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
			// The safe choice is the first one: a person who presses Enter by reflex cancels.
			// Otherwise the browser has put the focus on the first control of the body.
			if (initialFocus === 'cancel') {
				dialog.querySelector<HTMLElement>('[data-dialog-cancel]')?.focus();
			}
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});

	function closed() {
		open = false;
		onclose?.();
	}
</script>

<!--
	@component
	A question that has to be answered before anything else happens, in a native
	modal dialog. It says what will happen, offers the action by its name and a
	way out, and puts the first focus on the way out. Escape closes it. The
	body is the place for a form; the confirming button belongs to the dialog
	and can still submit that form. A dialog that has steps or choices of its
	own puts them in the body or in `actions` and leaves the two buttons out.
-->
<dialog
	bind:this={dialog}
	aria-labelledby={titleId}
	aria-describedby={description ? descriptionId : undefined}
	onclose={closed}
	class="dialog"
>
	<div class="panel">
		<div class="head">
			<h2 id={titleId} class="title">{title}</h2>
			{#if description}
				<p id={descriptionId} class="description">{description}</p>
			{/if}
		</div>
		<div class="body">{@render children()}</div>
		{#if footer}
			<div class="actions">
				{#if actions}
					{@render actions()}
				{:else}
					<Button {size} variant="secondary" data-dialog-cancel onclick={() => (open = false)}>
						{cancelLabel}
					</Button>
					<Button
						{size}
						type={confirmForm ? 'submit' : 'button'}
						form={confirmForm}
						variant={tone === 'destructive' ? 'danger' : 'primary'}
						loading={busy}
						onclick={onconfirm}
					>
						{confirmLabel}
					</Button>
				{/if}
			</div>
		{/if}
	</div>
</dialog>

<style>
	.dialog {
		width: min(34rem, calc(100vw - 2rem));
		max-height: calc(100dvh - 2rem);
		margin: auto;
		padding: 1.5rem;
		overflow-y: auto;
		border: 2px solid var(--line);
		border-radius: var(--radius-sheet);
		background-color: var(--surface-raised);
		color: var(--ink);
		/* Sheets and menus are the only things that cast a shadow. */
		box-shadow:
			0 20px 25px -5px rgb(0 0 0 / 0.15),
			0 8px 10px -6px rgb(0 0 0 / 0.15);
	}

	.dialog[open] {
		animation: dialog-in var(--motion-duration-panel) var(--motion-ease-out);
	}

	.dialog::backdrop {
		/* Dims the page in both themes; the ink token flips in the dark one and would wash it out. */
		background-color: rgb(10 8 24 / 0.55);
	}

	/* The page behind a dialog does not scroll. */
	:global(body:has(dialog[open])) {
		overflow: hidden;
	}

	.panel {
		display: grid;
		gap: 1rem;
	}

	.head {
		display: grid;
		gap: 0.5rem;
	}

	.description {
		max-width: 65ch;
		color: var(--ink-muted);
	}

	.title {
		font-size: var(--text-heading);
		font-weight: var(--text-heading--font-weight);
		line-height: var(--text-heading--line-height);
	}

	.body {
		overflow-wrap: anywhere;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.75rem;
	}

	@keyframes dialog-in {
		from {
			opacity: 0;
			transform: translateY(var(--motion-distance-medium));
		}
	}
</style>
