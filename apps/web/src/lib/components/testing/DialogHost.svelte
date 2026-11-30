<script lang="ts">
	import Dialog from '../Dialog.svelte';

	interface Props {
		tone?: 'default' | 'destructive';
		busy?: boolean;
		withForm?: boolean;
		onconfirm?: () => void;
		onclose?: () => void;
	}

	let { tone = 'default', busy = false, withForm = false, onconfirm, onclose }: Props = $props();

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
	confirmLabel="Revoke"
	cancelLabel="Cancel"
	{tone}
	{busy}
	confirmForm={withForm ? 'host-form' : undefined}
	{onconfirm}
	{onclose}
>
	<p>The link stops working. No mail is sent.</p>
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
