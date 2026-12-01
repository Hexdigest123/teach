<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		manageGroups,
		manageNavLinks,
		type ManageGroupKey,
		type ManagePlace
	} from '#lib/courses/nav.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Icon from './Icon.svelte';

	interface Props {
		courseId: string;
		/** The groups the role may open, with the indexes of their entries. */
		groups: readonly { key: ManageGroupKey; entries: readonly number[] }[];
		/** The entry of the page that is open. */
		current: ManagePlace | null;
		class?: string;
	}

	let { courseId, groups, current, class: className }: Props = $props();

	// A group of one entry is that entry alone, without a label over it.
	const shown = $derived(
		manageNavLinks(resolve('/courses/[id]', { id: courseId }), groups, current)
	);

	const openEntry = $derived(
		current === null ? null : (manageGroups[current.group].entries[current.entry] ?? null)
	);

	// On a phone the sections are a drawer; it closes when a section opens.
	let drawer = $state(false);
	$effect(() => {
		void page.url.pathname;
		drawer = false;
	});
</script>

{#snippet list(where: string)}
	{#each shown as group (group.key)}
		<div class="group" data-single={group.single || undefined}>
			{#if !group.single}
				<p class="group-label" id={`${where}-${group.key}`}>{group.label}</p>
			{/if}
			<ul aria-labelledby={group.single ? undefined : `${where}-${group.key}`}>
				{#each group.links as link (link.path)}
					<li>
						<a href={link.href} aria-current={link.open ? 'page' : undefined} class="entry">
							<Icon name={link.icon} size="sm" />
							{link.label}
						</a>
					</li>
				{/each}
			</ul>
		</div>
	{/each}
{/snippet}

<!--
	@component
	The sections of managing a course: sources and processing, the review of the content, authoring,
	people, statistics and settings, grouped in a sidebar. It is the one navigation of the area: the
	learning bar and the rows of the review are not shown beside it. On a phone the sidebar is a
	drawer that names the open section. Links, so that the address, the back button and the
	keyboard work as everywhere.
-->
<div class={['manage-nav', className]}>
	<nav aria-label={m.coursenav_manage_label()} class="sidebar">
		{@render list('manage-side')}
	</nav>
	<details class="drawer" bind:open={drawer}>
		<summary class="summary">
			<span class="summary-label">
				<span class="caption">{m.coursenav_manage_menu()}</span>
				{#if openEntry}
					<span class="value"><Icon name={openEntry.icon} size="sm" />{openEntry.label()}</span>
				{/if}
			</span>
			<span class="chevron" aria-hidden="true"><Icon name="chevron-down" /></span>
		</summary>
		<nav aria-label={m.coursenav_manage_label()} class="drawer-list">
			{@render list('manage-drawer')}
		</nav>
	</details>
</div>

<style>
	.sidebar {
		display: grid;
		gap: 1rem;
		padding: 0.75rem;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.group ul {
		display: grid;
		gap: 0.125rem;
	}

	/* The entries that stand alone follow each other without the gap of a group. */
	.group[data-single] + .group[data-single] {
		margin-block-start: -0.875rem;
	}

	.group[data-single]:not(.group[data-single] + .group[data-single]) {
		padding-block-start: 0.75rem;
		border-block-start: 2px solid var(--line);
	}

	.group-label {
		margin-block-end: 0.25rem;
		padding-inline: 0.625rem;
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 800;
	}

	.entry {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 2.5rem;
		padding-inline: 0.625rem;
		border: 2px solid transparent;
		border-radius: var(--radius-control);
		color: var(--ink);
		font-size: 0.9375rem;
		font-weight: 700;
		transition: background-color var(--motion-duration-press) var(--motion-ease-out);
	}

	.entry:hover {
		background-color: var(--surface-sunken);
	}

	.entry[aria-current='page'] {
		border-color: var(--accent-deep);
		border-block-end-width: 3px;
		background-color: var(--accent-tint);
		color: var(--accent-text);
	}

	.drawer {
		display: none;
		border: 2px solid var(--line);
		border-block-end-width: 4px;
		border-radius: var(--radius-card);
		background-color: var(--surface-raised);
	}

	.summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-height: 3rem;
		padding: 0.375rem 0.875rem;
		cursor: pointer;
		list-style: none;
	}

	.summary::-webkit-details-marker {
		display: none;
	}

	.summary-label {
		display: grid;
	}

	.caption {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 700;
	}

	.value {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		font-weight: 800;
	}

	.chevron {
		display: flex;
		transition: transform var(--motion-duration-press) var(--motion-ease-out);
	}

	.drawer[open] .chevron {
		transform: rotate(180deg);
	}

	.drawer-list {
		display: grid;
		gap: 1rem;
		padding: 0.25rem 0.75rem 0.75rem;
	}

	/* Below the width of the sidebar the drawer takes its place. */
	@media (max-width: 56rem) {
		.sidebar {
			display: none;
		}

		.drawer {
			display: block;
		}
	}
</style>
