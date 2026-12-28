import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import {
    domainIn,
    domainOf,
    findGap,
    isDefinedAt,
    isDefinedBeside,
} from '../../../src/core/calculus/existence.ts';
import { parseConstant, parseFunction } from '../../../src/core/calculus/parse.ts';
import { fromTerm } from '../../../src/core/calculus/value.ts';
import { edgySource } from './edgy.ts';

const place = (source: string) => fromTerm(parseConstant(source, 'x'));
const conditionsOf = (source: string) => parseFunction(source).conditions;

describe('Definitionsbereich der eingegebenen Funktion', () => {
    it.each([
        ['x/x', '0', false],
        ['x²/x', '0', false],
        ['x²/x', '1', true],
        ['√x·√x', '-1', false],
        ['√x·√x', '0', true],
        ['e^(ln(x))', '0', false],
        ['sin(asin(x))', '1', true],
        ['sin(asin(x))', '2', false],
        ['x·ln(x)/ln(x)', '1', false],
        // Hier entscheidet keine Gleitkommazahl.
        ['tan(x)', 'π/2', false],
        ['√(x-√2)', '√2', true],
        ['ln(x-√2)', '√2', false],
        ['x·sin(x)/sin(x)', '100π', false],
    ])('%s bei %s: %s', (source, position, expected) => {
        expect(isDefinedAt(conditionsOf(source), place(position))).toBe(expected);
    });

    it('unterscheidet die Seiten eines Randes', () => {
        const sides = (source: string, position: string) =>
            (['below', 'above'] as const).map((side) =>
                isDefinedBeside(conditionsOf(source), parseConstant(position, 'x'), side),
            );
        expect(sides('√x', '0')).toEqual([false, true]);
        expect(sides('asin(x)', '1')).toEqual([true, false]);
        expect(sides('1/x', '0')).toEqual([true, true]);
        expect(sides('√(x²·(x-1))', '0')).toEqual([false, false]);
        // Der Rand liegt nur 4·10⁻¹⁸ neben der Stelle.
        expect(sides('ln(x-1)·√(x-1)', '1+e^(-40)')).toEqual([true, true]);
    });

    const [low, high] = [-Infinity, Infinity];
    it.each<[string, readonly (readonly [number, number])[], boolean]>([
        ['x²', [[low, high]], true],
        [
            '1/x',
            [
                [low, 0],
                [0, high],
            ],
            true,
        ],
        ['√x/(1+x)', [[0, high]], true],
        [
            '√(x²-1)',
            [
                [low, -1],
                [1, high],
            ],
            true,
        ],
        ['ln((1+x)/(1-x))', [[-1, 1]], true],
        ['asin(x/3)', [[-3, 3]], true],
        [
            '√(x²·(x-1))',
            [
                [0, 0],
                [1, high],
            ],
            true,
        ],
        ['√(-1-x²)', [], true],
        // Auf einem ganzen Abschnitt null: Bewiesen ist die Liste der Ränder dann nicht.
        ['1/(|x|-x)', [[low, 0]], false],
        // Diese Bedingungen sind für jedes x erfüllt, auch wo sie ihren Rand berühren.
        ['√(1+sin(x))', [[low, high]], true],
        [
            'asin(cos(1/(x-1)))',
            [
                [low, 1],
                [1, high],
            ],
            true,
        ],
        // Periodisch, gezeigt wird nur die Umgebung der Null.
        ['√(9-(2+sin(x))²)', [[-10, 10]], false],
    ])('von %s besteht aus diesen Stücken', (source, expected, isComplete) => {
        const domain = domainOf(conditionsOf(source));
        expect(domain?.parts).toEqual(expected.map(([from, to]) => ({ from, to })));
        expect(domain?.isComplete).toBe(isComplete);
    });

    it('nennt einen Bereich nicht bewiesen, wenn eine Probe unentschieden bleibt', () => {
        // Der Wert ist zu groß, um sein Vorzeichen zu bestimmen; tatsächlich ist f nirgends erklärt.
        expect(domainOf(conditionsOf('ln(x-e^(e^(x²+60)))'))?.isComplete).toBe(false);
    });

    it('findet auch Ränder, die nur gerundet bekannt sind', () => {
        const parts = domainOf(conditionsOf('1/(x³+x-1)'))?.parts ?? [];
        expect(parts).toHaveLength(2);
        expect(parts[0]?.to).toBeCloseTo(0.6823278, 6);
    });

    it('wiederholt sich beim Logarithmus des Sinus', () => {
        const parts = domainOf(conditionsOf('ln(sin(x))'))?.parts ?? [];
        expect(parts.map(({ from }) => from / Math.PI)).toEqual(
            [-10 / Math.PI, -2, 0, 2].map((value) => expect.closeTo(value, 12) as number),
        );
    });

    it.each<[string, number, number, number | null]>([
        ['√x', -1, 1, -0.5],
        ['√x', 0, 5, null],
        ['√(1-x)', 0, 5, 3],
        ['√(1-x)', 0, high, 2],
        ['asin(x)', low, 1, -2],
        ['asin(x)', -1, high, 2],
        ['1/x', -1, high, null],
        ['1/(|x|-x)', -2, 1, 0.5],
        // Unendlich viele einzelne Lücken verdecken keinen fehlenden Abschnitt.
        ['cos(x)/cos(x)·ln(|x|-1)', low, 0.5, -0.25],
        ['cos(x)/cos(x)', low, high, null],
        // Von einem periodischen Term genügt eine Periode.
        ['√(sin(x))', 0, 1e4, 1.5 * Math.PI],
        ['√(sin(x))', low, high, 1.5 * Math.PI],
        ['√(cos(x)+0,9999)', low, high, Math.PI],
        ['√(1+sin(x))', low, high, null],
    ])('hat bei %s zwischen %d und %d eine Lücke um %s', (source, from, to, expected) => {
        const gap = findGap(conditionsOf(source), { from, to });
        if (expected === null) expect(gap).toBeNull();
        else expect(gap).toBeCloseTo(expected, 9);
    });

    it('findet Lücken auch mit Stichproben, wo es zu viele Ränder für eine Liste gibt', () => {
        const gap = findGap(conditionsOf('√(sin(x²))'), { from: 0, to: 1e4 }) ?? NaN;
        expect(Math.sin(gap ** 2)).toBeLessThan(0);
    });

    it.each(['asin(sin(x)³·cos(x²))', 'ln(sin(x)+cos(x²)+1/2)', '√(1-Si(x)²)', 'ln(Si(x)-1)'])(
        'wird bei %s nicht beliebig lange gesucht',
        (source) => {
            const conditions = conditionsOf(source);
            const start = spentSteps();
            domainOf(conditions);
            expect(spentSteps() - start).toBeLessThan(600_000);
        },
    );

    it('stimmt mit den Werten der eingegebenen Funktion überein', async () => {
        const interval = { from: -3, to: 3 };
        await fc.assert(
            fc.property(edgySource, ({ source, f }) => {
                const conditions = conditionsOf(source);
                for (const x of [-2, -1, 0, 0.5, 1, 2]) {
                    const isDefined = isDefinedAt(conditions, place(String(x)));
                    expect(isDefined, `${source} bei ${x}`).toBe(Number.isFinite(f(x)));
                }
                const { parts } = domainIn(conditions, interval);
                for (let x = -2.983; x < 3; x += 0.0731) {
                    const isInside = parts.some(({ from, to }) => from <= x && x <= to);
                    expect(isInside, `${source} bei ${x}`).toBe(Number.isFinite(f(x)));
                }
            }),
            { numRuns: 150 },
        );
    });
});
