<script lang="ts">
	import { initials } from './avatar.ts';
	import Icon from './Icon.svelte';

	interface Props {
		/** The person's name; the picture is made of its letters until a picture can be uploaded. */
		name?: string;
		email?: string;
		size?: 'sm' | 'md' | 'xl';
		/** What the picture says when it stands alone. Beside the name it is decoration. */
		label?: string;
		class?: string;
	}

	let { name = '', email = '', size = 'md', label, class: className }: Props = $props();

	const letters = $derived(initials(name, email));
</script>

<!--
	@component
	The picture of a person. There is no upload yet, so it is a placeholder: a
	disc in the accent tint with the person's initials, or a silhouette when
	there is nothing to take letters from.
-->
<span
	class={['avatar', className]}
	data-size={size}
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
>
	{#if letters}
		<!-- Drawn, not written: the letters are a picture, so a button with the name beside them
		has a label that is the name alone (WCAG 2.5.3, label in name). -->
		<span class="letters" data-letters={letters}></span>
	{:else}
		<Icon name="user" size={size === 'xl' ? 'lg' : 'sm'} />
	{/if}
</span>

<style>
	.avatar {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		width: 2rem;
		height: 2rem;
		border: 2px solid var(--accent-deep);
		border-radius: 9999px;
		background-color: var(--accent-tint);
		color: var(--accent-text);
		font-size: 0.8125rem;
		font-weight: 700;
		line-height: 1;
		user-select: none;
	}

	.avatar[data-size='md'] {
		width: 2.25rem;
		height: 2.25rem;
	}

	.avatar[data-size='xl'] {
		width: 5rem;
		height: 5rem;
		font-size: 1.75rem;
	}

	.letters {
		letter-spacing: 0.02em;
	}

	.letters::before {
		content: attr(data-letters);
	}
</style>
