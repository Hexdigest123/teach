<script lang="ts">
	import { enhance } from '$app/forms';
	import Button from '#lib/components/Button.svelte';
	import Input from '#lib/components/Input.svelte';
	import type { IconName } from '#lib/components/icons.ts';

	interface Props {
		action: 'decide' | 'again';
		statementId: string;
		decision?: 'approve' | 'reject';
		label: string;
		variant?: 'primary' | 'secondary' | 'danger' | 'quiet';
		icon?: IconName;
	}

	let { action, statementId, decision, label, variant = 'secondary', icon }: Props = $props();
	let busy = $state(false);
</script>

<form
	method="POST"
	action={`?/${action}`}
	use:enhance={() => {
		busy = true;
		return async ({ update }) => {
			await update();
			busy = false;
		};
	}}
>
	<Input type="hidden" name="statementId" value={statementId} />
	{#if decision}<Input type="hidden" name="decision" value={decision} />{/if}
	<Button type="submit" {variant} {icon} size="dense" loading={busy}>{label}</Button>
</form>
