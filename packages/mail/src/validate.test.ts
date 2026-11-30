import { describe, expect, it } from 'vitest';
import { MailError, assertHeaderValue, parseAddress } from './validate';

function catchMailError(run: () => unknown): MailError {
	try {
		run();
	} catch (error) {
		if (error instanceof MailError) return error;
		throw error;
	}
	throw new Error('expected a MailError');
}

describe('parseAddress', () => {
	it.each([
		['a plain address', 'anna@example.org', 'anna@example.org'],
		[
			'dots and a tag',
			'anna.beispiel+teach@uni-musterstadt.example',
			'anna.beispiel+teach@uni-musterstadt.example'
		],
		['an apostrophe', "o'brien@example.org", "o'brien@example.org"],
		['a host without a dot', 'teach@localhost', 'teach@localhost'],
		['an upper case domain', 'Anna@Example.ORG', 'Anna@example.org'],
		['an internationalised domain', 'anna@bücher.example', 'anna@xn--bcher-kva.example']
	])('accepts %s', (_name, input, expected) => {
		expect(parseAddress('to', input)).toBe(expected);
	});

	it.each([
		['an empty string', ''],
		['no at sign', 'anna.example.org'],
		['no local part', '@example.org'],
		['no domain', 'anna@'],
		['two at signs', 'anna@example@example.org'],
		['a space', 'an na@example.org'],
		['a display name', 'Anna <anna@example.org>'],
		['a quoted local part', '"anna"@example.org'],
		['two addresses', 'anna@example.org, bob@example.org'],
		['two addresses with a semicolon', 'anna@example.org;bob@example.org'],
		['a comment', 'anna@example.org (Anna)'],
		['a leading dot', '.anna@example.org'],
		['a double dot', 'anna..b@example.org'],
		['an empty label', 'anna@example..org'],
		['a trailing dot in the domain', 'anna@example.org.'],
		['a leading hyphen in a label', 'anna@-example.org'],
		['an address literal', 'anna@[127.0.0.1]'],
		['a non-ASCII local part', 'änna@example.org'],
		['an underscore in the domain', 'anna@exam_ple.org'],
		['a local part over 64 characters', `${'a'.repeat(65)}@example.org`],
		[
			'an address over 254 characters',
			`anna@${'a'.repeat(61)}.${'b'.repeat(61)}.${'c'.repeat(61)}.${'d'.repeat(61)}.org`
		]
	])('rejects %s', (_name, input) => {
		expect(catchMailError(() => parseAddress('to', input)).reason).toBe('invalid-address');
	});

	it.each([
		['a line feed', 'anna@example.org\nBcc: eve@example.org'],
		['a carriage return and line feed', 'anna@example.org\r\nBcc: eve@example.org'],
		['a trailing line feed', 'anna@example.org\n'],
		['a carriage return in the local part', 'an\rna@example.org'],
		['a null byte', 'anna@example.org\u0000'],
		['a Unicode line separator', 'anna@example.org\u2028Bcc: eve@example.org']
	])('rejects %s before looking at the shape', (_name, input) => {
		expect(catchMailError(() => parseAddress('to', input)).reason).toBe('invalid-header');
	});

	it('names the field and never repeats the value', () => {
		const error = catchMailError(() => parseAddress('to', 'secret-person@'));
		expect(error.message).toBe('to is not a valid email address');
	});
});

describe('assertHeaderValue', () => {
	it('accepts one line of text, including non-ASCII characters', () => {
		expect(() => assertHeaderValue('subject', 'Dein Anmeldecode für teach')).not.toThrow();
	});

	it.each([
		['a line feed', 'one\ntwo'],
		['a carriage return', 'one\rtwo'],
		['a carriage return and line feed followed by a header', 'Hello\r\nBcc: eve@example.org'],
		['a tab', 'one\ttwo'],
		['a null byte', 'one\u0000two'],
		['a next-line character', 'one\u0085two'],
		['a paragraph separator', 'one\u2029two']
	])('rejects %s', (_name, value) => {
		expect(catchMailError(() => assertHeaderValue('subject', value)).reason).toBe('invalid-header');
	});
});
