<script lang="ts">
	import { page } from '$app/state';
	import ErrorPage from '#lib/components/ErrorPage.svelte';
	import { technicalMessage } from '#lib/error-page.ts';
</script>

<ErrorPage
	size="dense"
	status={page.status}
	message={technicalMessage(page.error?.message)}
	returnTo={page.url.pathname + page.url.search}
/>
