<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import Card from '../Card.svelte';

	interface Props {
		days: { day: string; count: number; minutes: number }[];
		overdue?: number;
		later?: number;
		/** The exam date, to say what the chart runs up to. */
		examDate?: string | null;
		headingLevel?: 2 | 3;
		/** What to show before the chart; the page puts its own empty state in place of a chart with nothing due. */
		heading?: string;
	}

	let {
		days,
		overdue = 0,
		later = 0,
		examDate = null,
		headingLevel = 2,
		heading = m.progress_forecast_title()
	}: Props = $props();

	const locale = getLocale();
	const tag = locale === 'de' ? 'de-DE' : 'en-GB';
	// A day is a calendar day; its name does not depend on a time zone.
	const dayFormat = new Intl.DateTimeFormat(tag, {
		weekday: 'short',
		day: 'numeric',
		month: 'short',
		timeZone: 'UTC'
	});
	const monthFormat = new Intl.DateTimeFormat(tag, { month: 'short', timeZone: 'UTC' });
	const monthOf = (day: string) => day.slice(0, 7);
	const fullFormat = new Intl.DateTimeFormat(tag, { dateStyle: 'long', timeZone: 'UTC' });
	const named = (day: string, format: Intl.DateTimeFormat) =>
		format.format(new Date(`${day}T00:00:00Z`));

	// The drawing is always 640 units wide, so that the text keeps its size however many days it shows.
	const WIDTH = 640;
	const TOP = 22;
	const PLOT = 110;
	const slot = $derived(WIDTH / Math.max(1, days.length));
	const barWidth = $derived(Math.min(slot - 8, 36));
	const height = TOP + PLOT + 34;
	const peak = $derived(Math.max(1, ...days.map((day) => day.count)));
	// A label for every day when it fits, else for every n-th.
	const every = $derived(Math.max(1, Math.ceil(26 / slot)));
	const today = $derived(days[0]);
</script>

<!--
	@component
	The workload forecast: checks due per day as a bar chart in the colour of the course (09,
	"Progress"). A heavy day is not coloured differently, and nothing is smoothed. Today holds
	what is overdue. The same numbers are in a list for assistive technology.
-->
<Card as="section" aria-labelledby="forecast-heading">
	<svelte:element this={`h${headingLevel}`} id="forecast-heading" class="heading">
		{heading}
	</svelte:element>
	{#if today !== undefined}
		<p class="today">
			{today.count === 0
				? m.progress_forecast_today_none()
				: today.count === 1
					? m.progress_forecast_today_one({ minutes: today.minutes })
					: m.progress_forecast_today({ count: today.count, minutes: today.minutes })}
		</p>
	{/if}
	<div class="scroll">
		<svg
			viewBox="0 0 {WIDTH} {height}"
			style:min-width="{WIDTH}px"
			role="img"
			aria-label={m.progress_forecast_label({
				from: named(days[0]?.day ?? '1970-01-01', fullFormat),
				to: named(days[days.length - 1]?.day ?? '1970-01-01', fullFormat)
			})}
		>
			<text class="axis" x="0" y="12">{peak}</text>
			<line class="gridline" x1="0" x2={WIDTH} y1={TOP} y2={TOP} />
			<line class="base" x1="0" x2={WIDTH} y1={TOP + PLOT} y2={TOP + PLOT} />
			{#each days as day, index (day.day)}
				{@const bar = (day.count / peak) * PLOT}
				{@const x = index * slot}
				{#if day.count > 0}
					<rect
						class="bar"
						x={x + (slot - barWidth) / 2}
						y={TOP + PLOT - bar}
						width={barWidth}
						height={bar}
						rx="5"
					/>
					{#if slot >= 30}
						<text class="count" x={x + slot / 2} y={TOP + PLOT - bar - 5} text-anchor="middle">
							{day.count}
						</text>
					{/if}
				{/if}
				{#if index % every === 0}
					<text class="label" x={x + slot / 2} y={TOP + PLOT + 18} text-anchor="middle">
						{new Date(`${day.day}T00:00:00Z`).getUTCDate()}
					</text>
				{/if}
				{#if index % every === 0 && (index === 0 || monthOf(day.day) !== monthOf(days[index - every]?.day ?? day.day))}
					<text class="month" x={x + slot / 2} y={TOP + PLOT + 31} text-anchor="middle">
						{monthFormat.format(new Date(`${day.day}T00:00:00Z`))}
					</text>
				{/if}
			{/each}
		</svg>
	</div>
	<ul class="sr-only">
		{#each days as day (day.day)}
			<li>{m.progress_forecast_day({ day: named(day.day, dayFormat), count: day.count })}</li>
		{/each}
	</ul>
	{#if overdue > 0 || later > 0 || examDate !== null}
		<ul class="notes">
			{#if examDate !== null}
				<li>{m.progress_forecast_exam({ date: named(examDate, fullFormat) })}</li>
			{/if}
			{#if overdue > 0}<li>{m.progress_forecast_overdue({ count: overdue })}</li>{/if}
			{#if later > 0}<li>{m.progress_forecast_later({ count: later })}</li>{/if}
		</ul>
	{/if}
</Card>

<style>
	.heading {
		font-size: var(--text-heading);
		font-weight: var(--text-heading--font-weight);
		line-height: var(--text-heading--line-height);
	}

	.today {
		margin-block-start: 0.25rem;
		font-weight: 600;
	}

	.scroll {
		margin-block-start: 1rem;
		overflow-x: auto;
	}

	svg {
		display: block;
		width: 100%;
		height: auto;
	}

	.bar {
		fill: var(--course);
		stroke: var(--course-deep);
		stroke-width: 2;
	}

	.base {
		stroke: var(--line-strong);
		stroke-width: 2;
	}

	.gridline {
		stroke: var(--line);
		stroke-dasharray: 4 4;
	}

	.axis,
	.label,
	.month {
		fill: var(--ink-muted);
		font-size: 11px;
	}

	.count {
		fill: var(--ink);
		font-size: 11px;
		font-weight: 700;
	}

	.notes {
		display: grid;
		gap: 0.25rem;
		margin: 0.75rem 0 0;
		padding: 0;
		list-style: none;
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
</style>
