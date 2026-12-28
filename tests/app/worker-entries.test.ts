import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reply, Request } from '../../src/fractal/messages.ts';
import type { StudyReply } from '../../src/plot/study-worker.ts';
import { study, type StudyRequest } from '../../src/plot/study.ts';

/** Die Einstiege der Worker laufen hier im Fenster; ihre Antworten landen in dieser Liste. */
const replies: (readonly [message: unknown, options: unknown])[] = [];
const listeners: (readonly [type: string, listener: EventListener])[] = [];

beforeEach(() => {
    vi.resetModules();
    replies.length = 0;
    vi.stubGlobal('postMessage', (message: unknown, options?: unknown) => {
        replies.push([message, options]);
    });
    vi.stubGlobal('addEventListener', (type: string, listener: EventListener) => {
        listeners.push([type, listener]);
    });
});
afterEach(() => {
    listeners.length = 0;
    vi.unstubAllGlobals();
});

const send = (type: string, data?: unknown): void => {
    const event = new MessageEvent(type, { data });
    for (const [name, listener] of listeners) if (name === type) listener(event);
};

describe('Einstiege der Worker', () => {
    it('rechnet Kurvendiskussionen und meldet sich einmal bereit', async () => {
        await import('../../src/plot/study-worker.ts');
        expect(replies).toEqual([[{ type: 'ready' } satisfies StudyReply, undefined]]);
        const [from, to] = [-1, 1].map((value) => ({ value, exact: null }));
        if (from === undefined || to === undefined) throw new Error('Keine Grenzen');
        const request: StudyRequest = { sources: ['x²'], ans: null, from, to };
        send('message', request);
        expect(replies[1]?.[0]).toEqual({ type: 'done', study: study(request) });
    });

    it('rechnet Kacheln und übergibt ihren Speicher ohne Kopie', async () => {
        await import('../../src/fractal/worker.ts');
        expect(replies).toEqual([[{ type: 'ready' } satisfies Reply, { transfer: [] }]]);
        const forget: Request = { type: 'forget', key: 1 };
        send('message', forget);
        expect(replies).toHaveLength(1);

        const origin = { re: 0n, im: 0n };
        const request: Request = {
            type: 'tile',
            input: {
                scene: { fractal: 'mandelbrot', region: { ...origin, span: 3 }, seed: origin },
                size: { width: 4, height: 4 },
                tile: { x: 0, y: 0, width: 4, height: 4 },
                shift: { x: 0, y: 0 },
                limit: 50,
                reference: null,
            },
        };
        send('message', request);
        const [message, options] = replies[1] ?? [];
        const { result } = message as { readonly result: Float64Array };
        expect(result).toHaveLength(16);
        expect(options).toEqual({ transfer: [result.buffer] });
    });

    it('lässt einen unlesbaren Auftrag scheitern, statt ihn zu verschlucken', async () => {
        await import('../../src/fractal/worker.ts');
        expect(() => {
            send('messageerror');
        }).toThrow('Auftrag nicht lesbar');
    });
});
