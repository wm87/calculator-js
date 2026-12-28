import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { derivativeOf } from '../../../src/core/calculus/differentiate.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { valueAt } from '../../../src/core/calculus/precise.ts';
import { RangeProgram, rangeOver, type Range } from '../../../src/core/calculus/range.ts';
import { smoothSource, term } from './arbitrary.ts';
import { encloses, evaluate as exactly, knownTerm, place, read, tryOracle } from './known.ts';
import { fractionOf, fromDouble, PI, taylorAt, times, toDouble, type Big } from './oracle.ts';

const evaluate = (source: string, low: number, high: number, order = 0): readonly Range[] | null =>
    new RangeProgram(term(source)).evaluate({ low, high }, order);

/** Zulässig ist nur der Rundungsfehler des Vergleichswerts selbst. */
function expectInside({ low, high }: Range, value: number, label: string): void {
    const margin = 1e-6 * Math.abs(value);
    expect(low, label).toBeLessThanOrEqual(value + margin);
    expect(high, label).toBeGreaterThanOrEqual(value - margin);
}

describe('RangeProgram', () => {
    it.each([
        ['x²', -1, 2, 0, 4],
        ['e^x', -Infinity, 0, 0, 1],
        ['ln(x)', 0, 1, -Infinity, 0],
        ['√x', -1, 4, 0, 2],
        ['1/x', 0, 0.5, 2, Infinity],
        ['1/x', -1, 1, -Infinity, Infinity],
        ['sin(x)', 0, 10, -1, 1],
        ['cos(x)', 0, 1, Math.cos(1), 1],
        ['tan(x)', 1, 2, -Infinity, Infinity],
        ['arctan(x)', -Infinity, Infinity, -Math.PI / 2, Math.PI / 2],
        ['|x|', -3, 1, 0, 3],
        ['cosh(x)', -Infinity, Infinity, 1, Infinity],
        ['arcsin(x)', -5, 5, -Math.PI / 2, Math.PI / 2],
        ['x·e^(-x)', 0, 1, 0, 1],
        ['x·ln(x)', 0, 1, -1 / Math.E, 0],
        ['x²·ln(x)', 0, 2, -0.5 / Math.E, 4 * Math.LN2],
        ['3·√x·ln(x)', 0, 0.01, 0.3 * Math.log(0.01), 0],
        // Auch wenn vor dem Logarithmus nur ein Teil seines Arguments steht
        ['x·ln(2x)', 0, 0.5, -0.5 / Math.E, 0],
        ['√x·ln(x/9)', 0, 0.09, 0.3 * Math.log(0.01), 0],
        ['(x-1)·ln(3x-3)', 0, 1.1, 0.1 * Math.log(0.3), 0],
        ['(x-1)·ln(4-4x)', 0.95, 2, 0, -0.05 * Math.log(0.2)],
        ['(x-1)²·ln(2-2x)', 0.5, 1, -1 / (8 * Math.E), 0],
    ])('%s auf [%d; %d] liegt in [%d; %d]', (source, from, to, low, high) => {
        const [range] = evaluate(source, from, to) ?? [];
        if (range === undefined) throw new Error('nirgends erklärt');
        for (const [value, bound] of [
            [range.low, low],
            [range.high, high],
        ] as const) {
            if (Number.isFinite(bound)) expect(value).toBeCloseTo(bound, 9);
            else expect(value).toBe(bound);
        }
    });

    it.each([
        ['Si(x)', Math.PI / 2, 1, -Math.PI / 2],
        ['Ci(x)', 0, 1, null],
        ['C(x)', 0.5, 1 / Math.PI, -0.5],
        ['S(x)', 0.5, 1 / Math.PI, -0.5],
    ])('kennt den Grenzwert von %s', (source, limit, share, opposite) => {
        for (const x of [2, 7, 100, 1e5]) {
            const [range] = evaluate(source, x, Infinity) ?? [];
            if (range === undefined) throw new Error('nirgends erklärt');
            // f(x) − g schwingt mit höchstens s/x um null; irgendwo auf [x; 2x] kommt es dem nahe.
            expect(range.low).toBeGreaterThan(limit - (1.001 * share) / x);
            expect(range.high).toBeLessThan(limit + (1.001 * share) / x);
            for (let k = 0; k <= 200; k += 1) {
                const value = valueAt(term(source), x * (1 + k / 200));
                expectInside(range, value ?? NaN, source);
            }
            const [mirrored] = evaluate(source, -Infinity, -x) ?? [];
            if (opposite !== null)
                expect(mirrored?.high).toBeLessThan(opposite + (1.001 * share) / x);
        }
    });

    it('lässt Ci auf ]0; 1] steigen', () => {
        const [range] = evaluate('Ci(x)', 0, 1) ?? [];
        expect(range?.low).toBe(-Infinity);
        expect(range?.high).toBeCloseTo(0.337403922901, 9);
    });

    it('erkennt, wo der Term nirgends oder nur teilweise erklärt ist', () => {
        const root = new RangeProgram(term('√x'));
        expect(root.evaluate({ low: -2, high: -1 }, 0)).toBeNull();
        expect(root.isTotal).toBe(false);
        expect(root.evaluate({ low: -1, high: 1 }, 0)).not.toBeNull();
        expect(root.isTotal).toBe(false);
        root.evaluate({ low: 0, high: 1 }, 0);
        expect(root.isTotal).toBe(true);
        expect(evaluate('ln(x)', -2, 0)).toBeNull();
    });

    it('bleibt bei Überlauf eine Untergrenze schuldig, statt unendlich zu behaupten', () => {
        const [range] = evaluate('e^x', 800, 900) ?? [];
        expect(range).toEqual({ low: Number.MAX_VALUE, high: Infinity });
        const [square] = evaluate('x²', 1e200, 1e201) ?? [];
        expect(square?.low).toBe(Number.MAX_VALUE);
    });

    it('schließt f, f′ und f″/2 an jeder Stelle ein, auch nach der Entwicklung', async () => {
        const place = fc.double({ min: -20, max: 20, noNaN: true });
        const width = fc.double({ min: 0, max: 3, noNaN: true });
        const share = fc.double({ min: 0, max: 1, noNaN: true });
        await fc.assert(
            fc.property(smoothSource, place, width, share, (source, from, size, at) => {
                const f = term(source);
                fc.pre(!f.isConstant);
                const derivatives = [f, derivativeOf(f)];
                derivatives.push(derivativeOf(derivatives[1] ?? f));
                const box = { low: from, high: from + size };
                const x = Math.min(box.high, from + at * size);
                const program = new RangeProgram(f);
                const direct = program.evaluate(box, 2);
                const expanded = program.expand(box);
                for (const [order, derivative] of derivatives.entries()) {
                    const value = valueAt(derivative, x);
                    // Am Knick eines Betrags hat die Ableitung keinen Wert.
                    if (value === null || Number.isNaN(value)) continue;
                    const scaled = value / (order === 2 ? 2 : 1);
                    for (const range of [direct?.[order], expanded?.[order]]) {
                        if (range !== undefined) expectInside(range, scaled, `${source}, ${order}`);
                    }
                }
            }),
            { numRuns: 150 },
        );
    });

    it.each([
        'erf(x)',
        'erfi(x)',
        'Si(x)',
        'Ci(x)',
        'Ei(x)',
        'C(x)',
        'S(x)',
        'tan(x)',
        'tanh(x)',
        'sinh(x)',
        'arcsin(x/9)',
        'arccos(x/9)',
        'x^x',
        '2^x',
        'x^(-1/3)',
        'x^(5/3)',
        'x^(-3)',
        'x^π',
    ])('schließt %s und zwei Ableitungen auf schmalen und breiten Stücken ein', (source) => {
        const f = term(source);
        const slope = derivativeOf(f);
        const derivatives = [f, slope, derivativeOf(slope)];
        const program = new RangeProgram(f);
        for (const from of [-7.3, -1.2, 0.4, 1.1, 5.7]) {
            for (const size of [0, 0.01, 0.7, 2.9]) {
                const box = { low: from, high: from + size };
                const ranges = [program.evaluate(box, 2), program.expand(box)];
                for (const [order, derivative] of derivatives.entries()) {
                    for (const x of [from, from + 0.37 * size, from + size]) {
                        const value = valueAt(derivative, x);
                        if (value === null || !Number.isFinite(value)) continue;
                        // Die Ableitung kann auch dort einen Wert haben, wo f keinen hat.
                        if (Number.isNaN(valueAt(f, x) ?? NaN)) continue;
                        const scaled = value / (order === 2 ? 2 : 1);
                        for (const range of ranges.map((jet) => jet?.[order])) {
                            if (range !== undefined) expectInside(range, scaled, `${source}, ${x}`);
                        }
                    }
                }
            }
        }
    });

    it('trennt durch die Entwicklung, was sich fast aufhebt', () => {
        // arctan(sinh x) − sin x ist nahe 0 nur x⁵/30.
        const program = new RangeProgram(term('arctan(sinh(x))-sin(x)'));
        const box = { low: 0.05, high: 0.055 };
        expect(program.evaluate(box, 0)?.[0]?.low).toBeLessThan(0);
        expect(program.expand(box)?.[0].low).toBeGreaterThan(0);
    });

    it('rechnet über ein ganzes Intervall in Teilen enger', () => {
        const { low, high } = rangeOver(term('x·(1-x)'), { from: 0, to: 1 });
        expect(low).toBeLessThanOrEqual(0);
        expect(high).toBeGreaterThanOrEqual(0.25);
        expect(high).toBeLessThan(0.27);
    });
});

const EVERY_FUNCTION = [
    ...['sin', 'cos', 'tan', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'ln', 'exp'],
    ...['erf', 'erfi', 'Si', 'Ci', 'Ei', 'C', 'S', 'abs', 'abs', '√', '√'],
];

describe('RangeProgram gegen das Orakel', () => {
    it('schließt jeden genauen Wert und jede Ableitung ein', async () => {
        const share = fc.double({ min: 0, max: 1, noNaN: true });
        const width = fc.oneof(fc.constantFrom(0, 1e-9), share);
        await fc.assert(
            fc.property(
                knownTerm(EVERY_FUNCTION, 3),
                place,
                width,
                share,
                ({ source }, low, size, at) => {
                    const f = read(source);
                    if (f === null) return;
                    const box = { low, high: low + size };
                    const program = new RangeProgram(f);
                    const jet = program.evaluate(box, 2);
                    const { isTotal } = program;
                    const inside = Math.min(box.high, low + at * size);
                    for (const x of [low, inside, box.high]) {
                        const value = exactly(f, fromDouble(x));
                        if (value === undefined) continue;
                        const isSound =
                            value === null
                                ? !isTotal
                                : jet?.[0] !== undefined && encloses(jet[0], value);
                        expect(isSound, `${source} bei ${x}`).toBe(true);
                    }
                    if (jet === null || inside <= low || inside >= box.high) return;
                    const known = { source, at: (x: Big) => exactly(f, x) ?? null };
                    const series = tryOracle(() => taylorAt(known, fromDouble(inside))) ?? [];
                    for (const [order, estimate] of series.entries()) {
                        const range = jet[order];
                        const isSound = range !== undefined && encloses(range, estimate);
                        expect(isSound, `${source}, ${order}. Ableitung bei ${inside}`).toBe(true);
                    }
                },
            ),
            { numRuns: 100 },
        );
    });

    it.each([
        ['x^√2', 1e300],
        ['x^(-√2)', 1e-200],
        ['x^π', 1e90],
        ['x^(1/3)', 1e300],
        ['x^(100/3)', 1e9],
        ['x^erf(1)', 1e-300],
        ['x^(1/200000)', 1e-300],
        ['x^(2^54+1)', 1 + 2 ** -52],
        ['x^((2^60+1)/2^60)', 5e-324],
        ['x^√2·ln(x)', 1e-300],
        ['x·ln(x)', 5e-324],
        ['x²·ln(7x/3)', 1e-120],
        ['(x-1)³·ln(5-5x)', 1 - 2 ** -53],
        ['10^(-400)·x', 1e8],
        ['-10^(-400)·x', 1e8],
        ['e^(-1000)·x', 1e300],
        ['x+erf(1/2)', -0.5204998778130465],
    ])('schließt %s an der Stelle %d ein', (source, x) => {
        const f = term(source);
        const [range] = new RangeProgram(f).evaluate({ low: x, high: x }, 0) ?? [];
        const value = exactly(f, fromDouble(x));
        if (range === undefined || value == null) throw new Error('nicht erklärt');
        expect(encloses(range, value)).toBe(true);
        // Auch die Null ist nur eine Schranke, wo der Wert keine ist.
        expect(range).not.toEqual({ low: 0, high: 0 });
        const width = range.high - range.low;
        expect(width).toBeLessThanOrEqual(1e-9 * Math.abs(toDouble(value.value)) + 1e-15);
    });

    // Von ±1 ist erf(u) nur e^(−u²)/(√π·|u|) entfernt.
    it.each([
        ['erf(x)', 7, 40, 1],
        ['erf(x)', -Infinity, -7, -1],
        ['erf(x^50)', 2, 1000, 1],
    ])('legt %s auf [%d; %d] bis auf eine Rundung fest', (source, from, to, expected) => {
        const [range] = evaluate(source, from, to) ?? [];
        if (range === undefined) throw new Error('nirgends erklärt');
        expect(Math.abs(range.low - expected)).toBeLessThanOrEqual(2 * Number.EPSILON);
        expect(Math.abs(range.high - expected)).toBeLessThanOrEqual(2 * Number.EPSILON);
    });

    it('kennt an einem Knick beide Steigungen', () => {
        for (const [source, x, slopes] of [
            ['x·|x-3|', 3, [-3, 3]],
            ['|x-1|·|x-4|', 4, [-3, 3]],
            ['|sin(x)|', 0, [-1, 1]],
            ['√((x-2)²)', 2, [-1, 1]],
            ['√(1-cos(x))', 0, [-Math.SQRT1_2, Math.SQRT1_2]],
            ['√x·√(sin(x))', 0, [0, 1]],
        ] as const) {
            const slope = evaluate(source, x, x, 1)?.[1];
            if (slope === undefined) throw new Error('nicht erklärt');
            for (const value of slopes) expectInside(slope, value, source);
        }
    });

    it('rechnet r − k auch für fast ganze Exponenten genau', () => {
        for (const [n, d] of [
            [1, 200_000],
            [200_000_001, 200_000_000],
            [2 ** 40 + 1, 2 ** 40],
        ] as const) {
            const jet = evaluate(`x^(${n}/${d})`, 1, 1, 2) ?? [];
            const [slope, bend] = [
                fractionOf(n, d),
                fractionOf(BigInt(n) * BigInt(n - d), 2n * BigInt(d) ** 2n),
            ];
            expect(jet[1] !== undefined && encloses(jet[1], slope), `${n}/${d}`).toBe(true);
            expect(jet[2] !== undefined && encloses(jet[2], bend), `${n}/${d}`).toBe(true);
        }
    });

    it.each([
        ['x^(2^53+1)', -1, -1],
        ['x^(2^60+1)', -1, -1],
        ['x^(2^60)', -1, 1],
        ['x^(-2^60-1)', -1, -1],
        ['x^200!', -1, 1],
        ['x^200!', 1, 1],
        ['x^(200!+1)', -1, -1],
        ['x^(200!+1)', 0, 0],
    ])('kennt die Parität großer Exponenten: %s bei %d ist %d', (source, x, expected) => {
        const [range] = evaluate(source, x, x) ?? [];
        expect(range).toEqual({ low: expected, high: expected });
        expect(toFunction(term(source))(x)).toBe(expected);
    });

    it('hält einen Unterlauf nicht für null', () => {
        const [, , bend] = evaluate('e^x', -760, -760, 2) ?? [];
        expect(bend?.high).toBeGreaterThan(0);
        const [value] = evaluate('x³', 1e-200, 1e-200) ?? [];
        expect(value?.high).toBeGreaterThan(0);
    });

    it('rundet auch die Grenzwerte im Unendlichen nach außen', () => {
        const [range] = evaluate('arctan(x)', -Infinity, Infinity) ?? [];
        const quarter = times(PI(), fractionOf(1, 2));
        expect(range !== undefined && encloses(range, quarter)).toBe(true);
    });

    it('sagt, wo Potenzen und Ei keinen Wert haben', () => {
        for (const source of ['x^(-1)', 'x^(-1/3)', 'x^(-√2)', 'x^(-10^400)', 'Ei(x)', 'ln(x)']) {
            expect(evaluate(source, 0, 0), source).toBeNull();
        }
        // So nahe an null ist offen, ob die Potenz bei 0 noch erklärt ist.
        const tiny = new RangeProgram(term('x^(1/10^400)'));
        expect(tiny.evaluate({ low: 0, high: 2 }, 0)?.[0]?.low).toBe(0);
    });
});
