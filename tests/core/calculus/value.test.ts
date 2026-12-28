import { describe, expect, it } from 'vitest';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import {
    insert,
    insertInto,
    provenSignAt,
    recognize,
    type Value,
} from '../../../src/core/calculus/value.ts';
import { parseRational, type Rational } from '../../../src/core/exact/rational.ts';
import { parseStatement, solve, type Solution } from '../../../src/core/standard/solve.ts';
import { constant, term } from './arbitrary.ts';

const decimal = (source: string): Rational => parseRational(source) ?? { n: 0n, d: 1n };

/** Was aus einer numerischen Nullstelle mit einem kleinen Fehler wird */
function recognized(source: string, position: number): string {
    const { exact, value } = recognize(term(source), { value: position, exact: null });
    return exact === null ? `~${value}` : formatTerm(exact);
}

describe('Erkennen exakter Nullstellen', () => {
    it.each([
        ['x²−2', Math.SQRT2 + 1e-12, '√(2)'],
        ['x³+5', -Math.cbrt(5), '−5^(1/3)'],
        ['cos(x)', Math.PI / 2 + 1e-9, 'π/2'],
        ['ln(x)−1/2', Math.exp(0.5), '√(e)'],
        ['(x−3/4)²', 0.75 + 1e-8, '3/4'],
        ['x²−123456', Math.sqrt(123456), '8·√(1929)'],
        ['x−1000003', 1000003 + 1e-6, '1000003'],
    ])('%s bei %d ist %s', (source, position, expected) => {
        expect(recognized(source, position)).toBe(expected);
    });

    it('hält eine andere Nullstelle in der Nähe nicht für die gesuchte', () => {
        const source = '(x−1)·(x^5+x−2.0000003)';
        expect(recognized(source, 1.00000005)).not.toBe('1');
        expect(recognized(source, 1)).toBe('1');
        // Zwischen den Schranken liegt nur die gesuchte.
        const at = (low: string, high: string): string => {
            const enclosure = { low: decimal(low), high: decimal(high) };
            const zero = { value: 1.00000001, exact: null, enclosure };
            const { exact } = recognize(term('(x−1)²·(x−1.00000001)²'), zero);
            return exact === null ? '?' : formatTerm(exact);
        };
        expect(at('0.99999999', '1.000000001')).toBe('1');
        expect(at('1.000000009', '1.00000002')).toBe('?');
    });

    it('nimmt nur, was beweisbar null ist', () => {
        expect(recognized('x²−2', 1.4)).toBe('~1.4');
        expect(recognized('cos(x)−x', 0.7390851332151607)).toBe('~0.7390851332151607');
        // Weit außen liegt neben jeder Zahl ein Bruch; er ist deshalb noch keine Nullstelle.
        expect(recognized('sin(x)', 995000.0351980001)).toBe('~995000.0351980001');
        expect(recognized('1/x', 0)).toBe('~0');
    });
});

describe('Einsetzen', () => {
    it.each([
        // Der Bruch hätte über 18000 Stellen, der Wert ist trotzdem eine gewöhnliche Zahl.
        ['(1+1/x)^x', '5000', '(5001/5000)^5000', 1],
        ['(1+1/x)^x', '2', '9/4', 1],
        ['(1+1/x)^x-3', '5000', '(5001/5000)^5000 − 3', -1],
        ['x^(-x)', '6000', 'open', 1],
        // Mit x im Exponenten ist die Potenz nur für positive Basen erklärt.
        ['x^x', '-1', null, undefined],
        ['2+(x²-2)^x', '√2', null, undefined],
        ['x^x', '2', '4', 1],
        ['x^2+2^x', '-1', '3/2', 1],
        ['(1+1/x)^x', '0', null, undefined],
        ['ln(x)', '-1', null, undefined],
        ['1/x', '0', null, undefined],
        ['x²-2', '√2', '0', 0],
        ['8cos(x)³-6cos(x)-1', 'π/9', '8·sin((7·π)/18)^3 − 6·sin((7·π)/18) − 1', 0],
    ])('%s bei %s: %s mit Vorzeichen %s', (source, position, expected, sign) => {
        const [f, x] = [term(source), constant(position)];
        const inserted = insertInto(f, x);
        const written = inserted === null || inserted === 'open' ? inserted : formatTerm(inserted);
        expect(written).toBe(expected);
        expect(insert(f, x) === null).toBe(expected === null || expected === 'open');
        expect(provenSignAt(f, x)).toBe(sign);
    });
});

function solutionsOf(source: string): Solution {
    const statement = parseStatement(source, new Set());
    if (statement.type !== 'equation') throw new Error(statement.type);
    return solve(statement, { angleUnit: 'RAD', ans: null, variables: new Map() });
}

describe('Periodische Gleichungen', () => {
    it.each([
        // sin⁶ + cos⁶ = 1 − ¾·sin²(2x), also sin²(2x) = 2/3
        ['sin(x)^6+cos(x)^6=1/2', Math.asin(Math.sqrt(2 / 3)) / 2],
        // sin⁴ + cos⁴ = 1 − ½·sin²(2x), also sin²(2x) = 1/2
        ['sin(x)^4+cos(x)^4=3/4', Math.PI / 8],
    ])('%s sucht nur in einer Periode', (source, first) => {
        const { values, period } = solutionsOf(source);
        expect(period === null ? '' : formatTerm(period.exact ?? term('0'))).toBe('π/2');
        expect(values).toHaveLength(2);
        expect(values[0]?.value).toBeCloseTo(first, 9);
        expect(values[1]?.value).toBeCloseTo(Math.PI / 2 - first, 9);
    });

    // Alle berühren die null nur am Anfang der Periode, ohne dort das Vorzeichen zu wechseln.
    it.each([
        ['cos(x)+cos(2x)=2', '2·π', ['0']],
        ['cos(x)+cos(3x)=2', '2·π', ['0']],
        ['cos(x)·cos(2x)=1', '2·π', ['0']],
        ['ln(2−cos(x))=0', '2·π', ['0']],
        ['sin(x)^2+sin(2x)^2=0', 'π', ['0']],
        ['sin(x)^4+cos(x)^4=1', 'π/2', ['0']],
        ['sin(x)^6+cos(x)^6=1', 'π/2', ['0']],
        ['sin(x)^3+cos(x)^3=1', '2·π', ['0', 'π/2']],
        ['sin(x)+sin(2x)=0', '2·π', ['0', '(2·π)/3', 'π', '(4·π)/3']],
        ['sin(x)=0', '2·π', ['0', 'π']],
        ['cos(x)=0', '2·π', ['π/2', '(3·π)/2']],
    ])('%s verliert die Lösung am Rand der Periode nicht', (source, period, expected) => {
        const solution = solutionsOf(source);
        const write = ({ value, exact }: Value): string =>
            exact === null ? `~${value}` : formatTerm(exact);
        expect(solution.values.map(write)).toEqual(expected);
        expect(solution.period === null ? '' : write(solution.period)).toBe(period);
    });

    it('nennt ohne Lösung keine Periode', () => {
        expect(solutionsOf('sin(x)=2')).toMatchObject({ values: [], period: null });
        // Hier fällt π/2 erst bei der Probe weg, weil der Tangens dort nicht definiert ist.
        expect(solutionsOf('tan(x)·cos(x)=1')).toMatchObject({ values: [], period: null });
    });
});

describe('Gleichungen mit großen Zahlen', () => {
    it.each([
        ['e^x=10^400', [400 * Math.LN10]],
        ['ln(e^x)=1000', [1000]],
        ['(10^160·x)²=10^320', [-1, 1]],
        ['ln(x^200)=2000', [-Math.exp(10), Math.exp(10)]],
    ])('%s besteht die Probe trotz Überlauf', (source, expected) => {
        const { values } = solutionsOf(source);
        expect(values).toHaveLength(expected.length);
        values.forEach(({ value }, index) => {
            expect(value / (expected[index] ?? NaN)).toBeCloseTo(1, 14);
        });
    });

    it('verwirft weiterhin, was beim Umformen dazukommt', () => {
        expect(solutionsOf('√x=−1').values).toEqual([]);
        expect(solutionsOf('√(x+2)=x').values.map(({ value }) => value)).toEqual([2]);
    });
});
