import type { CallContext } from '@teach/llm';
import { ingestTranscribePage, untrusted } from '@teach/prompts';
import { askObject, type ModelGateway } from '../model';
import type { PageTranscriber } from './types';

function toBase64(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString('base64');
}

/**
 * Reads a page image with the `vision` slot. The text layer goes along as a hint, in a
 * delimited data section like everything that comes from an upload.
 */
export function visionTranscriber(gateway: ModelGateway, context: CallContext): PageTranscriber {
	return {
		async transcribe({ image, pageNumber, textLayer, language }) {
			const value = await askObject(gateway, {
				role: 'vision',
				prompt: ingestTranscribePage,
				context: { ...context, entityKind: 'page', entityId: String(pageNumber) },
				messages: [
					{
						role: 'user',
						content: [
							{ type: 'image', mediaType: 'image/png', dataBase64: toBase64(image) },
							{
								type: 'text',
								text: `Page ${pageNumber}. Language of the course: ${language}.\n\n${untrusted('text layer', textLayer.slice(0, 6000))}`
							}
						]
					}
				]
			});
			return { markdown: value.markdown, legible: value.legible };
		}
	};
}
