<script lang="ts">
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import PageSkeleton from '#lib/components/PageSkeleton.svelte';
	import SubNav from '#lib/components/SubNav.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const sections = [
		{ route: '/admin/invitations', label: () => m.admin_nav_invitations(), icon: 'invitation' },
		{ route: '/admin/audit', label: () => m.admin_nav_audit(), icon: 'audit' },
		{ route: '/admin/providers', label: () => m.admin_nav_providers(), icon: 'provider' },
		{ route: '/admin/slots', label: () => m.admin_nav_slots(), icon: 'slots' },
		{ route: '/admin/budgets', label: () => m.admin_nav_budgets(), icon: 'budget' },
		{ route: '/admin/usage', label: () => m.admin_nav_usage(), icon: 'usage' },
		{ route: '/admin/jobs', label: () => m.admin_nav_jobs(), icon: 'jobs' }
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
		(navigating.to?.route.id?.startsWith('/admin') ?? false) &&
			navigating.to?.route.id !== page.route.id
	);
</script>

<SubNav label={m.admin_nav_label()} {items} size="dense" />

<div class="mt-6" aria-busy={loading}>
	{#if loading}
		<PageSkeleton label={m.admin_loading()} />
	{:else}
		{@render children()}
	{/if}
</div>
