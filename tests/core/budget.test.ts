import { describe, expect, it } from 'vitest';
import {
    affordable,
    BudgetExceeded,
    Memo,
    SharedMemo,
    spend,
    spentSteps,
    withBudget,
} from '../../src/core/budget.ts';

/** Verbraucht `count` Schritte und nennt sich danach fertig. */
function work(count: number): string {
    for (let step = 0; step < count; step += 1) spend();
    return 'fertig';
}
const aborted = (): string => 'abgebrochen';

describe('withBudget', () => {
    it('zählt ohne Budget nichts', () => {
        expect(work(10_000)).toBe('fertig');
        expect(() => {
            spend(Number.MAX_SAFE_INTEGER);
        }).not.toThrow();
    });

    it.each([
        [10, 10, 'fertig'],
        [10, 11, 'abgebrochen'],
        [0, 0, 'fertig'],
    ])('erlaubt mit %s Schritten %s: %s', (budget, steps, expected) => {
        expect(withBudget(budget, () => work(steps), aborted)).toBe(expected);
    });

    it('rechnet den Verbrauch innerer Budgets dem äußeren an', () => {
        const inner = (): string => withBudget(10, () => work(8), aborted);
        const both = (): string => `${inner()} ${inner()}`;
        expect(withBudget(16, both, () => 'außen')).toBe('fertig fertig');
        expect(withBudget(15, both, () => 'außen')).toBe('außen');
    });

    it('bricht innen ab, ohne die äußere Rechnung zu beenden', () => {
        const result = withBudget(
            100,
            () => `${withBudget(10, () => work(50), aborted)}, danach ${work(80)}`,
            () => 'außen',
        );
        expect(result).toBe('abgebrochen, danach fertig');
    });

    it('lässt auch nach einem unendlichen Budget spätere Budgets gelten', () => {
        expect(withBudget(affordable(Infinity, 0.5), () => work(5), aborted)).toBe('fertig');
        expect(withBudget(10, () => work(11), aborted)).toBe('abgebrochen');
    });

    it('reicht andere Fehler durch und stellt den alten Stand wieder her', () => {
        expect(() =>
            withBudget(
                5,
                () => {
                    throw new TypeError('anderer Fehler');
                },
                aborted,
            ),
        ).toThrow('anderer Fehler');
        expect(work(100)).toBe('fertig');
    });

    it('nennt den Verbrauch und einen Anteil am Rest', () => {
        const start = spentSteps();
        work(30);
        expect(spentSteps() - start).toBe(30);
        expect(affordable(500, 0.5)).toBe(500);
        const shares = withBudget(
            100,
            () => {
                const before = affordable(500, 0.5);
                spend(60);
                return [before, affordable(500, 0.5), affordable(10, 0.5)];
            },
            () => [],
        );
        expect(shares).toEqual([50, 20, 10]);
    });

    it('meldet das Ende des Vorrats als eigenen Fehler', () => {
        let caught: unknown = null;
        withBudget(
            1,
            () => {
                try {
                    spend(2);
                } catch (error) {
                    caught = error;
                }
            },
            () => undefined,
        );
        expect(caught).toBeInstanceOf(BudgetExceeded);
    });
});

describe('Memo', () => {
    it('beginnt in jedem Budget leer, damit frühere Rechnungen das Ergebnis nicht ändern', () => {
        const memo = new Memo<number>(10);
        memo.set('a', 1);
        const seen = withBudget(
            10,
            () => {
                const before = memo.get('a');
                memo.set('a', 2);
                const nested = withBudget(
                    5,
                    () => memo.get('a'),
                    () => undefined,
                );
                return [before, nested];
            },
            () => [],
        );
        expect(seen).toEqual([undefined, 2]);
        expect(memo.get('a')).toBe(1);
    });

    it('vergisst alles, wenn er voll ist', () => {
        const memo = new Memo<number>(2);
        for (const [index, key] of ['a', 'b', 'c'].entries()) memo.set(key, index);
        expect(['a', 'b', 'c'].map((key) => memo.get(key))).toEqual([undefined, undefined, 2]);
    });
});

describe('SharedMemo', () => {
    const within = (budget: number, compute: () => string): string =>
        withBudget(budget, compute, aborted);

    it('rechnet nur einmal und zählt trotzdem in jedem Budget', () => {
        const memo = new SharedMemo<string>(10);
        let count = 0;
        const recall = (): string =>
            memo.recall('a', () => {
                count += 1;
                return work(30);
            });
        for (const budget of [30, 29, 30, 29]) {
            expect(within(budget, recall)).toBe(budget < 30 ? 'abgebrochen' : 'fertig');
        }
        expect(count).toBe(1);
        // Im selben Budget kostet der zweite Abruf nichts mehr.
        expect(within(35, () => [recall(), recall(), work(5)].join())).toBe('fertig,fertig,fertig');
    });

    it('zählt gleich viel, ob der Wert schon bekannt war oder nicht', () => {
        const inner = new SharedMemo<string>(10);
        const outer = new SharedMemo<string>(10);
        const compute = (): string =>
            outer.recall('außen', () => {
                spend(7);
                return inner.recall('innen', () => work(20)) + work(3);
            });
        const stepsOf = (): number => {
            const start = spentSteps();
            within(1000, compute);
            return spentSteps() - start;
        };
        expect([stepsOf(), stepsOf(), stepsOf()]).toEqual([30, 30, 30]);
    });

    it.each([
        ['nichts', []],
        ['innen', ['innen']],
        ['außen', ['außen']],
        ['innen, dann außen', ['innen', 'außen']],
        ['außen, dann innen', ['außen', 'innen']],
        ['beides in getrennten Budgets', ['innen', '|', 'außen']],
        ['mitte in einem eigenen Budget', ['mitte', '|', 'innen', 'außen']],
    ])('zählt nach jeder Vorgeschichte gleich viel: %s', (_, history) => {
        const memo = new SharedMemo<string>(10);
        const own = { innen: 100, mitte: 20, außen: 10 };
        const inner = { innen: null, mitte: 'innen', außen: 'mitte' } as const;
        const recall = (key: keyof typeof own): string =>
            memo.recall(key, () => {
                const needed = inner[key];
                if (needed !== null) recall(needed);
                return work(own[key]);
            });
        const isKey = (key: string): key is keyof typeof own => key in own;
        for (const part of history.join().split('|')) {
            within(1000, () => part.split(',').filter(isKey).map(recall).join());
        }
        const stepsOf = (...keys: (keyof typeof own)[]): number => {
            const start = spentSteps();
            within(1000, () => keys.map(recall).join());
            return spentSteps() - start;
        };
        expect(stepsOf('außen')).toBe(130);
        expect(stepsOf('innen', 'außen')).toBe(130);
        expect(stepsOf('außen', 'mitte', 'innen')).toBe(130);
        expect(within(129, () => recall('außen'))).toBe('abgebrochen');
        expect(within(130, () => recall('außen'))).toBe('fertig');
    });

    it.each([[[]], [['innen']], [['außen']]])(
        'zählt einen abgefangenen Abbruch in der Rechnung mit (vorher: %j)',
        (history: string[]) => {
            const memo = new SharedMemo<string>(10);
            const inner = (): string => memo.recall('innen', () => work(50));
            const outer = (): string =>
                memo.recall('außen', () => withBudget(20, inner, aborted) + work(5));
            for (const key of history) within(1000, key === 'innen' ? inner : outer);
            for (let run = 0; run < 3; run += 1) {
                const start = spentSteps();
                expect(within(1000, outer)).toBe('abgebrochenfertig');
                expect(spentSteps() - start).toBe(26);
            }
        },
    );

    it('merkt sich nichts Abgebrochenes und vergisst alles, wenn er voll ist', () => {
        const memo = new SharedMemo<string>(1);
        expect(within(5, () => memo.recall('a', () => work(6)))).toBe('abgebrochen');
        expect(within(5, () => memo.recall('a', () => 'neu'))).toBe('neu');
        expect(within(5, () => memo.recall('b', () => 'b'))).toBe('b');
        expect(within(5, () => memo.recall('a', () => 'noch einmal'))).toBe('noch einmal');
    });
});
