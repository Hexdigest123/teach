import type { Gateway } from '@teach/llm';
import {
	handwritingMessage,
	handwritingTranscribe,
	type HandwritingKind,
	type HandwritingOutput
} from '@teach/prompts';
import { normaliseTranscription, transcriptionMd, type Transcription } from './structure';

export interface VisionPage {
	mediaType: string;
	bytes: Uint8Array;
}

export interface VisionRequest {
	kind: HandwritingKind;
	/** For the notation only. */
	taskMd: string;
	gapIds: readonly string[];
	pages: readonly VisionPage[];
}

export type VisionResult =
	{ ok: true; output: HandwritingOutput; model: string } | { ok: false; reason: string };

/** Whatever reads the pages. The product's is the `vision` slot of the gateway; the tests have a stub. */
export interface Vision {
	read(request: VisionRequest): Promise<VisionResult>;
}

export type TranscribeResult =
	| { ok: true; transcription: Transcription; md: string; model: string }
	| { ok: false; reason: string };

/** Reads the pages into the structure of the item. Nothing here tidies what the reader returns. */
export async function transcribePhotos(
	vision: Vision,
	request: VisionRequest
): Promise<TranscribeResult> {
	if (request.pages.length === 0) return { ok: false, reason: 'no_pages' };
	const result = await vision.read(request);
	if (!result.ok) return result;
	const transcription = normaliseTranscription(request.kind, result.output, {
		gapIds: request.gapIds,
		pageCount: request.pages.length
	});
	return { ok: true, transcription, md: transcriptionMd(transcription), model: result.model };
}

/** The vision slot of the gateway as a reader. The context names the learner and the answer for the call log. */
export function gatewayVision(
	gateway: Gateway,
	context: NonNullable<Parameters<Gateway['generateObject']>[0]['context']>
): Vision {
	return {
		async read(request) {
			const result = await gateway.generateObject({
				role: 'vision',
				prompt: handwritingTranscribe,
				schema: handwritingTranscribe.output,
				messages: [
					{
						role: 'user',
						content: [
							{
								type: 'text',
								text: handwritingMessage({
									kind: request.kind,
									taskMd: request.taskMd,
									gapIds: request.gapIds,
									pageCount: request.pages.length
								})
							},
							...request.pages.map((page) => ({
								type: 'image' as const,
								mediaType: page.mediaType,
								dataBase64: Buffer.from(page.bytes).toString('base64')
							}))
						]
					}
				],
				context
			});
			if (!result.ok) return { ok: false, reason: `vision_${result.reason}` };
			return { ok: true, output: result.value, model: result.model };
		}
	};
}
