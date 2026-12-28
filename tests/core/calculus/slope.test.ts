import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { writeConditions } from '../../../src/core/calculus/conditions.ts';
import { derivativeOf } from '../../../src/core/calculus/differentiate.ts';
import { toText } from '../../../src/core/calculus/notation.ts';
import { parseConstant, parseFunction, type Condition } from '../../../src/core/calculus/parse.ts';
import { restrictionsOf, slopeAt, type Slope } from '../../../src/core/calculus/slope.ts';
import type { Term } from '../../../src/core/calculus/term.ts';
import { fromTerm } from '../../../src/core/calculus/value.ts';
import { edgySource, type Pair } from './edgy.ts';

function derivativesOf(term: Term, order: number): Term[] {
    const derivatives = [term];
    for (let index = 0; index < order; index += 1) {
        derivatives.push(derivativeOf(derivatives[index] ?? term));
    }
    return derivatives;
}

function slopeOf(source: string, position: string): Slope {
    const { term, conditions } = parseFunction(source);
    return slopeAt(derivativeOf(term), conditions, parseConstant(position, 'x₀'));
}

const written = (conditions: readonly Condition[]): string => {
    const notation = writeConditions(conditions);
    return notation === null ? '' : toText(notation);
};

describe('Steigung an einer Stelle', () => {
    it.each([
        ['x²', '3', 6, null],
        // Hier versagt nur die Formel: Sie teilt durch |x| oder x.
        ['|x|·sin(x)', '0', 0, null],
        ['|x|^1,5', '0', 0, null],
        ['Si(x)', '0', 1, null],
        ['|x²-1|·(x-1)', '1', 0, null],
        // Am Rand zählt die Seite, auf der f erklärt ist.
        ['x^1,5', '0', 0, 'above'],
        ['√x·sin(x)', '0', 0, 'above'],
        ['cos(√x)', '0', -0.5, 'above'],
        ['(1-x)·asin(x)', '1', -Math.PI / 2, 'below'],
        // Der vereinfachte Term x verrät den Rand nicht mehr.
        ['√x·√x', '0', 1, 'above'],
    ])('von %s bei %s ist %d', (source, position, expected, side) => {
        const slope = slopeOf(source, position);
        expect(slope).toMatchObject({ type: 'finite', side });
        expect(slope.type === 'finite' ? fromTerm(slope.value).value : NaN).toBeCloseTo(
            expected,
            12,
        );
    });

    it.each([
        ['√x', '0', 1, 'above'],
        ['-√x', '0', -1, 'above'],
        ['acos(x)', '1', -1, 'below'],
        ['√(1-x²)', '1', -1, 'below'],
        ['√(1-x²)', '-1', 1, 'above'],
    ])('von %s wächst bei %s über alle Grenzen', (source, position, sign, side) => {
        expect(slopeOf(source, position)).toEqual({ type: 'infinite', sign, side });
    });

    it.each([
        ['|x|', '0'],
        ['√|x|', '0'],
        ['|x²-1|·(x-1)', '-1'],
        ['asin(sin(x))', 'π/2'],
        ['|x-√2|', '√2'],
        // Als Term sieht man dem Nenner die Null nicht an.
        ['|2^x-3|', 'ln(3)/ln(2)'],
    ])('gibt es bei %s an der Stelle %s nicht', (source, position) => {
        expect(slopeOf(source, position).type).toBe('different');
    });

    it('gibt es nicht, wo f nur an einer einzelnen Stelle erklärt ist', () => {
        expect(slopeOf('√(x²·(x-1))', '0')).toEqual({ type: 'isolated' });
    });
});

describe('Definitionsbereich der Ableitungen', () => {
    it.each<[source: string, missing: readonly [string, string, string]]>([
        ['|x|', ['x ≠ 0', 'x ≠ 0', 'x ≠ 0']],
        ['|x-1|+x²', ['x ≠ 1', 'x ≠ 1', 'x ≠ 1']],
        ['x·|x|', ['', 'x ≠ 0', 'x ≠ 0']],
        ['x²·|x|', ['', '', 'x ≠ 0']],
        ['|x|·sin(x)', ['', 'x ≠ 0', 'x ≠ 0']],
        ['Si(x)', ['', '', '']],
        ['x^4·√|x|', ['', '', '']],
        ['cos(√x)', ['', '', '']],
        ['√x', ['x > 0', 'x > 0', 'x > 0']],
        ['√x·sin(x)', ['', 'x > 0', 'x > 0']],
        ['asin(sin(x))', ['cos(x) ≠ 0', 'cos(x) ≠ 0', 'cos(x) ≠ 0']],
        ['|sin(x)|', ['sin(x) ≠ 0', 'sin(x) ≠ 0', 'sin(x) ≠ 0']],
        ['|sin(x)|·sin(x)', ['', 'sin(x) ≠ 0', 'sin(x) ≠ 0']],
        ['tan(x)', ['', '', '']],
        ['x³-x', ['', '', '']],
        ['|2^x-3|', ['2^x − 3 ≠ 0', '2^x − 3 ≠ 0', '2^x − 3 ≠ 0']],
        ['√(2^x-3)', ['2^x − 3 > 0', '2^x − 3 > 0', '2^x − 3 > 0']],
        // arctan(tan 1) ist genau 1.
        ['|arctan(x)-1|', ['arctan(x) − 1 ≠ 0', 'arctan(x) − 1 ≠ 0', 'arctan(x) − 1 ≠ 0']],
        ['√(arctan(x)-1)', ['arctan(x) − 1 > 0', 'arctan(x) − 1 > 0', 'arctan(x) − 1 > 0']],
        ['asin(asin(x))', ['1 − arcsin(x)^2 > 0', '1 − arcsin(x)^2 > 0', '1 − arcsin(x)^2 > 0']],
    ])('zu %s', (source, expected) => {
        const { term, conditions } = parseFunction(source);
        const derivatives = derivativesOf(term, 3);
        const found = [1, 2, 3].map((order) =>
            restrictionsOf(derivatives.slice(0, order + 1), conditions),
        );
        expect(found.map(({ missing }) => written(missing))).toEqual(expected);
        expect(found.flatMap(({ open }) => open)).toEqual([]);
    });

    it.each([
        // An einer der Stellen im Unendlichen vieler ist f differenzierbar, an anderen nicht.
        ['x·|sin(x)|', 'sin(x) ≠ 0'],
        ['|sin(2x)|·sin(x)', 'sin(2·x) ≠ 0'],
        // Die Nullstelle ist nur gerundet bekannt.
        ['|x³+x-1|', 'x^3 + x − 1 ≠ 0'],
    ])('lässt bei %s offen, was nicht bewiesen ist', (source, expected) => {
        const { term, conditions } = parseFunction(source);
        const { missing, open } = restrictionsOf(derivativesOf(term, 1), conditions);
        expect([written(missing), written(open)]).toEqual(['', expected]);
    });
});

/** Einseitige Differenzenquotienten für kleiner werdende Schritte */
const quotients = ({ f }: Pair, x: number, direction: -1 | 1): number[] =>
    [1e-3, 1e-5, 1e-7].map((step) => (f(x + direction * step) - f(x)) / (direction * step));

/** Der Differenzenquotient nähert sich der behaupteten Steigung, wenn auch nur wie √h. */
const approaches = (values: readonly number[], slope: number): boolean => {
    const [far = NaN, , near = NaN] = values.map((value) => Math.abs(value - slope));
    return near < 1e-5 || near < 0.05 * far;
};

describe('Vergleich mit Differenzenquotienten', () => {
    it('stimmt an Knicken, Rändern und Lücken', async () => {
        await fc.assert(
            fc.property(edgySource, fc.constantFrom(-1, 0, 0.5, 1), (candidate, x) => {
                const { term, conditions } = parseFunction(candidate.source);
                fc.pre(Number.isFinite(candidate.f(x)));
                const slope = slopeAt(
                    derivativeOf(term),
                    conditions,
                    parseConstant(String(x), 'x₀'),
                );
                const sides = ([-1, 1] as const)
                    .map((direction) => quotients(candidate, x, direction))
                    .filter((values) => values.every((value) => !Number.isNaN(value)));
                if (slope.type === 'finite') {
                    const { value } = fromTerm(slope.value);
                    expect(sides.length).toBe(slope.side === null ? 2 : 1);
                    for (const values of sides) expect(approaches(values, value)).toBe(true);
                } else if (slope.type === 'different') {
                    const [below = NaN, above = NaN] = sides.map((values) => values.at(-1) ?? NaN);
                    expect(Math.abs(above - below)).toBeGreaterThan(1e-2);
                } else if (slope.type === 'infinite') {
                    for (const [far = NaN, , near = NaN] of sides) {
                        expect(Math.sign(near)).toBe(slope.sign);
                        expect(Math.abs(near)).toBeGreaterThan(5 * Math.abs(far));
                    }
                } else expect(slope.type).toBe('isolated');
            }),
            { numRuns: 200 },
        );
    });
});
