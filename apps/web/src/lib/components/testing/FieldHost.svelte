<script lang="ts">
	import Field from '../Field.svelte';
	import Input from '../Input.svelte';
	import Select from '../Select.svelte';
	import Textarea from '../Textarea.svelte';

	interface Props {
		control?: 'input' | 'select' | 'textarea' | 'none';
		label?: string;
		hint?: string;
		error?: string | null;
		describedby?: string;
		labelHidden?: boolean;
		id?: string;
		value?: string;
	}

	let {
		control = 'input',
		label = 'Email address',
		value = $bindable(''),
		...rest
	}: Props = $props();
</script>

<!-- A Field with the control that a test asks for. -->
<Field {label} {...rest}>
	{#if control === 'input'}
		<Input name="email" type="email" bind:value />
	{:else if control === 'select'}
		<Select
			name="role"
			bind:value
			options={[
				{ value: 'member', label: 'Member' },
				{ value: 'admin', label: 'Admin' }
			]}
		/>
	{:else if control === 'textarea'}
		<Textarea name="note" bind:value />
	{/if}
</Field>
