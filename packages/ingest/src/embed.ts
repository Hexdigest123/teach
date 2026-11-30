import type { CallContext } from '@teach/llm';
import { ModelFailure, failureKind, type ModelGateway } from './model';

/**
 * The size of every embedding of an instance: it is the dimension of `source_chunk.embedding`.
 * 1024 is what Mistral's embedding model returns; a slot on a model with another size is
 * refused by `embedder` instead of being stored.
 */
export const EMBEDDING_DIMENSIONS = 1024;

export const EMBED_BATCH = 64;

/** Embeds texts. One vector of `EMBEDDING_DIMENSIONS` per text, in order. */
export type Embedder = (texts: string[]) => Promise<number[][]>;

export const embedPrompt = { id: 'ingest.embed', version: 1 } as const;

/** The embedder of the `embed` slot, in batches. */
export function gatewayEmbedder(gateway: ModelGateway, context: CallContext): Embedder {
	return async (texts) => {
		const out: number[][] = [];
		for (let start = 0; start < texts.length; start += EMBED_BATCH) {
			const batch = texts.slice(start, start + EMBED_BATCH);
			const result = await gateway.embed({ prompt: embedPrompt, texts: batch, context });
			if (!result.ok)
				throw new ModelFailure(
					failureKind(result.reason),
					result.reason,
					`The embed model failed: ${result.reason}`
				);
			for (const vector of result.vectors) {
				if (vector.length !== EMBEDDING_DIMENSIONS)
					throw new ModelFailure(
						'config',
						'slot_misconfigured',
						`The embed model returns ${vector.length} numbers; the instance stores ${EMBEDDING_DIMENSIONS}`
					);
			}
			out.push(...result.vectors);
		}
		return out;
	};
}

function hash32(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i += 1) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h >>> 0;
}

const stopwords = new Set(
	'the is are of to and with in on a an be as at by for it its that this we or not if then der die das und ist sind von zu mit in ein eine'.split(
		' '
	)
);

/**
 * A local embedder for tests: words and letter triples hashed into the dimensions, stop words
 * left out, so that texts that share their content words are close and texts that do not are
 * not. Deterministic, no network.
 */
export function fakeEmbedding(text: string): number[] {
	const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
	const lower = text.toLocaleLowerCase('de');
	for (const word of lower
		.split(/[^\p{L}\p{N}]+/u)
		.filter((w) => w.length > 1 && !stopwords.has(w))) {
		vector[hash32(word) % EMBEDDING_DIMENSIONS]! += 1;
		const padded = `^${word}$`;
		for (let i = 0; i + 3 <= padded.length; i += 1)
			vector[hash32(padded.slice(i, i + 3)) % EMBEDDING_DIMENSIONS]! += 0.3;
	}
	const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
	return norm === 0 ? vector : vector.map((x) => x / norm);
}

export const fakeEmbedder: Embedder = (texts) => Promise.resolve(texts.map(fakeEmbedding));

export function cosine(a: readonly number[], b: readonly number[]): number {
	let dot = 0;
	let na = 0;
	let nb = 0;
	for (let i = 0; i < a.length; i += 1) {
		dot += a[i]! * b[i]!;
		na += a[i]! * a[i]!;
		nb += b[i]! * b[i]!;
	}
	return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
