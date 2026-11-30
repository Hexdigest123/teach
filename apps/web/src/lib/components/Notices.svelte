<script lang="ts">
	import Alert from './Alert.svelte';
	import type { Notice } from './types.ts';

	interface Props {
		/** What to say now, or null for nothing. The next message replaces this one. */
		notice: Notice | null;
		/** The box can take the focus (see focus()), for a message whose cause may be gone from the screen. */
		focusable?: boolean;
		/** Scrolls the message into view when it appears: it sits above the control that caused it. */
		reveal?: boolean;
		/** Reaches the message, for the space around it. Nothing is reserved while there is none. */
		class?: string;
	}

	let { notice, focusable = false, reveal = false, class: className }: Props = $props();

	let box = $state<HTMLDivElement>();

	/** Puts the focus on the message, so that it is read and the person is where it is. */
	export function focus() {
		box?.focus();
	}

	$effect(() => {
		if (reveal && notice !== null) box?.scrollIntoView({ block: 'nearest' });
	});
</script>

<!--
	@component
	The messages of a screen that change while it is open, such as "Saved." or
	"The code is wrong." Two regions stand on the page from the start, so that
	a message is announced when it arrives: an error as an alert, at once, and
	anything else as a status, when the person is idle. The Alert inside has
	no role of its own and says what kind it is by its icon.
-->
<!-- Only -1: the box takes the focus from a script and is not a stop of the tab key. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	bind:this={box}
	tabindex={focusable ? -1 : undefined}
	class="notices"
	data-focusable={focusable || undefined}
>
	<div role="status">
		{#if notice !== null && notice.tone !== 'error'}
			<Alert tone={notice.tone} live="off" class={className}>{notice.text}</Alert>
		{/if}
	</div>
	<div role="alert">
		{#if notice?.tone === 'error'}
			<Alert tone="error" live="off" class={className}>{notice.text}</Alert>
		{/if}
	</div>
</div>

<style>
	.notices {
		scroll-margin-block-start: 1rem;
	}

	.notices[data-focusable] {
		outline-offset: 2px;
	}
</style>
