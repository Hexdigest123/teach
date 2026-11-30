export interface SseMessage {
	event: string | undefined;
	data: string;
}

/** Reads a server-sent event stream. Comments and unknown fields are skipped. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseMessage> {
	const decoder = new TextDecoder();
	const reader = body.getReader();
	let buffer = '';
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			buffer = buffer.replaceAll('\r\n', '\n');
			let end = buffer.indexOf('\n\n');
			while (end !== -1) {
				const message = parseBlock(buffer.slice(0, end));
				buffer = buffer.slice(end + 2);
				if (message) yield message;
				end = buffer.indexOf('\n\n');
			}
		}
		buffer += decoder.decode();
		const last = parseBlock(buffer.replaceAll('\r\n', '\n'));
		if (last) yield last;
	} finally {
		await reader.cancel().catch(() => {});
	}
}

function parseBlock(block: string): SseMessage | undefined {
	let event: string | undefined;
	const data: string[] = [];
	for (const line of block.split('\n')) {
		if (line.startsWith('event:')) event = line.slice(6).trim();
		else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
	}
	return data.length === 0 ? undefined : { event, data: data.join('\n') };
}
