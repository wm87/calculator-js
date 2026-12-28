import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseFunction } from '../../../src/core/calculus/parse.ts';
import {
    confirmZero,
    holdsAt,
    isGenuineZero,
    withoutGapAt,
} from '../../../src/core/calculus/probe.ts';
import { X } from '../../../src/core/calculus/term.ts';
import { insert } from '../../../src/core/calculus/value.ts';
import { zeroAt, type Zero } from '../../../src/core/calculus/zero.ts';
import { fromNumber, isLess } from '../../../src/core/exact/rational.ts';
import { term } from './arbitrary.ts';

const check = (source: string, x: number | string): boolean | null => {
    const { term: f, conditions } = parseFunction(source, null);
    return isGenuineZero(
        f,
        conditions,
        typeof x === 'number' ? { value: x, exact: null } : zeroAt(term(x)),
    );
};

describe('confirmZero', () => {
    const confirm = (source: string, zero: Zero): Zero | false | null => {
        const { term: f, conditions } = parseFunction(source, null);
        return confirmZero(f, conditions, zero);
    };

    it('nennt die Stelle so genau, wie sie am Rand bekannt wird', () => {
        // Mit einer groben Rückrechnung liegt sie irgendwo zwischen 1 und 1 + 2·10⁻⁸.
        const enclosure = { low: fromNumber(1), high: fromNumber(1 + 2 ** -26) };
        const rough = { value: 1 + 2 ** -27, exact: null, enclosure };
        expect(confirm('ln(x-1)+x+4000', rough)).toMatchObject({ value: 1 });
        const exact = confirm('√(x-1)·(x+2)', rough);
        expect(exact).toEqual(zeroAt(term('1')));
    });

    it('findet neben einer Polstelle die Stelle auf der gefragten Seite', () => {
        const [below, above] = [-1, 1].map((side) => {
            const ends = [2, 2 + side * 2 ** -51].map(fromNumber);
            const [low, high] = side < 0 ? ends.toReversed() : ends;
            const enclosure = low && high && { low, high };
            const zero = { value: 2, exact: null, ...(enclosure && { enclosure }) };
            const found = confirm('1/(x-2)²-10^40', zero);
            return found === null || found === false ? undefined : found.enclosure;
        });
        const two = fromNumber(2);
        expect(below && isLess(below.low, two) && !isLess(two, below.high)).toBe(true);
        expect(above && isLess(two, above.high) && !isLess(above.low, two)).toBe(true);
    });
});

describe('holdsAt', () => {
    // Mit π auf 400 Stellen gerechnet: cos(1,64866 − 10¹⁶) ≈ 0,8260 und cos(2,25 − 10¹³) ≈ −0,8262
    it.each([
        ['nonzero', 'cos(x-10^16)', 1.64866, true],
        ['positive', 'cos(x-10^16)', 1.64866, true],
        ['positive', 'cos(x-10^13)', 2.25, false],
        ['nonzero', 'cos(x-10^16)', 0.6766289223674699, null],
    ] as const)('%s, %s bei %d: %s', (kind, source, value, expected) => {
        expect(holdsAt({ kind, term: term(source) }, { value, exact: null })).toBe(expected);
    });
});

describe('withoutGapAt', () => {
    it.each<[string, string, string | null]>([
        ['√(x²·(x-1))', '0', '0'],
        ['√(x²·(x-1))+x+3', '0', '3'],
        ['√((x-2)²·(x-5))·x', '2', '0'],
        // Hier hat schon die Eingabe keinen Wert.
        ['√(x²·(x-1))/x', '0', null],
        ['√(x²·(x-1))', '1/2', null],
        ['x²/x', '0', null],
    ])('%s hat bei %s den Wert %s', (source, x, expected) => {
        const { term: f, conditions } = parseFunction(source, null);
        const filled = withoutGapAt(f, conditions, term(x));
        if (expected === null) expect(filled).toBe(f);
        else expect(insert(filled, term(x))?.key).toBe(term(expected).key);
        // An einer gewöhnlichen Stelle ändert sich nichts.
        expect(withoutGapAt(X, [], term(x))).toBe(X);
    });
});

describe('isGenuineZero', () => {
    it.each<[string, number | string, boolean | null]>([
        ['x²-2', '√2', true],
        ['x²-2', '3/2', false],
        ['x²-2', Math.SQRT2, true],
        ['x²-2', 1.4142, false],
        // Zwischen 1 und der nächsten Gleitkommazahl wechselt f das Vorzeichen.
        ['ln(x-1)+x+40', 1, true],
        ['ln(x-1)+x+40', '1', false],
        ['ln(x-1)+x+5000', 1, true],
        ['ln(1-x)-x+40', 1, true],
        ['1/ln(x-1)+x-1', 1, false],
        ['ln(x-1)-x', 1, false],
        ['√(x-1)', 1, true],
        ['√(x-1)', '1', true],
        ['√(x-1)+1', 1, false],
        ['√(x^5-x-1)', 1.1673039782614187, true],
        ['1/√(x^5-x-1)-10^18', 1.1673039782614187, true],
        ['1/√(x^5-x-1)+1', 1.1673039782614187, false],
        ['(x^5-x-1)²/(x^5-x-1)', 1.1673039782614187, false],
        ['asin(x)-π/2', 1, true],
        // Pol, hebbare Lücke und Vorzeichenwechsel über einen Pol
        ['1/(x-3)', 3, false],
        ['tan(ln(x))-1', Math.exp(-3.5 * Math.PI), false],
        ['tan(ln(x))-1', Math.exp(-3.75 * Math.PI), true],
        ['1/(x^5-x-1)-5', 1.1673039782614187, false],
        ['sin(4x)/cos(2x)', Math.PI / 4, false],
        ['sin(4x)/cos(2x)', 'π/4', false],
        ['x²/x', '0', false],
        ['ln(x)+x+800', 0, true],
        // Vom Rand 1 ist die Stelle 1 + 5·10⁻²⁰¹ gerundet nicht zu unterscheiden.
        ['ln(x+√(x²-1))-10^(-100)', 1, true],
        ['ln(x+√(x²-1))+10^(-100)', 1, false],
        // Ein quadratischer Rand ist nur aufgelöst exakt: Niemand errät 1/7 aus 0,1428…
        ['√(x²-1/49)+√(x+1)-√(8/7)', 1 / 7, true],
        ['√(x²-1/49)+√(x+1)-1', 1 / 7, false],
        ['ln(x)-1000', 'e^1000', true],
        // Beide Summanden sind bei −1 + 10^(−100) rund 10^9900; es zählt, was ohne Nenner bleibt.
        ['1/(10x+10)^100-1/(x+1)^99', '-1+10^(-100)', true],
        ['1/(10x+10)^100-1/(x+1)^99', '-1+2·10^(-100)', false],
        ['1/(10x+10)^100-1/(x+1)^99-1', -1, true],
        ['1/(x+1)^2+10^(-80)/(x+1)^4', -1, false],
        ['((10x+10)^100-(x+1)^99)/(x+1)', -1, true],
        ['(x+1)^99/(x+1)', -1, false],
        // Berührungen und Ränder ohne exakten Wert zeigt der Teil, der dort null wird.
        ['(x^5-x-1)²', 1.1673039782614187, true],
        ['(x^5-x-1)²+10^(-30)', 1.1673039782614187, false],
        ['√(x^5-x-1)+(x^5-x-1)²', 1.1673039782614187, true],
        ['√(x^5-x-1)+10^(-22)', 1.1673039782614187, false],
        ['√(x-1)·3^(4·10^9·x)', '1', true],
        ['√(cos(x)-x)+√(x-cos(x))', 0.7390851332151607, true],
        // Nur an dieser Stelle hat die Wurzel dort einen Wert; ringsum ist der Radikand negativ.
        ['√(x²·(x-1))', '0', true],
        ['(x²·(x-1))^(1/4)-x', '0', true],
        ['√(x²·(x-1))+1', '0', false],
        ['√((x-2)²·(x-5))', '2', true],
        ['ln(1+√(x^6·(x-6)))', '0', true],
        // Die Null unter der Wurzel zeigt erst das Vereinfachen oder der Vorzeichenwechsel.
        ['√(π·x+x+3)', '-3/(π+1)', true],
        ['√(π·x+x+3)+1', '-3/(π+1)', false],
        ['√(x²-e·x-1)', '(e+√(e²+4))/2', true],
        ['√(2^x-√2·3^x)', 'ln(2)/(2·(ln(2)-ln(3)))', true],
        // Nicht jeder Summand des Randes lässt sich durch die übrigen ersetzen.
        ['√(e^x-x-2)', 1.1461932206205827, true],
        ['√(sin(x)-x+0.7)', 1.6925920636113572, true],
        ['√(sin(x)-x+0.7)+10^(-22)', 1.6925920636113572, false],
        // Fast null ist noch nicht null, und fast gleich nicht gleich.
        ['sin(x)-1-e^x', -39.269908169872416, false],
        ['x·(ln(cosh(1)+sinh(1))-1)', '1', null],
    ])('%s bei %s: %s', (source, x, expected) => {
        expect(check(source, x)).toBe(expected);
    });

    it('widerlegt keine Stelle, deren Bedingung nicht auszurechnen ist', () => {
        expect(check('x·ln((3+√(x²·(x-1)))^100001-2)', '0')).not.toBe(false);
        expect(check('x·ln((3+√(x²·(x-1)))^11-2)', '0')).toBe(true);
    });

    it('entscheidet neben jeder Lücke richtig', async () => {
        const place = fc.integer({ min: -40, max: 40 }).filter((p) => p !== 0);
        const depth = fc.integer({ min: 36, max: 900 });
        await fc.assert(
            fc.property(place, depth, fc.boolean(), (p, c, isLeft) => {
                // ln|x − p| = −c hat Lösungen im Abstand e^(−c), bei +c dagegen keine in der Nähe.
                const argument = isLeft ? `${p}-x` : `x-(${p})`;
                expect(check(`ln(${argument})+${c}`, p)).toBe(true);
                expect(check(`ln(${argument})-${c}`, p)).toBe(false);
                expect(check(`ln(${argument})+${c}`, String(p))).toBe(false);
            }),
            { numRuns: 60 },
        );
    });
});
