import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { boundsOver, encloseIntegral, type Range } from '../../../src/core/calculus/enclosure.ts';
import { RangeProgram } from '../../../src/core/calculus/range.ts';
import { integer, type Term } from '../../../src/core/calculus/term.ts';
import { parseStatement, solve, type Solution } from '../../../src/core/standard/solve.ts';
import { term } from './arbitrary.ts';
import { encloses, evaluate, read, tryOracle } from './known.ts';
import {
    apply,
    exact,
    fixedPower,
    fractionOf,
    fromDouble,
    minus,
    PI,
    plus,
    ratio,
    taylorAt,
    times,
    toDouble,
    type Big,
    type Estimate,
} from './oracle.ts';

function present<T>(value: T | null | undefined): T {
    if (value == null) throw new Error('ohne Wert');
    return value;
}

const power = (base: Estimate, n: number): Estimate => present(fixedPower(base, BigInt(n), 1n));
const quotient = (a: Estimate, b: Estimate): Estimate => present(ratio(a, b));

/** Die Einschließung enthält den wahren Wert und ist fast so schmal, wie Gleitkommazahlen es zulassen. */
function expectTight(range: Range | null | undefined, value: Estimate): void {
    const { low, high } = present(range);
    expect(encloses({ low, high }, value), `[${low}; ${high}]`).toBe(true);
    expect((high - low) / Math.max(Math.abs(low), Math.abs(high))).toBeLessThan(1e-11);
}

function integralOf(source: string, from: number, to: number): Range {
    const result = encloseIntegral(term(source), integer(from), integer(to));
    if (result.type !== 'enclosed') throw new Error(result.type);
    return result.range;
}

/** f, f′ und f″/2 an der Stelle x, unabhängig vom Rechner */
function seriesAt(f: Term, x: number): readonly Estimate[] {
    const at = (place: Big): Estimate | null => {
        const value = evaluate(f, place);
        if (value === undefined) throw new RangeError('Orakel überfragt');
        return value;
    };
    return tryOracle(() => taylorAt({ source: '', at }, fromDouble(x))) ?? [];
}

/** Produkte und Summen, deren Teile einzeln weit außerhalb der Gleitkommazahlen liegen */
const height = fc.oneof(
    fc.integer({ min: 1, max: 700 }).map(String),
    fc.integer({ min: 1, max: 700 }).map((n) => `(-${n})`),
    fc
        .tuple(fc.integer({ min: -900, max: 900 }), fc.constantFrom(2, 3, 7))
        .map(([n, d]) => `(${n}/${d})`),
);
const number = fc.integer({ min: 2, max: 999 });
const factor = fc.oneof(
    { weight: 3, arbitrary: fc.tuple(number, height).map(([k, n]) => `(1+x/${k})^${n}`) },
    fc.tuple(number, height).map(([k, n]) => `(x+1/${k})^${n}`),
    fc.tuple(number, number, height).map(([a, k, n]) => `(${a}*x+${k})^${n}`),
    fc.tuple(number, height).map(([k, n]) => `(x+10^(-${k}))^${n}`),
    fc.tuple(number, number).map(([k, n]) => `(1+(x/${k})^${n})^(-1)`),
    fc.tuple(number, number).map(([k, n]) => `√((x/${k})^${n}+2)`),
    fc.tuple(number, height).map(([k, n]) => `(${k}·x·(x+1))^${n}`),
    fc.tuple(number, height).map(([k, n]) => `(x/${k})^${n}`),
    fc.tuple(number, height).map(([k, n]) => `${k}^${n}`),
    fc.constantFrom('x', '(x+2)', '10^400', '10^(-400)', 'π^700', '√3', 'e^(-x/50)', '(x+π)^300'),
);
const product = fc
    .array(factor, { minLength: 1, maxLength: 4 })
    .map((factors) => factors.join('·'));
const pair = fc.tuple(product, product);
const highPowers = fc.oneof(
    product,
    pair.map(([a, b]) => `(${a}+${b})^20·${a}`),
    pair.map(([a, b]) => `x/(1+${a}·${b})`),
    fc.tuple(pair, height).map(([[a, b], n]) => `(${a}+${b})^${n}`),
);

describe('Einschließungen mit hohen Potenzen', () => {
    it('enthalten Wert und Ableitungen und sind an einer Stelle eng', async () => {
        const place = fc.double({ min: 0.01, max: 4000, noNaN: true });
        const share = fc.double({ min: 0, max: 1, noNaN: true });
        await fc.assert(
            fc.property(
                highPowers,
                place,
                fc.constantFrom(0, 1e-9, 0.02, 0.6),
                share,
                (source, low, size, at) => {
                    const f = read(source);
                    if (f === null) return;
                    const box = { low, high: low + size * low };
                    const x = Math.min(box.high, low + at * size * low);
                    const series = seriesAt(f, x);
                    const program = new RangeProgram(f);
                    const label = `${source} bei ${x} in [${box.low}; ${box.high}]`;
                    for (const ranges of [
                        present(program.evaluate(box, 2)),
                        program.expand(box) ?? [],
                        [boundsOver(f, box) ?? { low: -Infinity, high: Infinity }],
                    ]) {
                        for (const [order, value] of series.entries()) {
                            const range = ranges[order];
                            const isSound = range === undefined || encloses(range, value);
                            expect(isSound, `${label}, ${order}. Ableitung`).toBe(true);
                        }
                    }
                    const [value] = series;
                    const size0 = value === undefined ? 0 : Math.abs(toDouble(value.value));
                    if (size > 0 || !(size0 > 1e-280 && size0 < 1e280)) return;
                    // Alle Teile sind positiv, es hebt sich also nichts auf.
                    const exactRange = present(boundsOver(f, box));
                    const [compiled] = present(program.evaluate(box, 0));
                    for (const range of [exactRange, present(compiled)]) {
                        expect((range.high - range.low) / size0, label).toBeLessThan(1e-9);
                    }
                },
            ),
            { numRuns: 300 },
        );
    });

    it.each([
        ['(x+0.05)^200', 2],
        ['(x+0.1)^250', 2.5],
        ['(10^(-92)+x)^286', 2],
        ['((x+1)/5000)^128', 6000],
        ['((x-3)/7)^96', 1000],
        // Der Quotient ist gewöhnlich, seine Potenzen sind es nicht.
        ['(5x+12)^262/(4x+27)^306', 1],
        // Aus einer niedrigen Potenz liefe die Konstante selbst hinaus.
        ['10^(-400)·(x+2)^2·(1+x/7)^500', 37],
        // Die Konstanten sind nur zusammen gewöhnliche Zahlen.
        ['π^700·10^(-347)·x', 3],
        ['10^(-400)·(x+2)^300', 7],
        ['((x-76)^134·(8-x/85)^785)^(1/3)', 300],
        // Hier läuft schon die Basis hinaus.
        ['√((x+√30)^541·x^41)', 0.25],
        ['(10^400+x)^(-1/2)', 3],
        ['√((x+1)^(-301)·(x+2)^(-280))', 5],
        ['((2x+29)^172+2)^(1/3)', 100],
        ['(10^(-500)·(x^3+x))^(1/5)', 7],
        ['(10^(-500)·(x^3+x))^(-2/7)', 7],
        // Beide Faktoren sind gewöhnlich, aber erst mit allen Konstanten.
        ['(1+x/365)^365', 0.5],
        ['10^30·(1+x/256)^365', 0.5],
        ['(1+x/12)^300·(1+x/365)^500', 0.5],
        ['((x+1)/12)^300·((x+2)/365)^500', 100],
        ['10^400·(x+1)^(-900)', 0.5],
        ['(1+(x/132)^106)^2', 0.25],
        ['(3^500·x+(x+1)^400)^2/3^1000', 2],
        ['√((x+1)^(-700)+(x+2)^(-650))', 3],
        ['(x+1)^140·(x+2)^(-200)', 60],
        // Auch nach dem Kürzen der Basis führt die Potenz noch hinaus.
        ['(1+x/900)^3001', 20],
        ['(1+x/900)^(20001/7)', 20],
        ['10^250·(1+x/7)^(-701)', 9],
        ['10^90·(1+x/9)^(-4001/4)', 4],
    ])('kennen %s bei %d genau', (source, x) => {
        const f = term(source);
        const value = present(evaluate(f, fromDouble(x)));
        expectTight(boundsOver(f, { low: x, high: x }), value);
        expectTight(new RangeProgram(f).evaluate({ low: x, high: x }, 0)?.[0], value);
    });

    it('runden bei negativen Exponenten nicht öfter als nötig', () => {
        // Rundet schon 1/(x+3), verstärkt die Potenz den Fehler auf das Doppelte.
        const { low, high } = present(boundsOver(term('(x+3)^(-250)'), { low: 1, high: 1 }));
        expect(high / low - 1).toBeLessThan(3e-13);
    });

    it.each([
        ['(sin(x)²·π^871/37+x)^(-3022)', 7, 7],
        ['(x+1)^(-700)', 5, 6000],
        ['x·(x²+3)^(-603)', 3500, 6500],
        ['(1+x)^(-10^9)', 1, 2],
    ])('zeigen, wie winzig %s auf [%d; %d] ist', (source, low, high) => {
        const f = term(source);
        const [compiled] = new RangeProgram(f).evaluate({ low, high }, 0) ?? [];
        for (const range of [boundsOver(f, { low, high }), compiled]) {
            expect(present(range).low).toBeGreaterThanOrEqual(0);
            expect(present(range).high).toBeLessThan(1e-300);
        }
    });

    it.each([
        ['(x+1)^700', 5, 6000],
        ['x·(1+x)^(10^9)', 1, 2],
    ])('zeigen, wie groß %s auf [%d; %d] ist', (source, low, high) => {
        const f = term(source);
        const [compiled] = new RangeProgram(f).evaluate({ low, high }, 0) ?? [];
        for (const range of [boundsOver(f, { low, high }), compiled]) {
            expect(present(range).low).toBeGreaterThan(1e300);
            expect(present(range).high).toBe(Infinity);
        }
    });

    it.each(['10^20', '10^400'])(
        'bleiben beim Exponenten %s ohne Zweierexponenten richtig',
        (n) => {
            const rangeOf = (source: string): Range =>
                present(new RangeProgram(term(source)).evaluate({ low: 1, high: 2 }, 0)?.[0]);
            expect(rangeOf(`(1+x)^(${n})`).low).toBeGreaterThan(1e300);
            expect(rangeOf(`(1+x)^(${n})`).high).toBe(Infinity);
            expect(rangeOf(`(1+x)^(-${n})`).low).toBeGreaterThanOrEqual(0);
            expect(rangeOf(`(1+x)^(-${n})`).high).toBeLessThan(1e-300);
        },
    );

    it('verlieren bei sehr hohen Exponenten nur, was schon in 1+x/n gerundet ist', () => {
        const [n, x] = [10 ** 12, 3];
        for (const sign of [1, -1]) {
            const f = term(`(1+x/10^12)^(${sign}·10^12)`);
            const { low, high } = present(boundsOver(f, { low: x, high: x }));
            const value = power(fractionOf(n + x, n), sign * n);
            expect(encloses({ low, high }, value)).toBe(true);
            expect(high / low - 1).toBeLessThan(0.01);
        }
    });

    it.each([
        [10, 250, 1, 2],
        [20, 200, 1, 3],
        [100, 130, 2, 3],
        [1000, 85, 10, 12],
        [2, 800, 0, 1],
        [4, 440, 1, 3],
    ])('enthalten ∫ x·(x+1/%d)^%d von %d bis %d', (k, n, from, to) => {
        const shift = fractionOf(1, k);
        const antiderivative = (x: number): Estimate => {
            const base = plus(fractionOf(x), shift);
            return minus(
                quotient(power(base, n + 2), fractionOf(n + 2)),
                quotient(times(shift, power(base, n + 1)), fractionOf(n + 1)),
            );
        };
        const value = minus(antiderivative(to), antiderivative(from));
        expectTight(integralOf(`x·(x+1/${k})^${n}`, from, to), value);
    });

    // Bis ∞ wären es k·(π/n)/sin(π/n); jenseits von 2k fehlen davon weniger als k/2ⁿ⁻¹.
    it.each([
        [365, 200],
        [1000, 120],
        [100, 200],
        [50, 200],
    ])('enthalten ∫ 1/(1+(x/%d)^%d) von 0 bis zum Doppelten', (k, n) => {
        const angle = quotient(PI(), fractionOf(n));
        const value = quotient(times(fractionOf(k), angle), present(apply('sin', angle)));
        expectTight(integralOf(`1/(1+(x/${k})^${n})`, 0, 2 * k), value);
    });

    it.each([
        [1, 100, 100, 1000, 2000],
        [1, 5000, 128, 5000, 6000],
        [-3, 7, 96, 2000, 5000],
        [7, 400, -300, 1000, 3000],
        [7, 1, -299, 1, 10],
        [2, 1, -330, 0, 6],
    ])('enthalten ∫ ((x+(%d))/%d)^(%d) von %d bis %d', (shift, k, n, from, to) => {
        const antiderivative = (x: number): Estimate =>
            quotient(power(fractionOf(x + shift, k), n + 1), fractionOf(n + 1, k));
        const value = minus(antiderivative(to), antiderivative(from));
        expectTight(integralOf(`((x+(${shift}))/${k})^(${n})`, from, to), value);
    });

    it.each([
        [4, 186, 2, 6000],
        [3, 202, 0, 1],
        [7, 174, 5, 100],
    ])('enthalten ∫ x·(x²+%d)^(-%d) von %d bis %d', (a, n, from, to) => {
        const antiderivative = (x: number): Estimate =>
            quotient(power(fractionOf(x * x + a), 1 - n), fractionOf(2 * (1 - n)));
        const value = minus(antiderivative(to), antiderivative(from));
        expectTight(integralOf(`x·(x²+${a})^(-${n})`, from, to), value);
    });

    // Neben x fällt nicht auf, wenn 1/(x+a)ⁿ auf breiten Intervallen ohne Not ungenau ist.
    it.each([
        [1, 150, 0, 6000],
        [1, 300, 1, 10],
        [3, 240, 5, 100],
        [3, 300, 0, 30],
    ])('enthalten ∫ x+(x+%d)^(-%d) von %d bis %d', (a, n, from, to) => {
        const antiderivative = (x: number): Estimate =>
            plus(
                fractionOf(x * x, 2),
                quotient(power(fractionOf(x + a), 1 - n), fractionOf(1 - n)),
            );
        const value = minus(antiderivative(to), antiderivative(from));
        expectTight(integralOf(`x+(x+${a})^(-${n})`, from, to), value);
    });

    // Die 2 zählt neben der Potenz nicht: (uⁿ+2)^(1/3) − u^(n/3) < u^(−2n/3), hier unter 10^(−150).
    it.each([
        [2, 29, 172, 3, 365],
        [7, 13, 230, 1, 4],
        [1, 2, 340, 3, 365],
        [1, 40, 160, 0, 4000],
    ])('enthalten ∫ ((%dx+%d)^%d+2)^(1/3) von %d bis %d', (a, b, n, from, to) => {
        const antiderivative = (x: number): Estimate => {
            const root = present(fixedPower(fractionOf(a * x + b), BigInt(n + 3), 3n));
            return quotient(times(root, fractionOf(3)), fractionOf(a * (n + 3)));
        };
        const value = minus(antiderivative(to), antiderivative(from));
        expectTight(integralOf(`((${a}x+${b})^${n}+2)^(1/3)`, from, to), value);
    });

    it('enthalten Integrale neben einem Summanden, der überall unterläuft', () => {
        const range = integralOf('x+((x+1)^(-700)+(x+2)^(-700))^(3/2)', 5, 9);
        expectTight(range, fractionOf(28));
    });

    it.each([
        [5, 100],
        [1, 10],
    ])('enthalten ∫ (x+3)^80·(x+8)^(-82) von %d bis %d', (from, to) => {
        // Mit t = (x+3)/(x+8) und dt = 5/(x+8)² dx bleibt ∫ t^80/5 dt.
        const antiderivative = (x: number): Estimate =>
            quotient(power(fractionOf(x + 3, x + 8), 81), fractionOf(5 * 81));
        const value = minus(antiderivative(to), antiderivative(from));
        expectTight(integralOf('(x+3)^80·(x+8)^(-82)', from, to), value);
    });

    it.each([
        ['(x+3)^900-(x+2)^700', 1],
        ['(x+2)^700-(x+3)^900', -1],
    ])('sehen an %s, welcher der beiden Summanden überwiegt', (source, sign) => {
        const f = term(source);
        const ranges = present(new RangeProgram(f).evaluate({ low: 5, high: 5 }, 2));
        for (const range of [present(boundsOver(f, { low: 5, high: 5 })), ...ranges]) {
            expect(sign * (sign > 0 ? range.low : range.high)).toBeGreaterThan(1e300);
        }
    });

    // Der Wert reicht über mehr Größenordnungen, als eine Gleitkommazahl hat. Der Sollwert gilt am
    // Rand mit dem kleineren Betrag, mit 60 Dezimalstellen gerechnet.
    it.each<[string, number, number, 'low' | 'high', number]>([
        ['x/365·(1+x/365)^729', -1e5, -1e3, 'low', 5.600859581048773e175],
        ['(1+x/365)^729', -1e5, -1e3, 'high', -2.044313747082802e175],
        ['(2+x)^1000/3^2000', 7, 1e6, 'low', 1],
        ['(3^2000/(2+x)^1000)^(-1)', 7, 1e6, 'low', 1],
        ['(x/7)^(5001/2)·x^(-300)', 8, 1e9, 'low', 1.207444896238003e-126],
        ['(1+x/365)^(-729)', -1e5, -1e3, 'low', -4.89161705940187e-176],
    ])('behalten bei %s auf [%d; %d] das Ende nahe null', (source, low, high, end, expected) => {
        const [range] = new RangeProgram(term(source)).evaluate({ low, high }, 0) ?? [];
        expect(present(range)[end] / expected).toBeCloseTo(1, 9);
    });

    it('kennen das Vorzeichen gerader Potenzen und ihrer Ableitungen', () => {
        const bounds = boundsOver(term('√(5+(x-2)^1500/3^1400)'), { low: 1, high: 5 });
        expect(present(bounds).low).toBeCloseTo(Math.sqrt(5), 12);
        // Die zweite Ableitung der Basis ist überall null und nicht nur an einer Stelle.
        const ranges = new RangeProgram(term('(x+10^330)^6')).evaluate({ low: 1, high: 2 }, 2);
        expect(present(ranges?.[2]).low).toBeGreaterThan(0);
    });

    it.each(['erfi(100)', 'erfi(100)+1', '(erfi(100)+1)^(1/2)', 'e^(e^50)+1'])(
        'behaupten neben %s nichts, denn diese Zahl kennt die genaue Rechnung nicht',
        (constant) => {
            const f = term(`(${constant})·(x/9)^900`);
            const [range] = new RangeProgram(f).evaluate({ low: 9, high: 9 }, 0) ?? [];
            expect(present(range).high).toBe(Infinity);
            expect(boundsOver(f, { low: 9, high: 9 })?.high ?? Infinity).toBe(Infinity);
        },
    );

    it('sehen auch einer winzigen Basis an, dass sie negativ ist', () => {
        const program = new RangeProgram(term('√(ln(x)·(x/155)^765)'));
        expect(program.evaluate({ low: 0.001, high: 0.001 }, 0)).toBeNull();
        expect(program.isTotal).toBe(false);
    });

    it('kennen auch Ableitungen, die nur zwischendurch überlaufen', () => {
        // x^(-5) selbst ist hier noch gewöhnlich, 15·x^(-7) nicht mehr.
        const x = 1e-45;
        const program = new RangeProgram(term('10^(-50)·x^(-5)'));
        const coefficients = program.evaluate({ low: x, high: x }, 2) ?? [];
        const place = exact(fromDouble(x));
        for (const [k, factor] of [1, -5, 15].entries()) {
            const scale = quotient(fractionOf(factor), power(fractionOf(10), 50));
            expectTight(coefficients[k], times(scale, power(place, -5 - k)));
        }
    });

    it('zeigen, wo eine Wurzel neben großen Zahlen überall erklärt ist', () => {
        const isTotalOn = (source: string, low: number, high: number): boolean => {
            const program = new RangeProgram(term(source));
            program.evaluate({ low, high }, 0);
            return program.isTotal;
        };
        expect(isTotalOn('√(2-(x/365)^300)', 0, 365)).toBe(true);
        expect(isTotalOn('√(2-(x/365)^300)', 0, 368)).toBe(false);
        expect(isTotalOn('10^400·√(x-1)', 1, 2)).toBe(true);
        expect(isTotalOn('10^400·√(x-1)', 0, 2)).toBe(false);
    });
});

describe('Aufwand der Einschließungen', () => {
    const stepsOf = (compute: () => void): number => {
        const before = spentSteps();
        withBudget(1e9, compute, () => {
            throw new Error('zu aufwendig');
        });
        return spentSteps() - before;
    };
    const enclose = (source: string): void => {
        const f = term(source);
        boundsOver(f, { low: 2, high: 3 });
        new RangeProgram(f).evaluate({ low: 2, high: 3 }, 2);
    };

    it.each(['(x+3)^(10^n)', '(1+x/7)^(-10^n/3)', 'x·(2+x^(10^n))^(-1)'])(
        'wächst bei %s nur mit der Länge des Exponenten',
        (pattern) => {
            const cost = (n: number): number =>
                stepsOf(() => {
                    enclose(pattern.replaceAll('n', String(n)));
                });
            for (const n of [6, 12, 50, 400]) expect(cost(n), String(n)).toBeLessThan(3000);
        },
    );

    it('zählt in jedem Budget gleich', () => {
        const source = '√(2+(x/371)^1234)·10^(-431)';
        const first = stepsOf(() => {
            enclose(source);
        });
        expect(
            stepsOf(() => {
                enclose(source);
            }),
        ).toBe(first);
    });

    it('zählt jede Stelle, an der etwas den Zahlenbereich verlässt', () => {
        const stepsAt = (source: string, count: number): number => {
            const program = new RangeProgram(term(source));
            return stepsOf(() => {
                for (let k = 0; k < count; k += 1) program.evaluate({ low: 1, high: 1 }, 0);
            });
        };
        const far = '√(2+(x+1)^1234)';
        expect(stepsAt(far, 101) - stepsAt(far, 1)).toBeGreaterThanOrEqual(100);
        const near = '√(2+(x+1)^123)';
        expect(stepsAt(near, 101)).toBe(stepsAt(near, 1));
    });
});

describe('Gleichungen mit hohen Potenzen', () => {
    const solutionOf = (source: string): Solution => {
        const statement = parseStatement(source, new Set());
        if (statement.type !== 'equation') throw new Error(statement.type);
        return solve(statement, { angleUnit: 'RAD', ans: null, variables: new Map() });
    };
    const expectSolutions = ({ values }: Solution, expected: readonly number[]): void => {
        expect(values).toHaveLength(expected.length);
        for (const [index, { value }] of values.entries()) {
            expect(value / (expected[index] ?? NaN)).toBeCloseTo(1, 11);
        }
    };

    it('haben auch weit draußen Lösungen', () => {
        // Mit u = ((x+1)/5000)^64 bleibt u² − 4u − 5 = 0, also u = 5.
        const distance = 5000 * 5 ** (1 / 64);
        const solution = solutionOf('((x+1)/5000)^128-4·((x+1)/5000)^64-5=0');
        expectSolutions(solution, [-1 - distance, -1 + distance]);
    });

    it('sind auch dann vollständig gelöst, wenn die Potenz weit draußen überläuft', () => {
        // Mit u = ((x-3)/7)^48 bleibt u² − 5u + 6 = 0, also u = 2 oder u = 3.
        const [near, far] = [7 * 2 ** (1 / 48), 7 * 3 ** (1 / 48)];
        const solution = solutionOf('((x-3)/7)^96-5·((x-3)/7)^48+6=0');
        expectSolutions(solution, [3 - far, 3 - near, 3 + near, 3 + far]);
        expect(solution.isComplete).toBe(true);
    });

    it.each(['10^6', '10^7', '10^8', '10^10'])(
        'mit dem Exponenten %s kosten nicht mehr als mit einem kleinen',
        (n) => {
            const stepsOf = (exponent: string): number => {
                const before = spentSteps();
                const { values, isComplete } = solutionOf(`1/(3+(2+x)^(${exponent}))=x`);
                expect(values).toHaveLength(1);
                expect(isComplete).toBe(true);
                return spentSteps() - before;
            };
            expect(stepsOf(n)).toBeLessThan(3 * stepsOf('1000'));
        },
    );
});
