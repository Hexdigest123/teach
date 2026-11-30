<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import ProgressBar from '#lib/components/ProgressBar.svelte';
	import RenderedContent from '#lib/components/RenderedContent.svelte';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { courseColours, roleColours, type RoleColour } from '#lib/theme.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const hydrated = useHydrated();

	const neutrals = [
		'surface',
		'surface-raised',
		'surface-sunken',
		'line',
		'line-strong',
		'ink-muted',
		'ink'
	];

	const jobs: Record<RoleColour, () => string> = {
		accent: () => m.styleguide_role_accent(),
		correct: () => m.styleguide_role_correct(),
		incorrect: () => m.styleguide_role_incorrect(),
		inconclusive: () => m.styleguide_role_inconclusive(),
		practice: () => m.styleguide_role_practice(),
		check: () => m.styleguide_role_check(),
		streak: () => m.styleguide_role_streak(),
		xp: () => m.styleguide_role_xp(),
		mastered: () => m.styleguide_role_mastered(),
		danger: () => m.styleguide_role_danger()
	};

	const tasks = 11;
	let answered = $state(4);
</script>

<svelte:head>
	<title>{pageTitle(m.styleguide_title())}</title>
</svelte:head>

<h1 class="text-display">{m.styleguide_title()}</h1>
<p class="mt-3 max-w-prose text-ink-muted">{m.styleguide_intro()}</p>

<section aria-labelledby="type-heading" class="mt-10">
	<h2 id="type-heading" class="text-heading">{m.styleguide_type_heading()}</h2>
	<dl class="mt-4 grid gap-5">
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_display()} · 32–40 px · 800</dt>
			<dd class="text-display">{m.styleguide_type_display_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">
				{m.styleguide_type_heading_role()} · 20–24 px · 700
			</dt>
			<dd class="text-heading">{m.styleguide_type_heading_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_task()} · 18 px · 400</dt>
			<dd class="max-w-prose text-task">{m.styleguide_type_task_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_interface()} · 16 px · 400</dt>
			<dd>{m.styleguide_type_interface_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_caption()} · 14 px · 400</dt>
			<dd class="text-caption text-ink-muted">{m.styleguide_type_caption_sample()}</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_counter()} · 20–28 px · 900</dt>
			<dd class="text-counter tabular-nums">340</dd>
		</div>
		<div>
			<dt class="text-caption text-ink-muted">{m.styleguide_type_code()} · Roboto Mono</dt>
			<dd class="font-mono">np.linalg.eigvalsh(A)</dd>
		</div>
	</dl>
</section>

<section aria-labelledby="palette-heading" class="mt-12">
	<h2 id="palette-heading" class="text-heading">{m.styleguide_palette_heading()}</h2>

	<h3 class="mt-5 font-bold">{m.styleguide_palette_neutrals()}</h3>
	<ul class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
		{#each neutrals as name (name)}
			<li>
				<div
					class="h-14 rounded-control border-2 border-line-strong"
					style:background-color="var(--{name})"
				></div>
				<p class="mt-1 font-mono text-caption text-ink-muted">{name}</p>
			</li>
		{/each}
	</ul>

	<h3 class="mt-8 font-bold">{m.styleguide_palette_roles()}</h3>
	<ul class="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-palette="roles">
		{#each roleColours as colour (colour)}
			<li
				class="overflow-hidden rounded-card border-2"
				style:border-color="var(--{colour}-deep)"
				data-colour={colour}
			>
				<div
					class="px-4 py-3 font-bold"
					style:background-color="var(--{colour})"
					style:color="var(--{colour}-ink)"
				>
					<span class="font-mono">{colour}</span>
					<span class="block text-caption font-normal">{m.styleguide_palette_ink_on_fill()}</span>
				</div>
				<div class="px-4 py-3" style:background-color="var(--{colour}-tint)">
					<p class="font-bold" style:color="var(--{colour}-text)">{jobs[colour]()}</p>
					<p class="text-caption text-ink-muted">{m.styleguide_palette_text_on_tint()}</p>
				</div>
			</li>
		{/each}
	</ul>

	<h3 class="mt-8 font-bold">{m.styleguide_palette_courses()}</h3>
	<ul class="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4" data-palette="courses">
		{#each courseColours as colour (colour)}
			<li class="overflow-hidden rounded-card border-2 border-course-deep" data-course={colour}>
				<div class="bg-course px-4 py-3 font-mono font-bold text-course-ink">{colour}</div>
				<div class="bg-course-tint px-4 py-3 text-caption font-bold text-course-text">
					{m.styleguide_palette_text_on_tint()}
				</div>
			</li>
		{/each}
	</ul>
</section>

<section aria-labelledby="controls-heading" class="mt-12">
	<h2 id="controls-heading" class="text-heading">{m.styleguide_controls_heading()}</h2>

	<h3 class="mt-5 font-bold">{m.styleguide_controls_buttons()}</h3>
	<div class="mt-3 flex flex-wrap items-start gap-3">
		<Button>{m.styleguide_button_primary()}</Button>
		<Button variant="secondary">{m.styleguide_button_secondary()}</Button>
		<Button variant="danger">{m.styleguide_button_danger()}</Button>
		<Button variant="quiet">{m.styleguide_button_quiet()}</Button>
		<Button disabled>{m.styleguide_button_disabled()}</Button>
	</div>
	<div class="mt-3 flex flex-wrap items-start gap-2">
		<Button size="dense">{m.styleguide_button_dense()}</Button>
		<Button size="dense" variant="secondary">{m.styleguide_button_dense_secondary()}</Button>
	</div>

	<h3 class="mt-8 font-bold">{m.styleguide_controls_card()}</h3>
	<div class="mt-3 max-w-sm" data-course="teal">
		<Card tone="course">
			<p class="text-heading">{m.styleguide_card_title()}</p>
			<p class="mt-1 text-ink-muted">{m.styleguide_card_text()}</p>
			<div class="mt-4">
				<Button>{m.styleguide_button_primary()}</Button>
			</div>
		</Card>
	</div>

	<h3 class="mt-8 font-bold">{m.styleguide_controls_progress()}</h3>
	<div class="mt-3 max-w-xl">
		<ProgressBar total={tasks} done={answered} label={m.styleguide_progress_label()} />
		<p class="mt-2 text-caption text-ink-muted tabular-nums">
			{m.progress_of({ done: answered, total: tasks })}
		</p>
		<div class="mt-3 flex flex-wrap items-start gap-2">
			<Button
				size="dense"
				disabled={!hydrated.current || answered >= tasks}
				onclick={() => (answered += 1)}
			>
				{m.styleguide_progress_next()}
			</Button>
			<Button
				size="dense"
				variant="secondary"
				disabled={!hydrated.current}
				onclick={() => (answered = 0)}
			>
				{m.styleguide_progress_reset()}
			</Button>
		</div>
	</div>

	<h3 class="mt-8 font-bold">{m.styleguide_controls_chips()}</h3>
	<div class="mt-3 flex flex-wrap items-center gap-2">
		<Chip>{m.styleguide_chip_neutral()}</Chip>
		<Chip tone="check">{m.styleguide_chip_check()}</Chip>
		<Chip tone="practice">{m.styleguide_chip_practice()}</Chip>
		<Chip tone="xp" solid>{m.styleguide_chip_xp()}</Chip>
		<Chip tone="streak" solid>{m.styleguide_chip_streak()}</Chip>
		<Chip tone="mastered" solid>{m.styleguide_chip_mastered()}</Chip>
	</div>
</section>

<section aria-labelledby="content-heading" class="mt-12">
	<h2 id="content-heading" class="text-heading">{m.styleguide_content_heading()}</h2>
	<div class="mt-4 max-w-3xl">
		<Card>
			<RenderedContent html={data.sample} lang={data.language} />
		</Card>
	</div>
</section>
