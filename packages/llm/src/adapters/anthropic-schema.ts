/**
 * Anthropic's structured output takes a subset of JSON Schema: no numeric bounds, no string
 * lengths and no array sizes beyond `minItems` 0 or 1, and it refuses the whole request when a
 * schema has one. Those keywords are taken out and said in the description instead, so the model
 * still reads them; the gateway checks every answer against the full schema all the same.
 */

const constraints = new Set([
	'minimum',
	'maximum',
	'exclusiveMinimum',
	'exclusiveMaximum',
	'multipleOf',
	'minLength',
	'maxLength',
	'minItems',
	'maxItems',
	'uniqueItems',
	'minProperties',
	'maxProperties'
]);

/** Keywords whose value is a map from a name to a schema. */
const schemaMaps = new Set(['properties', '$defs', 'definitions', 'patternProperties']);
/** Keywords whose value is one schema. */
const schemaValues = new Set(['items', 'additionalProperties', 'not', 'contains', 'propertyNames']);
/** Keywords whose value is a list of schemas. */
const schemaLists = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function kept(key: string, value: unknown): boolean {
	if (!constraints.has(key)) return true;
	// The one array size Anthropic takes: at least zero or one item.
	return key === 'minItems' && (value === 0 || value === 1);
}

export function anthropicSchema(schema: unknown): unknown {
	if (!isRecord(schema)) return schema;
	const out: Record<string, unknown> = {};
	const notes: string[] = [];
	for (const [key, value] of Object.entries(schema)) {
		if (!kept(key, value)) {
			notes.push(`${key}: ${JSON.stringify(value)}`);
		} else if (schemaMaps.has(key) && isRecord(value)) {
			out[key] = Object.fromEntries(
				Object.entries(value).map(([name, entry]) => [name, anthropicSchema(entry)])
			);
		} else if (schemaValues.has(key)) {
			out[key] = anthropicSchema(value);
		} else if (schemaLists.has(key) && Array.isArray(value)) {
			out[key] = value.map(anthropicSchema);
		} else {
			out[key] = value;
		}
	}
	if (notes.length > 0) {
		const said = `(${notes.join(', ')})`;
		out.description = typeof out.description === 'string' ? `${out.description} ${said}` : said;
	}
	return out;
}
