import { createHash } from 'node:crypto';
/** The kinds of chunk (docs 05, `source_chunk.kind`). */
export const chunkKinds = ['text', 'definition', 'theorem', 'example', 'task', 'solution'] as const;
export type ChunkKind = (typeof chunkKinds)[number];

export interface SegmentPage {
	number: number;
	markdown: string;
}

export interface Chunk {
	ordinal: number;
	pageFrom: number;
	pageTo: number;
	kind: ChunkKind;
	contentMd: string;
	/** Of the kind and the text, so that an unchanged chunk is recognised. */
	contentHash: string;
}

const labels: [RegExp, ChunkKind][] = [
	[/^(definition|begriff)\b/i, 'definition'],
	[/^(theorem|satz|lemma|lemmata|proposition|korollar|corollary)\b/i, 'theorem'],
	[/^(example|beispiel)\b/i, 'example'],
	[/^(solutions?|l(ö|oe)sung(en)?|musterl(ö|oe)sung)\b/i, 'solution'],
	[/^(tasks?|aufgabe|exercise|problem|übung|uebung)\b/i, 'task']
];

/** The first words of a block without Markdown decoration: heading marks and bold. */
function leadOf(block: string): { lead: string; heading: boolean } {
	const first = block.split('\n', 1)[0]!.trim();
	const heading = /^#{1,6}\s/.test(first);
	const lead = first
		.replace(/^#{1,6}\s+/, '')
		.replace(/^[*_]+/, '')
		.trim();
	return { lead, heading };
}

function kindOfLead(lead: string): ChunkKind | undefined {
	for (const [pattern, kind] of labels) if (pattern.test(lead)) return kind;
	return undefined;
}

interface Block {
	text: string;
	page: number;
}

/** Splits at blank lines outside code fences, remembering the page of each block's first line. */
function blocksOf(pages: readonly SegmentPage[]): Block[] {
	const blocks: Block[] = [];
	for (const page of pages) {
		let lines: string[] = [];
		let fenced = false;
		const flush = () => {
			const text = lines.join('\n').trim();
			if (text !== '') blocks.push({ text, page: page.number });
			lines = [];
		};
		for (const line of page.markdown.replace(/\r\n?/g, '\n').split('\n')) {
			if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
			if (!fenced && line.trim() === '') flush();
			else lines.push(line);
		}
		flush();
	}
	return blocks;
}

export const MAX_CHUNK_CHARACTERS = 2500;

export function hashChunk(kind: string, text: string): string {
	return createHash('sha256').update(kind).update('\0').update(text).digest('hex');
}

/**
 * Splits parsed pages into typed chunks along the document's own structure (docs 06, stage 3).
 * A paragraph that opens with a label (Definition, Theorem, Example, Task, Solution; German
 * too) is a chunk of that kind. A heading that carries such a label opens a chunk that runs
 * to the next heading or label. Running text between them is joined into `text` chunks of at
 * most `MAX_CHUNK_CHARACTERS`. Every chunk has the pages it covers.
 */
export function segmentPages(pages: readonly SegmentPage[]): Chunk[] {
	const chunks: Omit<Chunk, 'ordinal' | 'contentHash'>[] = [];
	let open:
		{ kind: ChunkKind; parts: string[]; from: number; to: number; sticky: boolean } | undefined;

	const close = () => {
		if (!open) return;
		const text = open.parts.join('\n\n').trim();
		if (text !== '') {
			// A long run is cut at paragraph boundaries; each piece keeps the kind.
			let piece: string[] = [];
			let length = 0;
			for (const part of open.parts) {
				if (length > 0 && length + part.length > MAX_CHUNK_CHARACTERS) {
					chunks.push({
						pageFrom: open.from,
						pageTo: open.to,
						kind: open.kind,
						contentMd: piece.join('\n\n')
					});
					piece = [];
					length = 0;
				}
				piece.push(part);
				length += part.length + 2;
			}
			if (piece.length > 0)
				chunks.push({
					pageFrom: open.from,
					pageTo: open.to,
					kind: open.kind,
					contentMd: piece.join('\n\n')
				});
		}
		open = undefined;
	};

	for (const block of blocksOf(pages)) {
		const { lead, heading } = leadOf(block.text);
		const kind = kindOfLead(lead);
		if (kind !== undefined) {
			close();
			open = { kind, parts: [block.text], from: block.page, to: block.page, sticky: heading };
			continue;
		}
		if (heading) {
			close();
			// A heading without a label starts running text; the heading goes with it.
			open = { kind: 'text', parts: [block.text], from: block.page, to: block.page, sticky: false };
			continue;
		}
		if (open && open.sticky) {
			open.parts.push(block.text);
			open.to = block.page;
			continue;
		}
		if (open && open.kind === 'text') {
			open.parts.push(block.text);
			open.to = block.page;
			continue;
		}
		close();
		open = { kind: 'text', parts: [block.text], from: block.page, to: block.page, sticky: false };
	}
	close();

	return chunks.map((chunk, index) => ({
		...chunk,
		ordinal: index + 1,
		contentHash: hashChunk(chunk.kind, chunk.contentMd)
	}));
}
