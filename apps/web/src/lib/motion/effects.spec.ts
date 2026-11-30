import { describe, expect, it, vi } from 'vitest';
import { effectOf, noopEffects } from './effects';
import { flyXpChip } from './xp-chip';

describe('noopEffects', () => {
	it('count up to the end value at once', async () => {
		const seen: number[] = [];
		const effect = noopEffects.countUp({ from: 0, to: 85, duration: 600, onUpdate: (v) => seen.push(v) });
		await effect.finished;
		expect(seen).toEqual([85]);
	});

	it('leave the ring at its end offset', async () => {
		const attributes: Record<string, string> = {};
		const circle = { setAttribute: (name: string, value: string) => (attributes[name] = value) };
		await noopEffects.ring(circle as unknown as SVGElement, { duration: 400, from: 264, to: 0 })
			.finished;
		expect(attributes['stroke-dashoffset']).toBe('0');
	});
});

describe('effectOf', () => {
	it('ends once, whether it ran out or was skipped', async () => {
		const stop = vi.fn();
		let finish: () => void = () => {};
		const effect = effectOf((done) => {
			finish = done;
			return stop;
		});
		effect.skip();
		effect.skip();
		finish();
		await effect.finished;
		expect(stop).toHaveBeenCalledTimes(1);
	});

	it('does not stop an effect that has already ended', async () => {
		const stop = vi.fn();
		const effect = effectOf((done) => {
			done();
			return stop;
		});
		await effect.finished;
		effect.skip();
		expect(stop).not.toHaveBeenCalled();
	});
});

describe('flyXpChip', () => {
	const target = {} as Element;
	const flights: unknown[] = [];
	const effects = {
		...noopEffects,
		flyChip: (chip: HTMLElement, options: unknown) => {
			flights.push(options);
			chip.remove();
			return { finished: Promise.resolve(), skip() {} };
		}
	};
	const page = () => {
		const appended: unknown[] = [];
		const chip = {
			dataset: {} as Record<string, string>,
			style: {} as Record<string, string>,
			setAttribute() {},
			textContent: '',
			remove() {}
		};
		const body = { append: (node: unknown) => appended.push(node) };
		vi.stubGlobal('document', {
			createElement: () => chip,
			querySelector: () => target,
			body
		});
		vi.stubGlobal('DOMRect', class {});
		return { appended, chip };
	};

	it('flies at the full setting with a chip that says the amount', async () => {
		const { appended, chip } = page();
		flights.length = 0;
		const result = await flyXpChip({
			amount: 15,
			mode: 'full',
			reducedMotion: false,
			effects,
			duration: 600,
			from: {} as DOMRect
		});
		expect(result).toBe('flew');
		expect(chip.textContent).toBe('+15');
		expect(appended).toHaveLength(1);
		expect(flights).toHaveLength(1);
		vi.unstubAllGlobals();
	});

	it.each([
		['calm', false],
		['off', false],
		['full', true]
	] as const)('does nothing at %s with reduced motion %s', async (mode, reducedMotion) => {
		const { appended } = page();
		flights.length = 0;
		const result = await flyXpChip({ amount: 15, mode, reducedMotion, effects });
		expect(result).toBe('skipped');
		expect(appended).toHaveLength(0);
		expect(flights).toHaveLength(0);
		vi.unstubAllGlobals();
	});

	it('does nothing without a counter to fly to or without an amount', async () => {
		page();
		expect(
			await flyXpChip({ amount: 15, mode: 'full', reducedMotion: false, effects, target: null })
		).toBe('skipped');
		expect(await flyXpChip({ amount: 0, mode: 'full', reducedMotion: false, effects })).toBe(
			'skipped'
		);
		vi.unstubAllGlobals();
	});
});
