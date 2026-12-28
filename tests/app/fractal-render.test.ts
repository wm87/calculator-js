import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPEN } from '../../src/core/fractal/codes.ts';
import { parseFixed } from '../../src/core/fractal/fixed.ts';
import { createColorTable, writePixels } from '../../src/core/fractal/palette.ts';
import type { FixedPoint } from '../../src/core/fractal/reference.ts';
import type { RunReport } from '../../src/core/fractal/image-facts.ts';
import type { Scene } from '../../src/core/fractal/scene.ts';
import { shade, SHADING_NAMES } from '../../src/core/fractal/shading.ts';
import { createExposure, expose } from '../../src/fractal/develop.ts';
import type { TileTask } from '../../src/fractal/messages.ts';
import { ReferenceStore } from '../../src/fractal/reference-store.ts';
import { RenderRun, type RunOptions } from '../../src/fractal/render-run.ts';
import { FractalRenderer } from '../../src/fractal/renderer.ts';
import { WorkerPool } from '../../src/fractal/worker-pool.ts';
import {
    browser,
    FakeWorker,
    installBrowser,
    removeBrowser,
    settle,
    until,
} from './fractal-harness.ts';

const at = (re: string, im: string): FixedPoint => ({
    re: parseFixed(re) ?? 0n,
    im: parseFixed(im) ?? 0n,
});
const HOME: Scene = {
    fractal: 'mandelbrot',
    region: { ...at('-0.65', '0'), span: 2.6 },
    seed: at('0', '0'),
};
const RABBIT: Scene = { ...HOME, fractal: 'julia', seed: at('-0.123', '0.745') };
const STYLE = { palette: 'ocean', shading: 'smooth' } as const;

const tileTasks = (): TileTask[] =>
    FakeWorker.log.flatMap((request) => (request.type === 'tile' ? [request.input] : []));

beforeEach(installBrowser);
afterEach(removeBrowser);

/** Rechnet ein Bild fertig und setzt zusammen, was es gemalt hat. */
async function render(options: Partial<RunOptions>): Promise<{
    readonly run: RenderRun;
    readonly report: RunReport;
    readonly pixels: Uint32Array;
}> {
    const size = options.size ?? { width: 40, height: 24 };
    const pixels = new Uint32Array(size.width * size.height);
    const pool = new WorkerPool();
    const reports: RunReport[] = [];
    const run = new RenderRun(
        pool,
        new ReferenceStore(pool),
        {
            channel: 'view',
            scene: HOME,
            size,
            style: STYLE,
            samples: 1,
            keepsValues: true,
            ...options,
        },
        {
            onPaint: (image, left, top) => {
                const source = new Uint32Array(image.data.buffer);
                source.forEach((color, index) => {
                    const [x, y] = [index % image.width, Math.floor(index / image.width)];
                    pixels[(top + y) * size.width + left + x] = color;
                });
            },
            onDone: (report) => reports.push(report),
            onFailure: (error) => {
                throw error;
            },
        },
    );
    await until(() => reports.length > 0);
    const [report] = reports;
    if (report === undefined) throw new Error('Bericht fehlt');
    return { run, report, pixels };
}

describe('Iterationsgrenze', () => {
    it.each([
        ['c = 1/4', at('0.25', '0'), at('0.01', '0.003'), 0.4],
        ['c = −3/4', at('-0.75', '0'), at('-0.51', '0.003'), 0.05],
        ['Siegel-Scheibe', at('-0.390540870218', '-0.586787907347'), at('-0.35', '-0.3'), 0.05],
    ])('%s: Ein Bild ohne jede Entscheidung wird mit der ersten Grenze fertig', async (...view) => {
        const [, seed, center, span] = view;
        const scene: Scene = { fractal: 'julia', region: { ...center, span }, seed };
        const { run, report } = await render({ scene });
        const limits = [...new Set(tileTasks().map(({ limit }) => limit))];
        const [initial = 0] = limits;
        expect(limits).toEqual([initial, 4 * initial, 16 * initial, 64 * initial]);
        expect(report).toMatchObject({ limit: initial, triedLimit: 64 * initial });
        expect(tileTasks().at(-1)?.limit).toBe(initial);
        expect(run.values?.every((value) => value === OPEN)).toBe(true);
    });

    it('steigt weiter, solange der Rand dadurch sichtbar wird', async () => {
        // Neben c = −3/4 + εi entkommen Punkte erst nach etwa π/ε Schritten.
        const scene = { ...HOME, region: { ...at('-0.75', '0.0001'), span: 2e-9 } };
        const { run, report } = await render({ scene });
        expect(report.limit).toBeGreaterThan(Math.PI / 1e-4);
        expect(report.triedLimit).toBe(report.limit);
        expect(run.values?.some((value) => value > 0)).toBe(true);
    });

    it('bleibt im Chaos des Burning Ship bei der vorigen Stufe', async () => {
        const region = { ...at('-0.45', '0.5'), span: 1.25 };
        const size = { width: 160, height: 120 };
        const scene: Scene = { ...HOME, fractal: 'burningShip', region };
        const { report } = await render({ scene, size });
        expect(report.triedLimit).toBe(4 * report.limit);
        expect(report.triedLimit).toBeLessThan(200_000);
        expect(report.gain).toBeGreaterThan(0);
        // Die höhere Grenze galt nur für die Vorschau.
        const limits = tileTasks().filter((task) => task.size.width === size.width);
        expect(new Set(limits.map(({ limit }) => limit))).toEqual(new Set([report.limit]));
    });

    it('verteilt die Vorschau auf mehrere Worker', async () => {
        await render({ size: { width: 600, height: 300 } });
        const [first] = tileTasks();
        const preview = tileTasks().filter(({ size }) => size.width === first?.size.width);
        expect(preview.length).toBeGreaterThan(1);
        expect(new Set(FakeWorker.all.map(({ received }) => received.length > 0))).toEqual(
            new Set([true]),
        );
    });
});

describe('Färben in Streifen', () => {
    it('ergibt dasselbe wie in einem Stück', async () => {
        const value = fc.oneof(
            fc.double({ min: 0, max: 500, noNaN: true }),
            fc.constantFrom(OPEN, -1, -2, -5),
        );
        await fc.assert(
            fc.property(
                fc.constantFrom(...SHADING_NAMES),
                fc.array(value, { minLength: 9, maxLength: 9 }),
                async (shading, tile) => {
                    // Breit genug, dass ein Streifen nur aus wenigen Zeilen besteht
                    const size = { width: 9001, height: 11 };
                    const values = Float64Array.from(
                        { length: size.width * size.height },
                        (_, index) => tile[(index * 7 + Math.floor(index / 13)) % 9] ?? 0,
                    );
                    const options = {
                        shading,
                        scale: { from: 0, spread: 300 },
                        table: createColorTable('fire'),
                        degree: 2,
                        picture: size,
                    };
                    const whole = new Float32Array(3 * values.length);
                    shade(values, size, options, whole);
                    const exposure = createExposure(size);
                    await expose(exposure, values, size, options, () => true, null);
                    expect(exposure.light).toEqual(whole);
                },
            ),
            { numRuns: 12 },
        );
    });

    it('malt in kleinen Stücken und lässt sich dazwischen abbrechen', async () => {
        const size = { width: 864, height: 530 };
        const values = new Float64Array(size.width * size.height).fill(5);
        const options = {
            shading: 'relief',
            scale: { from: 0, spread: 9 },
            table: createColorTable('ocean'),
            degree: 2,
            picture: size,
        } as const;
        const sizes: number[] = [];
        const paint = ({ width, height }: ImageData): void => {
            sizes.push(width * height);
        };
        const exposure = createExposure(size);
        expect(await expose(exposure, values, size, options, () => true, paint)).toBe(true);
        expect(sizes.reduce((sum, area) => sum + area, 0)).toBe(values.length);
        expect(Math.max(...sizes)).toBeLessThanOrEqual(2 ** 15);

        sizes.length = 0;
        const isWanted = (): boolean => sizes.length < 3;
        expect(await expose(exposure, values, size, options, isWanted, paint)).toBe(false);
        expect(sizes).toHaveLength(3);
    });

    it('mittelt alle Durchgänge, auch wenn keine Werte aufgehoben werden', async () => {
        const kept = await render({ samples: 4, scene: RABBIT });
        const frugal = await render({ samples: 4, scene: RABBIT, keepsValues: false });
        expect(frugal.run.values).toBeNull();
        expect(frugal.pixels).toEqual(kept.pixels);
        const single = await render({ samples: 1, scene: RABBIT });
        expect(single.pixels).not.toEqual(kept.pixels);
    });

    it('färbt um wie neu gerechnet', async () => {
        const { run, pixels, report } = await render({ samples: 4, scene: RABBIT });
        const before = pixels.slice();
        const count = tileTasks().length;
        const fire = { palette: 'fire', shading: 'relief' } as const;
        expect(await run.restyle(fire)).toBe(true);
        expect(tileTasks()).toHaveLength(count);
        expect(pixels).not.toEqual(before);
        const again = await render({ samples: 4, scene: RABBIT, style: fire });
        expect(pixels).toEqual(again.pixels);
        expect(report.samples).toBe(4);
    });

    it('schreibt Pixel, die mit der direkten Rechnung übereinstimmen', async () => {
        const { run, pixels } = await render({});
        const { values } = run;
        if (values === null) throw new Error('Werte fehlen');
        const light = new Float32Array(3 * values.length);
        const table = createColorTable('ocean');
        const options = { scale: run.scale, table, degree: 2, picture: run.size };
        shade(values, run.size, { shading: 'smooth', ...options }, light);
        const expected = new Uint32Array(values.length);
        writePixels(light, 1, expected);
        expect(pixels).toEqual(expected);
    });
});

describe('Referenzen', () => {
    it('bleiben für einen langen Export erhalten, auch wenn viele neue dazukommen', async () => {
        const pool = new WorkerPool();
        const references = new ReferenceStore(pool);
        const start = (
            scene: Scene,
            channel: 'export' | 'view',
            side: number,
        ): Promise<RunReport> =>
            new Promise((resolve, reject) => {
                new RenderRun(
                    pool,
                    references,
                    {
                        channel,
                        scene,
                        size: { width: side, height: side },
                        style: STYLE,
                        samples: channel === 'export' ? 4 : 1,
                        keepsValues: false,
                    },
                    { onPaint: () => undefined, onDone: resolve, onFailure: reject },
                );
            });
        const deep = (offset: string): Scene => ({
            ...HOME,
            region: { ...at(`0.${offset}`, '1'), span: 1e-13 },
        });
        const exported = start(deep('0'), 'export', 256);
        await until(() => tileTasks().length > 4);
        // Jeder Ausschnitt liegt zu weit weg, um eine vorhandene Bahn mitzubenutzen.
        for (let index = 1; index <= 7; index += 1) {
            await start(deep(`000000${index}`), 'view', 32);
        }
        const [first] = tileTasks();
        const key = first?.reference?.key;
        const newer = new Set(tileTasks().map(({ reference }) => reference?.key));
        const before = FakeWorker.log.length;
        await exported;
        // Als sieben neuere Bahnen da waren, brauchte der Export seine erste immer noch.
        expect(newer.size).toBe(8);
        const late = FakeWorker.log.slice(before);
        expect(late.some((task) => task.type === 'tile' && task.input.reference?.key === key)).toBe(
            true,
        );
        expect(FakeWorker.all).toHaveLength(3);
    });
});

describe('FractalRenderer', () => {
    const create = () => {
        const canvas = document.createElement('canvas');
        canvas.id = 'fractal-canvas';
        document.body.replaceChildren(canvas);
        const pool = new WorkerPool();
        const [onDone, onFailure] = [vi.fn(), vi.fn()];
        const renderer = new FractalRenderer(
            canvas,
            pool,
            new ReferenceStore(pool),
            'view',
            STYLE,
            {
                onProgress: () => undefined,
                onDone,
                onFailure,
            },
        );
        renderer.samples = 4;
        return { canvas, renderer, onDone, onFailure };
    };
    const busy = (canvas: HTMLElement): string | null => canvas.getAttribute('aria-busy');

    it('gilt beim Umfärben als beschäftigt und behält dabei die Werte', async () => {
        const { canvas, renderer, onDone } = create();
        renderer.render(HOME);
        const run = await renderer.whenDone();
        expect(busy(canvas)).toBe('false');

        renderer.restyle({ palette: 'fire', shading: 'relief' });
        expect(busy(canvas)).toBe('true');
        expect(run.values).not.toBeNull();
        let isReady = false;
        const waiting = renderer.whenDone().then(() => {
            isReady = true;
        });
        // Eine zweite Wahl löst die erste ab, beide zusammen ergeben ein fertiges Bild.
        renderer.restyle({ palette: 'neon', shading: 'filaments' });
        await Promise.resolve();
        expect(isReady).toBe(false);
        await waiting;
        expect(busy(canvas)).toBe('false');
        expect(onDone).toHaveBeenCalledOnce();
        expect(await renderer.whenDone()).toBe(run);
    });

    it('beendet das Umfärben, sobald ein neues Bild beginnt', async () => {
        const { renderer } = create();
        renderer.render(HOME);
        const run = await renderer.whenDone();
        const styled = vi.spyOn(run, 'restyle');
        renderer.restyle({ palette: 'fire', shading: 'relief' });
        renderer.render(RABBIT);
        await expect(styled.mock.results[0]?.value).resolves.toBe(false);
        expect((await renderer.whenDone()).scene).toBe(RABBIT);
    });

    it('meldet ein gescheitertes Bild einmal, lässt niemanden warten und erholt sich', async () => {
        const { canvas, renderer, onFailure } = create();
        FakeWorker.isAutomatic = false;
        renderer.render(HOME);
        await until(() => FakeWorker.busy.length > 0);
        const png = renderer.toPng();
        for (const worker of FakeWorker.busy) worker.crash('Referenz 6 fehlt');
        await expect(png).rejects.toThrow('Referenz 6 fehlt');
        const { signal } = new AbortController();
        const large = renderer.toLargePng(() => undefined, signal);
        await expect(large).rejects.toThrow('Referenz 6 fehlt');
        expect(onFailure).toHaveBeenCalledOnce();
        expect(busy(canvas)).toBe('false');

        FakeWorker.isAutomatic = true;
        renderer.render(RABBIT);
        expect((await renderer.toPng()).scene).toBe(RABBIT);
    });

    it.each([
        ['hoch', { width: 39, height: 84 }, { width: 1783, height: 3840 }],
        ['quer', { width: 48, height: 32 }, { width: 3840, height: 2560 }],
    ])('begrenzt beim großen Export die längere Seite (%s)', async (_, size, expected) => {
        browser.size = size;
        const { renderer } = create();
        renderer.render(HOME);
        await renderer.whenDone();
        FakeWorker.isAutomatic = false;
        const count = tileTasks().length;
        const image = renderer.toLargePng(() => undefined, new AbortController().signal);
        await settle(5);
        const preview = tileTasks().slice(count);
        expect(preview[0]?.size).toEqual({
            width: Math.ceil(expected.width / 8),
            height: Math.ceil(expected.height / 8),
        });
        for (const worker of FakeWorker.busy) worker.crash();
        await expect(image).rejects.toThrow('kaputt');
    });
});
