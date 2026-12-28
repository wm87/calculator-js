import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFixed, toFixed } from '../../src/core/fractal/fixed.ts';
import type { Scene } from '../../src/core/fractal/scene.ts';
import type { StoredReference, TileTask } from '../../src/fractal/messages.ts';
import { ReferenceStore } from '../../src/fractal/reference-store.ts';
import { GRACE_MS, RETRY_MS, WorkerPool, type Job } from '../../src/fractal/worker-pool.ts';
import { FakeWorker, installBrowser, removeBrowser, settle } from './fractal-harness.ts';

const SIZE = { width: 4, height: 4 };
const SCENE: Scene = {
    fractal: 'mandelbrot',
    region: { re: 0n, im: 0n, span: 1 },
    seed: { re: 0n, im: 0n },
};

const tileTask = (limit = 1, key: number | null = null): TileTask => ({
    scene: SCENE,
    size: SIZE,
    tile: { x: 0, y: 0, ...SIZE },
    shift: { x: 0, y: 0 },
    limit,
    reference: key === null ? null : { key, reach: 1 },
});
/** Der Verteiler liest die Bahn nicht, er reicht sie nur weiter. */
const referenceOf = (key: number): StoredReference => ({ key, reference: {} as never });
const limitOf = ({ task }: FakeWorker): number | null =>
    task?.type === 'tile' ? task.input.limit : null;

const ignore = (): void => undefined;

const useFakeTimeouts = (): void => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
};

/** Drei Worker, die auf Abruf antworten */
async function createPool(): Promise<WorkerPool> {
    FakeWorker.isAutomatic = false;
    const pool = new WorkerPool();
    await settle(3);
    return pool;
}

/** Vorhaben, das mitzählt, was ihm gemeldet wird */
class Plan {
    readonly #job: Job;
    readonly #asked: number;
    #answered = 0;
    #failures = 0;
    #isCancelled = false;
    #hasLateNews = false;

    constructor(pool: WorkerPool, count: number) {
        this.#asked = count;
        this.#job = pool.open('view', () => {
            this.#hasLateNews ||= this.#isOver;
            this.#failures += 1;
        });
        for (let index = 0; index < count; index += 1) {
            this.#job.run('tile', tileTask(), () => {
                this.#hasLateNews ||= this.#isOver;
                this.#answered += 1;
            });
        }
    }

    get #isOver(): boolean {
        return this.#isCancelled || this.#failures > 0;
    }

    /** Alles beantwortet oder abgebrochen oder einmal gescheitert, und danach war Ruhe. */
    get isRight(): boolean {
        return !this.#hasLateNews && (this.#isOver || this.#answered === this.#asked);
    }

    cancel(): void {
        this.#job.cancel();
        this.#isCancelled = true;
    }
}

beforeEach(installBrowser);
afterEach(removeBrowser);

describe('WorkerPool', () => {
    it('vergibt Aufträge erst an geladene Worker und nach Wichtigkeit', async () => {
        FakeWorker.isAutomatic = false;
        const pool = new WorkerPool();
        const [images, exports] = [pool.open('view', ignore), pool.open('export', ignore)];
        for (const limit of [1, 2]) exports.run('tile', tileTask(limit), ignore);
        for (const limit of [3, 4]) images.run('tile', tileTask(limit), ignore);
        expect(FakeWorker.busy).toHaveLength(0);
        await settle(3);
        expect(FakeWorker.busy.map(limitOf)).toEqual([3, 4, 1]);
    });

    it('ersetzt einen abgestürzten Worker und meldet den Fehler einmal', async () => {
        const pool = await createPool();
        const onFailure = vi.fn();
        const onResult = vi.fn();
        const broken = pool.open('view', onFailure);
        for (let limit = 1; limit <= 10; limit += 1) broken.run('tile', tileTask(limit), onResult);
        const other = vi.fn();
        pool.open('export', ignore).run('tile', tileTask(99), other);

        const crashed = FakeWorker.busy;
        for (const worker of crashed) worker.crash('Referenz 6 fehlt');
        await settle(3);
        expect(onFailure).toHaveBeenCalledExactlyOnceWith(new Error('Referenz 6 fehlt'));
        expect(crashed.map(({ isTerminated }) => isTerminated)).toEqual([true, true, true]);
        expect(FakeWorker.alive).toHaveLength(3);
        expect(FakeWorker.busy.map(limitOf)).toEqual([99]);
        FakeWorker.busy[0]?.answer('fertig');
        expect(other).toHaveBeenCalledExactlyOnceWith('fertig');
        expect(onResult).not.toHaveBeenCalled();
    });

    it('lässt ein Vorhaben scheitern, wenn sein Ergebnis nicht zu verarbeiten ist', async () => {
        const pool = await createPool();
        const onFailure = vi.fn();
        pool.open('view', onFailure).run('tile', tileTask(), () => {
            throw new RangeError('kein Speicher');
        });
        FakeWorker.busy[0]?.answer('x');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith(new RangeError('kein Speicher'));
        const next = vi.fn();
        pool.open('view', ignore).run('tile', tileTask(), next);
        FakeWorker.busy[0]?.answer('y');
        expect(next).toHaveBeenCalledExactlyOnceWith('y');
    });

    it('meldet, wenn kein Worker lädt, und versucht es beim nächsten Auftrag neu', async () => {
        FakeWorker.canLoad = false;
        const pool = new WorkerPool();
        const onFailure = vi.fn();
        pool.open('view', onFailure).run('tile', tileTask(), ignore);
        await settle(5);
        expect(onFailure).toHaveBeenCalledOnce();
        expect(FakeWorker.all).toHaveLength(3);
        expect(FakeWorker.alive).toHaveLength(0);

        FakeWorker.canLoad = true;
        const onResult = vi.fn();
        pool.open('view', ignore).run('tile', tileTask(2), onResult);
        await settle(5);
        expect(onResult).toHaveBeenCalledOnce();
    });

    it('beendet abgebrochene Rechnungen nach einer Frist', async () => {
        const pool = await createPool();
        useFakeTimeouts();
        const [onFailure, onResult] = [vi.fn(), vi.fn()];
        const job = pool.open('view', onFailure);
        for (let limit = 1; limit <= 9; limit += 1) job.run('tile', tileTask(limit), onResult);
        const [quick, ...slow] = FakeWorker.busy;
        job.cancel();
        job.run('tile', tileTask(10), onResult);

        const next = vi.fn();
        pool.open('view', ignore).run('tile', tileTask(50), next);
        expect(FakeWorker.busy.map(limitOf)).toEqual([3, 2, 1]);
        // Wer rechtzeitig fertig wird, behält seine Tabellen und übernimmt den nächsten Auftrag.
        quick?.answer('alt');
        expect(quick === undefined ? null : limitOf(quick)).toBe(50);

        vi.advanceTimersByTime(GRACE_MS);
        // Beendet wird erst, wenn die neuen Worker geladen sind.
        expect(FakeWorker.alive).toHaveLength(5);
        await settle(3);
        expect(quick?.isTerminated).toBe(false);
        expect(slow.map(({ isTerminated }) => isTerminated)).toEqual([true, true]);
        expect(FakeWorker.alive).toHaveLength(3);
        // Verspätete Nachrichten eines ersetzten Workers haben keine Wirkung.
        for (const worker of slow) worker.answer('zu spät');
        quick?.answer('neu');
        expect(next).toHaveBeenCalledExactlyOnceWith('neu');
        expect(onResult).not.toHaveBeenCalled();
        expect(onFailure).not.toHaveBeenCalled();
    });

    it('behält Worker, für die sich kein neuer laden lässt, und versucht es später wieder', async () => {
        const pool = await createPool();
        const workers = FakeWorker.all;
        useFakeTimeouts();
        FakeWorker.canLoad = false;
        const job = pool.open('view', ignore);
        for (const limit of [1, 2, 3]) job.run('tile', tileTask(limit), ignore);
        job.cancel();
        const onResult = vi.fn();
        pool.open('view', ignore).run('tile', tileTask(50), onResult);
        vi.advanceTimersByTime(GRACE_MS);
        await settle(3);
        expect(FakeWorker.alive).toEqual(workers.slice(0, 3));

        // Wer doch noch fertig wird, übernimmt den nächsten Auftrag.
        const [quick, ...stuck] = FakeWorker.busy;
        quick?.answer('alt');
        quick?.answer('neu');
        expect(onResult).toHaveBeenCalledExactlyOnceWith('neu');

        FakeWorker.canLoad = true;
        // Bis zum nächsten Versuch vergeht Zeit, auch wenn neue Aufträge kommen.
        const attempts = FakeWorker.all.length;
        pool.open('view', ignore).run('tile', tileTask(51), ignore);
        expect(FakeWorker.all).toHaveLength(attempts);
        vi.advanceTimersByTime(RETRY_MS);
        await settle(3);
        expect(stuck.map(({ isTerminated }) => isTerminated)).toEqual([true, true]);
        expect(quick?.isTerminated).toBe(false);
        expect(FakeWorker.alive).toHaveLength(3);
    });

    it('rechnet nach einer Ausnahme mit demselben Worker weiter, wenn kein neuer lädt', async () => {
        const pool = await createPool();
        FakeWorker.canLoad = false;
        for (let round = 1; round <= 3; round += 1) {
            const onFailure = vi.fn();
            const broken = pool.open('view', onFailure);
            for (const limit of [1, 2, 3]) broken.run('tile', tileTask(limit), ignore);
            for (const worker of FakeWorker.busy) worker.crash();
            await settle(3);
            expect(onFailure).toHaveBeenCalledOnce();
        }
        const onResult = vi.fn();
        pool.open('view', ignore).run('tile', tileTask(), onResult);
        FakeWorker.busy[0]?.answer('x');
        expect(onResult).toHaveBeenCalledExactlyOnceWith('x');
        expect(FakeWorker.alive).toHaveLength(3);
    });

    it('lädt mit einem späteren Auftrag nach, was beim Start gefehlt hat', async () => {
        useFakeTimeouts();
        FakeWorker.isAutomatic = false;
        const pool = new WorkerPool();
        for (const worker of FakeWorker.all.slice(1)) worker.crash('404');
        await settle(3);
        expect(FakeWorker.alive).toHaveLength(1);
        vi.advanceTimersByTime(RETRY_MS);
        // Ohne Auftrag wird nichts geladen.
        expect(FakeWorker.all).toHaveLength(3);
        const job = pool.open('view', ignore);
        for (const limit of [1, 2, 3]) job.run('tile', tileTask(limit), ignore);
        await settle(3);
        expect(FakeWorker.busy.map(limitOf)).toEqual([1, 2, 3]);
    });

    it('verliert bei Abbrüchen, Ausnahmen und Störungen weder Worker noch Aufträge', async () => {
        const plans: Plan[] = [];
        let pool: WorkerPool;
        /** Was geschehen kann; die Zahl wählt Worker, Vorhaben oder Dauer aus. */
        const actions: Readonly<Record<string, (number: number) => Promise<void> | void>> = {
            run: (number) => void plans.push(new Plan(pool, 1 + (number % 5))),
            cancel: (number) => plans[number % plans.length]?.cancel(),
            answer: (number) => FakeWorker.busy[number % 3]?.answer('x'),
            crash: (number) => FakeWorker.busy[number % 3]?.crash(),
            connect: () => void (FakeWorker.canLoad = true),
            disconnect: () => void (FakeWorker.canLoad = false),
            wait: (number) => void vi.advanceTimersByTime(20 * number),
            load: () => settle(2),
        };
        const step = fc.tuple(
            fc.constantFrom('run', 'answer', ...Object.keys(actions)),
            fc.nat(99),
        );
        await fc.assert(
            fc.property(fc.array(step, { minLength: 30, maxLength: 90 }), async (steps) => {
                vi.useRealTimers();
                FakeWorker.reset();
                plans.length = 0;
                pool = await createPool();
                useFakeTimeouts();
                for (const [name, number] of steps) {
                    await actions[name]?.(number);
                    expect(FakeWorker.alive.length).toBeGreaterThanOrEqual(3);
                }
                FakeWorker.canLoad = true;
                for (let round = 0; round < 60; round += 1) {
                    vi.advanceTimersByTime(RETRY_MS);
                    await settle(2);
                    for (const worker of FakeWorker.busy) worker.answer('x');
                }
                expect(FakeWorker.alive).toHaveLength(3);
                expect(plans.filter((plan) => !plan.isRight)).toEqual([]);
            }),
            { numRuns: 60 },
        );
    });

    it('gibt jedem Worker die Referenz, bevor er sie braucht, und hält höchstens vier vor', async () => {
        await fc.assert(
            fc.property(
                fc.array(fc.tuple(fc.integer({ min: 1, max: 9 }), fc.nat(2)), { maxLength: 60 }),
                async (steps) => {
                    FakeWorker.reset();
                    const pool = await createPool();
                    const job = pool.open('export', ignore);
                    const check = (): void => {
                        for (const { task, known } of FakeWorker.busy) {
                            const key = task?.type === 'tile' ? task.input.reference?.key : null;
                            expect(known.has(key ?? 0)).toBe(true);
                            expect(known.size).toBeLessThanOrEqual(4);
                        }
                    };
                    for (const [key] of steps) {
                        job.run('tile', tileTask(1, key), ignore, referenceOf(key));
                        check();
                    }
                    for (const [, index] of [...steps, ...steps, ...steps]) {
                        FakeWorker.busy[index]?.answer('x');
                        check();
                    }
                },
            ),
            { numRuns: 40 },
        );
    });
});

describe('ReferenceStore', () => {
    const deep = (offset: number, span = 1e-20): Scene => ({
        ...SCENE,
        region: { re: (parseFixed('-0.75') ?? 0n) + toFixed(offset), im: toFixed(0.1), span },
    });
    const orbits = (): number =>
        FakeWorker.all.flatMap(({ received }) => received).filter(({ type }) => type === 'orbit')
            .length;

    it('rechnet für benachbarte Bilder einer Fahrt nur eine Bahn', async () => {
        const store = new ReferenceStore(await createPool());
        const [first, second] = [vi.fn(), vi.fn()];
        const leave = store.request('view', deep(0), SIZE, { onReady: first, onFailure: ignore });
        store.request('view', deep(1e-20), SIZE, { onReady: second, onFailure: ignore });
        // Das erste Bild ist überholt, das zweite wartet noch auf die Bahn.
        leave();
        expect(orbits()).toBe(1);
        for (const worker of FakeWorker.busy) worker.answer();
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledOnce();

        const third = vi.fn();
        store.request('export', deep(2e-20), SIZE, { onReady: third, onFailure: ignore });
        expect(third).toHaveBeenCalledOnce();
        expect(orbits()).toBe(1);
    });

    it('bricht eine Bahn ab, auf die niemand mehr wartet, und meldet Fehler allen Wartenden', async () => {
        const store = new ReferenceStore(await createPool());
        useFakeTimeouts();
        const unused = vi.fn();
        store.request('view', deep(0), SIZE, { onReady: unused, onFailure: unused })();
        vi.advanceTimersByTime(GRACE_MS);
        await settle(3);
        expect(FakeWorker.busy).toHaveLength(0);
        expect(unused).not.toHaveBeenCalled();

        const onFailure = vi.fn();
        for (const offset of [0, 1e-20]) {
            store.request('view', deep(offset), SIZE, { onReady: unused, onFailure });
        }
        FakeWorker.busy[0]?.crash();
        expect(onFailure).toHaveBeenCalledTimes(2);
        expect(unused).not.toHaveBeenCalled();
    });

    it('prüft beim Eintreffen, ob die Bahn auch zu den übrigen Bildern passt', async () => {
        const store = new ReferenceStore(await createPool());
        const [near, far] = [vi.fn(), vi.fn()];
        store.request('view', deep(0), SIZE, { onReady: near, onFailure: ignore });
        store.request('view', deep(0, 1e-22), SIZE, { onReady: far, onFailure: ignore });
        const [worker] = FakeWorker.busy;
        const reference = {
            family: 'quadratic',
            plane: 'parameter',
            bits: 400,
            // Neben der Bildmitte, aber für das größere Bild noch nah genug
            point: { re: deep(1e-18).region.re, im: deep(0).region.im },
        };
        worker?.answer(reference);
        expect(near).toHaveBeenCalledOnce();
        expect(far).not.toHaveBeenCalled();
        expect(orbits()).toBe(2);
    });
});
