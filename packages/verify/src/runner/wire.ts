/**
 * Values on the wire to and from the runner. Integers and floats are tagged so
 * that big integers and special floats survive JSON exactly. The runner returns
 * these as data; this module only converts, it never compares.
 */

export type Wire =
	| null
	| boolean
	| string
	| { int: string }
	| { float: string }
	| { list: Wire[] }
	| { tuple: Wire[] }
	| { set: Wire[] }
	| { dict: [Wire, Wire][] }
	| { bytes: string }
	| { object: { type: string; repr: string } };

/** A Python float. Plain JS numbers are integers unless wrapped in this. */
export class Float {
	constructor(readonly value: number) {}
}

export class Tuple {
	constructor(readonly items: readonly Plain[]) {}
}

/** A value the runner could not describe; only its type name and a bounded repr. */
export class Opaque {
	constructor(
		readonly type: string,
		readonly repr: string
	) {}
}

export type Plain =
	| null
	| boolean
	| string
	| number
	| bigint
	| Float
	| Tuple
	| Opaque
	| Uint8Array
	| Set<Plain>
	| Map<Plain, Plain>
	| readonly Plain[];

const MAX_DEPTH = 40;

export class WireError extends Error {
	override readonly name = 'WireError';
}

/** Plain value to wire. A JS number must be a safe integer; wrap floats in `Float`. */
export function toWire(value: Plain, depth = 0): Wire {
	if (depth > MAX_DEPTH) throw new WireError('value is nested too deeply');
	const next = depth + 1;
	if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
	if (typeof value === 'bigint') return { int: value.toString() };
	if (typeof value === 'number') {
		if (!Number.isSafeInteger(value)) {
			throw new WireError('a number that is not a safe integer must be wrapped in Float');
		}
		return { int: String(value) };
	}
	if (value instanceof Float) return { float: floatText(value.value) };
	if (value instanceof Tuple) return { tuple: value.items.map((v) => toWire(v, next)) };
	if (value instanceof Uint8Array) return { bytes: Buffer.from(value).toString('base64') };
	if (value instanceof Set) return { set: [...value].map((v) => toWire(v, next)) };
	if (value instanceof Map) {
		return { dict: [...value].map(([k, v]) => [toWire(k, next), toWire(v, next)] as [Wire, Wire]) };
	}
	if (value instanceof Opaque) throw new WireError('an opaque value cannot be sent to the runner');
	if (Array.isArray(value)) return { list: value.map((v) => toWire(v as Plain, next)) };
	throw new WireError('unsupported value');
}

function floatText(value: number): string {
	if (Number.isNaN(value)) return 'nan';
	if (value === Infinity) return 'inf';
	if (value === -Infinity) return '-inf';
	if (Object.is(value, -0)) return '-0.0';
	return String(value);
}

function parseFloatText(text: string): number {
	if (text === 'nan') return NaN;
	if (text === 'inf') return Infinity;
	if (text === '-inf') return -Infinity;
	const parsed = Number(text);
	if (Number.isNaN(parsed)) throw new WireError('not a float');
	return parsed;
}

/** Wire value to plain. Integers become bigint, floats become `Float`. */
export function fromWire(node: Wire, depth = 0): Plain {
	if (depth > MAX_DEPTH) throw new WireError('value is nested too deeply');
	const next = depth + 1;
	if (node === null || typeof node === 'boolean' || typeof node === 'string') return node;
	if ('int' in node) return BigInt(node.int);
	if ('float' in node) return new Float(parseFloatText(node.float));
	if ('list' in node) return node.list.map((v) => fromWire(v, next));
	if ('tuple' in node) return new Tuple(node.tuple.map((v) => fromWire(v, next)));
	if ('set' in node) return new Set(node.set.map((v) => fromWire(v, next)));
	if ('dict' in node)
		return new Map(node.dict.map(([k, v]) => [fromWire(k, next), fromWire(v, next)]));
	if ('bytes' in node) return new Uint8Array(Buffer.from(node.bytes, 'base64'));
	return new Opaque(node.object.type, node.object.repr);
}

/** Checks that untrusted JSON is a well-formed wire value. */
export function isWire(node: unknown, depth = 0): node is Wire {
	if (depth > MAX_DEPTH) return false;
	if (node === null || typeof node === 'boolean' || typeof node === 'string') return true;
	if (typeof node !== 'object' || Array.isArray(node)) return false;
	const entries = Object.entries(node);
	if (entries.length !== 1) return false;
	const [tag, body] = entries[0] as [string, unknown];
	const next = depth + 1;
	switch (tag) {
		case 'int':
			return typeof body === 'string' && /^-?\d+$/.test(body);
		case 'float':
			return typeof body === 'string';
		case 'bytes':
			return typeof body === 'string';
		case 'list':
		case 'tuple':
		case 'set':
			return Array.isArray(body) && body.every((v) => isWire(v, next));
		case 'dict':
			return (
				Array.isArray(body) &&
				body.every(
					(pair) =>
						Array.isArray(pair) &&
						pair.length === 2 &&
						isWire(pair[0], next) &&
						isWire(pair[1], next)
				)
			);
		case 'object': {
			const obj = body as { type?: unknown; repr?: unknown } | null;
			return !!obj && typeof obj.type === 'string' && typeof obj.repr === 'string';
		}
		default:
			return false;
	}
}
