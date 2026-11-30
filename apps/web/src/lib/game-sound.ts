/*
 * The three sounds of the game layer, made on the spot from sine tones with WebAudio: no file
 * is loaded. They are short, quiet and never start by themselves: a sound plays only when a
 * handler of a user action asks for it, and only when the person has switched sounds on.
 */

export const soundNames = ['correct', 'finished', 'badge'] as const;
export type SoundName = (typeof soundNames)[number];

export interface Tone {
	/** Hertz. */
	frequency: number;
	/** Seconds after the start of the sound. */
	start: number;
	/** Seconds the tone lasts. */
	length: number;
}

/** The loudest a tone gets, as a share of full scale: a quiet sound. */
export const TONE_GAIN = 0.12;
/** Every sound ends within this many seconds. */
export const MAX_SOUND_SECONDS = 0.7;

export const tones: Record<SoundName, readonly Tone[]> = {
	correct: [
		{ frequency: 659.25, start: 0, length: 0.09 },
		{ frequency: 880, start: 0.08, length: 0.16 }
	],
	finished: [
		{ frequency: 523.25, start: 0, length: 0.14 },
		{ frequency: 659.25, start: 0.12, length: 0.14 },
		{ frequency: 783.99, start: 0.24, length: 0.24 }
	],
	badge: [
		{ frequency: 783.99, start: 0, length: 0.12 },
		{ frequency: 987.77, start: 0.1, length: 0.12 },
		{ frequency: 1318.51, start: 0.2, length: 0.36 }
	]
};

/** The moment a sound ends, in seconds. */
export const soundLength = (name: SoundName): number =>
	Math.max(...tones[name].map((tone) => tone.start + tone.length));

let context: AudioContext | undefined;

/** Plays a sound. Returns false when the browser has no WebAudio or refuses to start it. */
export function playSound(name: SoundName): boolean {
	if (typeof AudioContext === 'undefined') return false;
	try {
		context ??= new AudioContext();
		if (context.state === 'suspended') void context.resume();
		const origin = context.currentTime + 0.01;
		for (const tone of tones[name]) {
			const oscillator = context.createOscillator();
			const gain = context.createGain();
			oscillator.type = 'sine';
			oscillator.frequency.value = tone.frequency;
			const begin = origin + tone.start;
			const end = begin + tone.length;
			// A short rise and a fall, so that the tone does not click.
			gain.gain.setValueAtTime(0, begin);
			gain.gain.linearRampToValueAtTime(TONE_GAIN, begin + 0.015);
			gain.gain.linearRampToValueAtTime(0, end);
			oscillator.connect(gain).connect(context.destination);
			oscillator.start(begin);
			oscillator.stop(end + 0.02);
		}
		return true;
	} catch {
		return false;
	}
}
