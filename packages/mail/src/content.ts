import type { MessageData, MessageKind } from './types';

/** The name the messages use for the application. */
export const productName = 'teach';

/**
 * One message, independent of format. The text part and the HTML part are both
 * built from this, so they say the same and every value is escaped in one place.
 */
export type Block =
	| { type: 'paragraph'; text: string }
	| { type: 'code'; value: string }
	/** A link with a label and, for the HTML part, a sentence that introduces the plain link. */
	| { type: 'action'; label: string; url: string; fallback: string };

export interface Content {
	subject: string;
	heading: string;
	blocks: Block[];
	footer: string;
}

/** The wording of every message in one language. */
export type Copy = { [K in MessageKind]: (data: MessageData[K]) => Content };
