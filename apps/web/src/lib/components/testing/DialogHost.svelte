<script lang="ts">
	import Dialog from '../Dialog.svelte';

	interface Props {
		tone?: 'default' | 'destructive';
		busy?: boolean;
		withForm?: boolean;
		/** A text field in the body, for a dialog that asks for something to be typed. */
		withField?: boolean;
		description?: string;
		size?: 'regular' | 'dense';
		initialFocus?: 'cancel' | 'content';
		/** The actions of the dialog itself, in place of the two buttons. */
		ownActions?: boolean;
		/** No buttons at all: the body holds everything. */
		bare?: boolean;
		onconfirm?: () => void;
		onclose?: () => void;
	}

	let {
		tone = 'default',
		busy = false,
		withForm = false,
		withField = false,
		description,
		size,
		initialFocus,
		ownActions = false,
		bare = false,
		onconfirm,
		onclose
	}: Props = $props();

	let open = $state(false);
	let submitted = $state('');
</script>

<!-- A page with a dialog on it: what opens it, something else to prove that the rest is out of reach. -->
<button type="button" onclick={() => (open = true)}>Open the dialog</button>
<button type="button">Another button</button>
<p data-testid="open">{open ? 'open' : 'closed'}</p>
<p data-testid="submitted">{submitted}</p>

<Dialog
	bind:open
	title="Revoke this invitation?"
	confirmLabel={bare || ownActions ? undefined : 'Revoke'}
	cancelLabel={bare || ownActions ? undefined : 'Cancel'}
	{tone}
	{busy}
	{description}
	{size}
	{initialFocus}
	confirmForm={withForm ? 'host-form' : undefined}
	{onconfirm}
	{onclose}
	actions={ownActions ? ownButtons : undefined}
>
	<p>The link stops working. No mail is sent.</p>
	{#if withField}
		<label>Name <input name="name" /></label>
	{/if}
	{#if withForm}
		<form
			id="host-form"
			onsubmit={(event) => {
				event.preventDefault();
				submitted = new FormData(event.currentTarget).get('id') as string;
				open = false;
			}}
		>
			<input type="hidden" name="id" value="invitation-42" />
		</form>
	{/if}
</Dialog>

{#snippet ownButtons()}
	<button type="button" onclick={() => (open = false)}>Not now</button>
	<button type="button">Use a code</button>
{/snippet}
