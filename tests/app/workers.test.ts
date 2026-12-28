import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Merkt sich, womit Worker gestartet werden. */
const FakeWorker = vi.fn<new (address: unknown, options: unknown) => object>(
    class {
        readonly isFake = true;
    },
);

const load = async (): Promise<typeof import('../../src/workers.ts').startWorker> =>
    (await import('../../src/workers.ts')).startWorker;

beforeEach(() => {
    vi.resetModules();
    FakeWorker.mockClear();
    vi.stubGlobal('Worker', FakeWorker);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('startWorker', () => {
    it('startet beide Worker als Module, auch ohne Trusted Types', async () => {
        const startWorker = await load();
        startWorker('fractal');
        startWorker('study');
        const [fractal, study] = FakeWorker.mock.calls;
        expect(fractal).toEqual([expect.stringContaining('fractal/worker'), { type: 'module' }]);
        expect(study).toEqual([expect.stringContaining('plot/study-worker'), { type: 'module' }]);
    });

    it('geht durch die eine Richtlinie, die die CSP erlaubt', async () => {
        const createPolicy = vi.fn(
            (_: string, rules: { createScriptURL: (name: string) => string }) => ({
                createScriptURL: (name: string) => ({ trusted: rules.createScriptURL(name) }),
            }),
        );
        vi.stubGlobal('trustedTypes', { createPolicy });
        const startWorker = await load();
        startWorker('fractal');
        startWorker('study');
        expect(FakeWorker.mock.calls.map(([address]) => address)).toEqual([
            { trusted: expect.stringContaining('fractal/worker') as string },
            { trusted: expect.stringContaining('plot/study-worker') as string },
        ]);

        expect(createPolicy).toHaveBeenCalledTimes(1);
        const [[name, rules] = []] = createPolicy.mock.calls;
        expect(readFileSync('vite.config.ts', 'utf8')).toContain(`'trusted-types ${name ?? ''}'`);
        expect(() => rules?.createScriptURL('https://example.org/worker.js')).toThrow(TypeError);
    });
});
