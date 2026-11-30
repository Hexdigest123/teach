<script lang="ts">
	import type { Snippet } from 'svelte';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import Button from './Button.svelte';
	import Card from './Card.svelte';
	import Disclosure from './Disclosure.svelte';
	import type { IconName } from './icons.ts';

	interface Props {
		/** Says what failed. */
		title: string;
		/** 1 for a page that could not load; a sample or a nested view is not the h1. */
		level?: 1 | 2 | 3;
		/** Says what the person can do about it. */
		text: string;
		/** The label of the one action: retry unless it leads somewhere else. */
		retryLabel: string;
		/** What the retry button does, usually loading the page again. */
		onretry?: () => void;
		/** Makes the action a link to this address, for an error that a retry cannot mend. */
		href?: string;
		/** The icon of the action. */
		icon?: IconName;
		/** The technical details, behind a disclosure so that they do not frighten anyone. */
		details?: string;
		detailsLabel?: string;
		/** Dense is for review and admin screens. */
		size?: 'regular' | 'dense';
		/** The illustration slot: the mascot, glad or thinking, and never alarmed. Decoration; hidden from assistive technology. */
		illustration?: Snippet;
	}

	let {
		title,
		level = 1,
		text,
		retryLabel,
		onretry,
		href,
		icon = 'refresh',
		details,
		detailsLabel,
		size = 'regular',
		illustration
	}: Props = $props();

	const hydrated = useHydrated();
</script>

<!--
	@component
	What a screen shows when it could not load (09, "States every screen
	defines"): what failed, what to do, a retry, and the technical details
	behind a disclosure. It is announced as an alert. The retry needs the page
	to be interactive, so it waits until then; a link does not.
-->
<Card role="alert">
	{#if illustration}
		<div class="mb-3" aria-hidden="true">{@render illustration()}</div>
	{/if}
	<svelte:element this={`h${level}`} class="text-heading">{title}</svelte:element>
	<p class="mt-2 max-w-prose">{text}</p>
	<div class="mt-4">
		<Button
			variant="secondary"
			{size}
			{icon}
			{href}
			disabled={href === undefined && !hydrated.current}
			onclick={onretry}
		>
			{retryLabel}
		</Button>
	</div>
	{#if details}
		<Disclosure summary={detailsLabel ?? ''} class="mt-2">
			<p class="font-mono text-caption break-words text-ink-muted">{details}</p>
		</Disclosure>
	{/if}
</Card>
