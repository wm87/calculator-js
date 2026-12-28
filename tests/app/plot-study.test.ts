import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseConstant } from '../../src/core/calculus/parse.ts';
import { fromTerm, type Value } from '../../src/core/calculus/value.ts';
import { StudyRunner, TIME_LIMIT_MS, type StudyOutcome } from '../../src/plot/study-runner.ts';
import type { StudyReply } from '../../src/plot/study-worker.ts';
import { study, summarize, type StudyRequest } from '../../src/plot/study.ts';

const constant = (source: string): Value => fromTerm(parseConstant(source, 'x'));

const request = (...sources: string[]): StudyRequest => ({
    sources,
    ans: null,
    from: constant('-3'),
    to: constant('3'),
});

/** Worker, der auf Abruf antwortet. Nachrichten laufen wie im Browser durch das Klonen. */
class FakeWorker extends EventTarget {
    static all: FakeWorker[] = [];
    readonly received: StudyRequest[] = [];
    isTerminated = false;

    constructor() {
        super();
        FakeWorker.all.push(this);
    }

    static get last(): FakeWorker {
        const worker = FakeWorker.all.at(-1);
        if (worker === undefined) throw new Error('Kein Worker gestartet');
        return worker;
    }

    postMessage(message: StudyRequest): void {
        this.received.push(structuredClone(message));
    }
    terminate(): void {
        this.isTerminated = true;
    }
    load(): void {
        this.#reply({ type: 'ready' });
    }
    answer(): void {
        const next = this.received.at(-1);
        if (next !== undefined) this.#reply({ type: 'done', study: study(next) });
    }
    crash(): void {
        this.dispatchEvent(new Event('error'));
    }
    #reply(data: StudyReply): void {
        this.dispatchEvent(new MessageEvent('message', { data: structuredClone(data) }));
    }
}

let outcomes: StudyOutcome[] = [];
const collect = (outcome: StudyOutcome): void => {
    outcomes.push(outcome);
};

beforeEach(() => {
    vi.useFakeTimers();
    outcomes = [];
    FakeWorker.all = [];
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('Kurvendiskussion im Worker', () => {
    beforeEach(() => {
        vi.stubGlobal('Worker', FakeWorker);
    });

    it('liefert dasselbe wie im selben Thread und behält den Worker', () => {
        const runner = new StudyRunner();
        runner.run(request('x³-3x', 'x'), collect);
        FakeWorker.last.load();
        expect(outcomes).toEqual([]);
        FakeWorker.last.answer();
        expect(outcomes).toEqual([study(request('x³-3x', 'x'))]);
        runner.run(request('x²'), collect);
        FakeWorker.last.answer();
        expect(FakeWorker.all).toHaveLength(1);
        expect(outcomes).toHaveLength(2);
        vi.advanceTimersByTime(TIME_LIMIT_MS);
        expect(outcomes).toHaveLength(2);
        expect(FakeWorker.last.isTerminated).toBe(false);
    });

    it('bricht den alten Auftrag wirklich ab, wenn ein neuer kommt', () => {
        const runner = new StudyRunner();
        runner.run(request('tan(x²)'), collect);
        const first = FakeWorker.last;
        first.load();
        runner.run(request('x'), collect);
        expect(first.isTerminated).toBe(true);
        first.answer();
        expect(outcomes).toEqual([]);
        FakeWorker.last.load();
        FakeWorker.last.answer();
        expect(outcomes).toHaveLength(1);
        runner.run(request('x'), collect);
        runner.cancel();
        runner.cancel();
        vi.advanceTimersByTime(2 * TIME_LIMIT_MS);
        expect(outcomes).toHaveLength(1);
    });

    it('gibt nach der Zeitgrenze auf und ist danach wieder bereit', () => {
        const runner = new StudyRunner();
        runner.run(request('tan(x²)'), collect);
        const first = FakeWorker.last;
        first.load();
        vi.advanceTimersByTime(TIME_LIMIT_MS);
        expect(outcomes).toEqual(['timeout']);
        expect(first.isTerminated).toBe(true);
        runner.run(request('x'), collect);
        FakeWorker.last.load();
        FakeWorker.last.answer();
        expect(outcomes).toHaveLength(2);
    });

    it('meldet einen Absturz und rechnet ohne ladbaren Worker selbst', () => {
        const runner = new StudyRunner();
        runner.run(request('x'), collect);
        FakeWorker.last.load();
        FakeWorker.last.crash();
        expect(outcomes).toEqual(['failed']);
        runner.run(request('x'), collect);
        FakeWorker.last.crash();
        vi.advanceTimersByTime(1);
        expect(outcomes[1]).toEqual(study(request('x')));
    });

    it('nimmt ein exaktes ANS mit', () => {
        const ans = fromTerm(parseConstant('√2', 'ANS'));
        new StudyRunner().run({ ...request('x²-Ans²'), ans }, collect);
        FakeWorker.last.load();
        FakeWorker.last.answer();
        const [outcome] = outcomes;
        if (typeof outcome !== 'object') throw new Error('Kein Ergebnis');
        expect(outcome.discussions[0]?.zeros.map(({ x }) => x.exact === null)).toEqual([
            false,
            false,
        ]);
    });
});

describe('Kurvendiskussion ohne Worker', () => {
    it('rechnet nach dem Zeichnen und lässt sich vorher abbrechen', () => {
        const runner = new StudyRunner();
        runner.run(request('x'), collect);
        runner.cancel();
        vi.advanceTimersByTime(10);
        expect(outcomes).toEqual([]);
        runner.run(request('x'), collect);
        expect(outcomes).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(outcomes).toHaveLength(1);
    });

    it('meldet unerwartete Fehler, statt ewig zu rechnen', () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        new StudyRunner().run(request('foo(x)'), collect);
        vi.advanceTimersByTime(1);
        expect(outcomes).toEqual(['failed']);
        expect(log).toHaveBeenCalledOnce();
    });
});

describe('Kurzfassung', () => {
    it.each([
        [['x³-3x'], 'Graph gezeichnet, gefunden: 3 Nullstellen, 2 Extrempunkte, 1 Wendepunkt.'],
        [['1/x', 'x'], 'Graph gezeichnet, gefunden: 1 Nullstelle, 1 Polstelle, 2 Schnittpunkte.'],
        [['e^x'], 'Graph gezeichnet, keine besonderen Punkte gefunden.'],
    ])('von %j', (sources, expected) => {
        expect(summarize(study(request(...sources)))).toBe(expected);
    });
});
