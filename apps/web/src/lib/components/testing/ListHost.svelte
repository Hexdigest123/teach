<script lang="ts">
	import ItemList from '../ItemList.svelte';

	interface Device {
		id: string;
		name: string;
	}

	interface Props {
		items?: Device[];
		withActions?: boolean;
	}

	let {
		items = [
			{ id: 'a', name: 'Work laptop' },
			{ id: 'b', name: 'Phone' }
		],
		withActions = true
	}: Props = $props();
</script>

<ItemList
	label="Your devices"
	{items}
	itemKey={(device: Device) => device.id}
	actions={withActions ? remove : undefined}
>
	{#snippet details(device: Device)}
		<p>{device.name}</p>
	{/snippet}
</ItemList>

{#snippet remove(device: Device)}
	<button type="button">Remove {device.name}</button>
{/snippet}
