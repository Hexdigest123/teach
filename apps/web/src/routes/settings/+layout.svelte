<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import PageSkeleton from '#lib/components/PageSkeleton.svelte';
	import SubNav from '#lib/components/SubNav.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const sections = [
		{ route: '/settings/profile', label: () => m.settings_nav_profile(), icon: 'user' },
		{ route: '/settings/passkeys', label: () => m.settings_nav_passkeys(), icon: 'passkey' },
		{ route: '/settings/sessions', label: () => m.settings_nav_sessions(), icon: 'session' },
		{ route: '/settings/game', label: () => m.game_nav_game(), icon: 'game' },
		{ route: '/settings/notifications', label: () => m.settings_nav_notifications(), icon: 'mail' },
		{ route: '/settings/data', label: () => m.account_data_nav(), icon: 'archive' },
		{ route: '/transparency', label: () => m.settings_nav_providers(), icon: 'shield' }
	] as const;

	const items = $derived(
		sections.map((section) => ({
			href: resolve(section.route),
			label: section.label(),
			icon: section.icon,
			current: page.route.id === section.route
		}))
	);

	// While another page of this area loads, its place shows the outline of a page. A table that
	// asks again with another order or another page keeps its page: it shows its own outline.
	const loading = $derived(
		(navigating.to?.route.id?.startsWith('/settings') ?? false) &&
			navigating.to?.route.id !== page.route.id
	);
</script>

<PageHeader title={m.settings_title()} />
<SubNav label={m.settings_nav_label()} {items} class="mt-4" />

<div class="mt-6" aria-busy={loading}>
	{#if loading}
		<PageSkeleton label={m.settings_loading()} rows={4} rowHeight="2.75rem" />
	{:else}
		{@render children()}
	{/if}
</div>
