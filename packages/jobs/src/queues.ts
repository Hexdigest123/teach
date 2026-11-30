/** The queues of docs/04. Every kind of job belongs to one. */
export const queueNames = [
	'ingest',
	'generate',
	'validate',
	'verdict',
	'mail',
	'schedule'
] as const;
export type QueueName = (typeof queueNames)[number];
