<script lang="ts">
	import Menu from '../Menu.svelte';
	import MenuItem from '../MenuItem.svelte';

	interface Props {
		onpick: (value: string) => void;
		links?: boolean;
		/** Puts the menu against the right edge of the window. */
		edge?: 'right';
	}

	let { onpick, links = false, edge }: Props = $props();

	let current = $state('de');
	const names = { de: 'Deutsch', en: 'English' };

	function pick(value: 'de' | 'en') {
		current = value;
		onpick(value);
	}
</script>

<!-- A Menu with the items that a test asks for. -->
<div style:text-align={edge === 'right' ? 'right' : undefined}>
	<Menu label="Language" value={names[current as 'de' | 'en']} icon="language">
		<MenuItem checked={current === 'de'} onclick={() => pick('de')}>Deutsch</MenuItem>
		<MenuItem checked={current === 'en'} onclick={() => pick('en')}>English</MenuItem>
		{#if links}
			<MenuItem href="/settings/profile" icon="user">Profile</MenuItem>
		{/if}
	</Menu>
</div>
