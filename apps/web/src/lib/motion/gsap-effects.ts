import { gsap } from 'gsap';
import {
	effectOf,
	type BurstOptions,
	type ChipFlightOptions,
	type CountUpOptions,
	type Effect,
	type Effects,
	type FlameOptions,
	type RingOptions
} from './effects';

/**
 * The effects of the celebration layer built with GSAP (decision D-42). This is the only file
 * that imports the library, next to its siblings in this folder; it is loaded on demand and only
 * when the level is `full`, so a calm or reduced-motion session never fetches it. Nothing here
 * draws randomly: the particles leave at fixed angles, so that a burst looks the same each time.
 */
const seconds = (milliseconds: number) => Math.max(milliseconds, 0) / 1000;

const centre = (rect: DOMRect) => ({
	x: rect.left + rect.width / 2,
	y: rect.top + rect.height / 2
});

/** The shortest rotation of a flicker, as a fraction of a turn, repeated and then at rest. */
const MAX_FLICKERS = 3;

function countUp({ from, to, duration, onUpdate }: CountUpOptions): Effect {
	return effectOf((done) => {
		const state = { value: from };
		const tween = gsap.to(state, {
			value: to,
			duration: seconds(duration),
			ease: 'power1.out',
			onUpdate: () => onUpdate(Math.round(state.value)),
			onComplete: () => {
				onUpdate(to);
				done();
			}
		});
		return () => {
			tween.kill();
			onUpdate(to);
		};
	});
}

function flyChip(chip: HTMLElement, options: ChipFlightOptions): Effect {
	return effectOf((done) => {
		const start = centre(options.from);
		const end = centre(options.target.getBoundingClientRect());
		chip.style.position = 'fixed';
		chip.style.left = `${start.x}px`;
		chip.style.top = `${start.y}px`;
		chip.style.translate = '-50% -50%';
		const small = options.small === true;
		const timeline = gsap.timeline({
			onComplete: () => {
				chip.remove();
				done();
			}
		});
		timeline
			.fromTo(
				chip,
				{ x: 0, y: 0, scale: small ? 0.7 : 0.9, opacity: 0 },
				{ scale: small ? 0.8 : 1.1, opacity: 1, duration: seconds(options.duration) * 0.2 }
			)
			.to(chip, {
				x: end.x - start.x,
				y: end.y - start.y,
				scale: small ? 0.5 : 0.7,
				duration: seconds(options.duration) * 0.8,
				ease: 'power2.in'
			});
		if (!small) {
			timeline.fromTo(
				options.target,
				{ scale: 1.14 },
				{ scale: 1, duration: 0.25, ease: 'power2.out', clearProps: 'scale' }
			);
		}
		return () => {
			timeline.kill();
			gsap.set(options.target, { clearProps: 'scale' });
			chip.remove();
		};
	});
}

function burst(container: HTMLElement, options: BurstOptions): Effect {
	return effectOf((done) => {
		const count = Math.max(0, Math.floor(options.count));
		const particles: HTMLElement[] = [];
		for (let i = 0; i < count; i++) {
			const particle = document.createElement('span');
			particle.setAttribute('aria-hidden', 'true');
			particle.dataset.burstParticle = '';
			const size = i % 3 === 0 ? 10 : 7;
			Object.assign(particle.style, {
				position: 'absolute',
				left: '50%',
				top: '50%',
				width: `${size}px`,
				height: `${size}px`,
				marginLeft: `${-size / 2}px`,
				marginTop: `${-size / 2}px`,
				borderRadius: '999px',
				background: options.colours[i % options.colours.length] ?? 'currentColor',
				pointerEvents: 'none'
			});
			container.append(particle);
			particles.push(particle);
		}
		const remove = () => particles.forEach((particle) => particle.remove());
		const reach = Math.min(container.clientWidth, 320) / 2;
		const timeline = gsap.timeline({
			onComplete: () => {
				remove();
				done();
			}
		});
		particles.forEach((particle, i) => {
			const angle = (i / Math.max(count, 1)) * Math.PI * 2;
			const distance = reach * (0.55 + 0.45 * ((i * 7) % 5) / 4);
			timeline.fromTo(
				particle,
				{ x: 0, y: 0, opacity: 1, scale: 1 },
				{
					x: Math.cos(angle) * distance,
					y: Math.sin(angle) * distance,
					opacity: 0,
					scale: 0.4,
					duration: Math.min(seconds(options.duration), 1.2),
					ease: 'power2.out'
				},
				0
			);
		});
		return () => {
			timeline.kill();
			remove();
		};
	});
}

function ring(circle: SVGElement, { duration, from, to }: RingOptions): Effect {
	return effectOf((done) => {
		const tween = gsap.fromTo(
			circle,
			{ attr: { 'stroke-dashoffset': from } },
			{
				attr: { 'stroke-dashoffset': to },
				duration: seconds(duration),
				ease: 'power2.out',
				onComplete: done
			}
		);
		return () => {
			tween.kill();
			circle.setAttribute('stroke-dashoffset', String(to));
		};
	});
}

function flame(element: Element, { flickers }: FlameOptions): Effect {
	return effectOf((done) => {
		const times = Math.min(Math.max(Math.floor(flickers), 0), MAX_FLICKERS);
		if (times === 0) {
			done();
			return;
		}
		const tween = gsap.fromTo(
			element,
			{ scale: 1, rotation: 0, transformOrigin: '50% 90%' },
			{
				scale: 1.12,
				rotation: 4,
				duration: 0.18,
				ease: 'sine.inOut',
				yoyo: true,
				repeat: times * 2 - 1,
				onComplete: () => {
					gsap.set(element, { clearProps: 'scale,rotation,transformOrigin' });
					done();
				}
			}
		);
		return () => {
			tween.kill();
			gsap.set(element, { clearProps: 'scale,rotation,transformOrigin' });
		};
	});
}

export const gsapEffects: Effects = { countUp, flyChip, burst, ring, flame };
