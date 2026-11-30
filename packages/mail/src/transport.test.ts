import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createTcpServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createTlsServer } from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';
import { createSmtpTransport } from './transport';
import type { OutgoingMail } from './transport';
import { MailError } from './validate';
import type { MailConfig } from './types';

const base: MailConfig = { host: '127.0.0.1', port: 2525, secure: false, from: 'teach@localhost' };

const mail: OutgoingMail = {
	to: 'anna@example.org',
	locale: 'de',
	subject: 'Betreff',
	text: 'Text',
	html: '<p>Text</p>'
};

// Nothing listens here, so a rejection with a MailError proves that the check
// ran before any connection was attempted.
const closedPort = 1;

async function listen(server: Server): Promise<number> {
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	return (server.address() as AddressInfo).port;
}

interface FakeSmtp {
	port: number;
	received: string[];
}

const servers: Server[] = [];

/** A server that greets, answers EHLO with the given capabilities and records every line it gets. */
async function startFakeSmtp(capabilities: string[]): Promise<FakeSmtp> {
	const received: string[] = [];
	const server = createTcpServer((socket) => {
		socket.setEncoding('utf8');
		socket.on('error', () => {});
		socket.write('220 fake ESMTP\r\n');
		let buffer = '';
		socket.on('data', (chunk: string) => {
			buffer += chunk;
			const lines = buffer.split('\r\n');
			buffer = lines.pop() ?? '';
			for (const line of lines) {
				received.push(line);
				if (line.startsWith('EHLO')) {
					const replies = ['fake', ...capabilities];
					socket.write(
						replies
							.map((reply, index) => `250${index === replies.length - 1 ? ' ' : '-'}${reply}\r\n`)
							.join('')
					);
				} else if (line === 'STARTTLS') {
					socket.write('454 TLS not available\r\n');
				} else if (line === 'QUIT') {
					socket.end('221 bye\r\n');
				} else {
					socket.write('250 ok\r\n');
				}
			}
		});
	});
	servers.push(server);
	return { port: await listen(server), received };
}

afterEach(() => {
	for (const server of servers.splice(0)) server.close();
});

describe('createSmtpTransport configuration', () => {
	it.each([
		['an empty host', { host: '' }],
		['a host with a space', { host: 'mail example.org' }],
		['a host with a line break', { host: 'mail.example.org\r\nRCPT TO:<eve@example.org>' }],
		['port 0', { port: 0 }],
		['a port above 65535', { port: 65536 }],
		['a fractional port', { port: 25.5 }],
		['a user without a password', { user: 'lettermint' }],
		['a password without a user', { pass: 'secret' }]
	])('rejects %s', (_name, change) => {
		expect(() => createSmtpTransport({ ...base, ...change })).toThrow(MailError);
	});

	it('rejects a sender address that is not a bare address', () => {
		expect(() => createSmtpTransport({ ...base, from: 'Teach <teach@localhost>' })).toThrow(
			MailError
		);
		expect(() =>
			createSmtpTransport({ ...base, from: 'teach@localhost\r\nBcc: eve@example.org' })
		).toThrow(MailError);
	});

	it('does not put the password into an error message', () => {
		try {
			createSmtpTransport({ ...base, user: 'lettermint', pass: 'hunter2', port: 0 });
		} catch (error) {
			expect(String(error)).not.toContain('hunter2');
			return;
		}
		throw new Error('expected an error');
	});
});

describe('send refuses header injection before connecting', () => {
	const transport = createSmtpTransport({ ...base, port: closedPort });

	it.each([
		['a line feed', 'anna@example.org\nBcc: eve@example.org'],
		['a carriage return and line feed', 'anna@example.org\r\nBcc: eve@example.org'],
		['a second recipient', 'anna@example.org,eve@example.org'],
		['a display name', 'Anna <anna@example.org>'],
		['nothing', '']
	])('recipient with %s', async (_name, to) => {
		await expect(transport.send({ ...mail, to })).rejects.toBeInstanceOf(MailError);
	});

	it.each([
		['a line feed', 'Hallo\nBcc: eve@example.org'],
		['a carriage return and line feed', 'Hallo\r\nBcc: eve@example.org'],
		['a carriage return', 'Hallo\rBcc: eve@example.org'],
		['a Unicode line separator', 'Hallo\u2028Bcc: eve@example.org']
	])('subject with %s', async (_name, subject) => {
		await expect(transport.send({ ...mail, subject })).rejects.toMatchObject({
			name: 'MailError',
			reason: 'invalid-header'
		});
	});

	it('locale that is not supported', async () => {
		await expect(
			transport.send({ ...mail, locale: 'en\r\nBcc: eve@example.org' as 'en' })
		).rejects.toBeInstanceOf(MailError);
	});
});

describe('verify', () => {
	it('rejects when nothing listens', async () => {
		const transport = createSmtpTransport({ ...base, port: closedPort });
		await expect(transport.verify()).rejects.toThrow();
		transport.close();
	});

	it('connects without credentials when the server offers no encryption', async () => {
		const smtp = await startFakeSmtp([]);
		const transport = createSmtpTransport({ ...base, port: smtp.port });
		await transport.verify();
		transport.close();
		expect(smtp.received.some((line) => line.startsWith('EHLO'))).toBe(true);
	});

	it('treats an empty user and password as not set', async () => {
		const smtp = await startFakeSmtp(['AUTH PLAIN LOGIN']);
		const transport = createSmtpTransport({ ...base, port: smtp.port, user: '', pass: '' });
		await transport.verify();
		transport.close();
		expect(smtp.received.some((line) => line.startsWith('AUTH'))).toBe(false);
	});

	it('refuses to send credentials over a connection that cannot be encrypted', async () => {
		const smtp = await startFakeSmtp(['AUTH PLAIN LOGIN']);
		const transport = createSmtpTransport({
			...base,
			port: smtp.port,
			user: 'lettermint',
			pass: 'hunter2'
		});
		await expect(transport.verify()).rejects.toThrow();
		transport.close();
		expect(smtp.received.some((line) => line.startsWith('AUTH'))).toBe(false);
		expect(smtp.received.join('\n')).not.toContain('hunter2');
	});
});

const hasOpenssl = (() => {
	try {
		execFileSync('openssl', ['version'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
})();

describe('certificates', () => {
	it.skipIf(!hasOpenssl)('rejects a server with a self-signed certificate', async () => {
		const directory = mkdtempSync(join(tmpdir(), 'teach-mail-'));
		try {
			const keyFile = join(directory, 'key.pem');
			const certFile = join(directory, 'cert.pem');
			execFileSync(
				'openssl',
				[
					...[
						'req',
						'-x509',
						'-newkey',
						'ec',
						'-pkeyopt',
						'ec_paramgen_curve:prime256v1',
						'-nodes'
					],
					...['-keyout', keyFile, '-out', certFile, '-subj', '/CN=localhost', '-days', '1'],
					...['-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1']
				],
				{ stdio: 'ignore' }
			);
			const received: string[] = [];
			const server = createTlsServer(
				{ key: readFileSync(keyFile), cert: readFileSync(certFile) },
				(socket) => {
					socket.on('error', () => {});
					socket.on('data', (chunk: Buffer) => received.push(chunk.toString('utf8')));
					socket.write('220 fake ESMTP\r\n');
				}
			);
			servers.push(server);
			const port = await listen(server);

			const transport = createSmtpTransport({ ...base, port, secure: true });
			await expect(transport.verify()).rejects.toThrow(/self.signed|certificate/i);
			transport.close();
			expect(received).toEqual([]);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});
});
