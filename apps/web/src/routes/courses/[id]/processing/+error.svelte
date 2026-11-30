<script lang="ts">
	import { page } from '$app/state';
	import ErrorPage from '#lib/components/ErrorPage.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import { technicalMessage } from '#lib/error-page.ts';
</script>

<ErrorPage
	status={page.status}
	message={technicalMessage(page.error?.message)}
	returnTo={page.url.pathname + page.url.search}
>
	{#snippet illustration()}
		<Illustration kind="error" />
	{/snippet}
</ErrorPage>
