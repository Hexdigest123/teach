export const expressions = ['neutral', 'happy', 'thinking', 'encouraging'] as const;

export type Expression = (typeof expressions)[number];
