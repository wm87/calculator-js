import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    call,
    constantValue,
    contentOf,
    expand,
    fraction,
    integer,
    isNonNegative,
    isPositive,
    ONE,
    power,
    product,
    reciprocal,
    replace,
    squareRoot,
    sum,
    variableOf,
    X,
    type SumTerm,
    type Term,
} from '../../../src/core/calculus/term.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { certainSign } from '../../../src/core/calculus/precise.ts';
import { constant, term, written } from './arbitrary.ts';
import {
    big,
    known,
    negate,
    NOTHING,
    pi,
    scale,
    signOf,
    topOf,
    type Big,
    type Known,
} from './oracle.ts';

describe('kanonische Form', () => {
    it.each([
        ['x+x', '2·x'],
        ['x·x·x', 'x^3'],
        ['2(x+1)', '2·x + 2'],
        ['(2x+2)·x', '2·x·(x + 1)'],
        ['x-x', '0'],
        ['x/x', '1'],
        ['√(x²)', '|x|'],
        ['√x·√x', 'x'],
        ['(√x)^2', 'x'],
        ['(x³)^(1/3)', 'x'],
        ['x²/|x|', '|x|'],
        ['x³/|x|', 'x·|x|'],
        ['|x|²', 'x^2'],
        ['|-2x|', '2·|x|'],
        ['|x²+x+1|', 'x^2 + x + 1'],
        ['|x·sin(x)|', '|x·sin(x)|'],
        ['|e^x·x|', 'e^x·|x|'],
        ['√(4x)', '2·√(x)'],
        ['√(8x+8)', '2·√(2·x + 2)'],
        ['√(x·e^x)', 'e^(x/2)·√(x)'],
        ['√(-x)', '√(−x)'],
        ['e^(ln(x))', 'x'],
        ['e^(2ln(x)+1)', 'e·x^2'],
        ['e^x·e^x', 'e^(2·x)'],
        ['2^x·2', '2·2^x'],
        ['1^x', '1'],
        ['0^π+x', 'x'],
        ['ln(x²)', '2·ln|x|'],
        ['ln(1/x)', '−ln(x)'],
        ['ln(2^x)', 'x·ln(2)'],
        ['ln(e)', '1'],
        ['ln(8)', '3·ln(2)'],
        ['ln(1/9)', '−2·ln(3)'],
        ['sin(-x)', '−sin(x)'],
        ['cos(-x)', 'cos(x)'],
        ['sin(x+π/2)', 'cos(x)'],
        ['sin(x-π)', '−sin(x)'],
        ['cos(x+3π/2)', 'sin(x)'],
        ['cos(2x+4π)', 'cos(2·x)'],
        ['tan(x+π)', 'tan(x)'],
        ['tan(π/2-x)', 'cos(x)/sin(x)'],
        ['sin(x+π/3)', 'sin(x + π/3)'],
        ['cos|x|', 'cos(x)'],
        ['arccos(-x)', 'π − arccos(x)'],
        ['sin(arcsin(x))', 'x'],
        ['cos(arcsin(x))', '√(1 − x^2)'],
        ['sin(arccos(x))', '√(1 − x^2)'],
        ['sin(arctan(x))', 'x/√(x^2 + 1)'],
        ['cos(arctan(x))', '1/√(x^2 + 1)'],
        ['1/(1-x)', '1/(1 − x)'],
    ])('%s = %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it.each([
        ['1.01^3650', '(101/100)^3650'],
        ['1.0001^10000·1.0001', '(10001/10000)^10001'],
        ['1.0001^10000/1.0001^9000', '(10001/10000)^1000'],
        ['√(1.0001^10000)', '(10001/10000)^5000'],
        ['(-1.0001)^10001', '−(10001/10000)^10001'],
        ['0.99^5000', '(99/100)^5000'],
        ['1.0201^5000/1.01^3', '(101/100)^9997'],
        ['√(1.0001^10001)', '(√(10001)·(10001/10000)^5000)/100'],
        ['1.5^20', '3486784401/1048576'],
    ])(
        'lässt Potenzen mit langem Bruch und gewöhnlichem Wert stehen: %s = %s',
        (source, expected) => {
            expect(written(source)).toBe(expected);
        },
    );

    it('vereint Vielfache derselben Summe unabhängig von der Reihenfolge', () => {
        const powers = [
            power(term('1+x/5000'), integer(5000)),
            power(term('1+x/7000'), integer(5000)),
            power(term('3x+15000'), integer(5000)),
            term('x+7000'),
        ];
        const [first, ...others] = [
            product(...powers),
            product(...powers.toReversed()),
            powers.reduce((result, factor) => product(factor, result)),
        ];
        for (const other of others) expect(other.key).toBe(first.key);
        const [a, b] = [term('(1+x/5000)^5000'), term('(2+x/2500)^5000')];
        expect(product(a, b).key).toBe(product(b, a).key);
    });

    it('rechnet mit langen Potenzen von Zahlen so genau wie mit kurzen', async () => {
        const part = fc.integer({ min: 2, max: 400 });
        const exponent = fc.integer({ min: 1, max: 1500 });
        await fc.assert(
            fc.property(part, part, exponent, exponent, (n, d, m, k) => {
                const base = fraction(n, d);
                const raise = (value: Term, height: number): Term => power(value, integer(height));
                expect(product(raise(base, m), raise(base, k)).key).toBe(raise(base, m + k).key);
                expect(raise(product(base, base), m).key).toBe(raise(base, 2 * m).key);
                expect(raise(product(integer(-1), base), 2 * m).key).toBe(raise(base, 2 * m).key);
                expect(product(raise(base, m), raise(fraction(d, n), m)).key).toBe(ONE.key);
            }),
            { numRuns: 40 },
        );
    });

    it('erkennt auch Differenzen von stehen gelassenen Potenzen als null', () => {
        const difference = (source: string): number | null => certainSign(constant(source));
        expect(difference('1.0001^10000-1.0001·1.0001^9999')).toBe(0);
        expect(difference('1.0001^9999·1.0001-1.0002^10000')).toBe(-1);
        expect(difference('1.00020001^5000-1.0001^10000')).toBe(0);
        expect(difference('1.0001^10000·0.9999^10000-0.99999999^10000')).toBe(0);
        expect(difference('√(1.0001^10001)-1.0001^5000·√1.0001')).toBe(0);
    });

    // Der Kern rechnet mit (x + 365)^365/365^365; dieser Nenner hätte 936 Ziffern.
    it.each([
        ['(1+x/100)^20', '(x/100 + 1)^20'],
        ['x·(1+x/100)^20', 'x·(x/100 + 1)^20'],
        ['(2x+2)^200', '(2·x + 2)^200'],
        ['(21x+100)·(1+x/100)^40/100', '((21·x + 100)·(x/100 + 1)^40)/100'],
        ['1/(1+x/365)^365', '1/(x/365 + 1)^365'],
        ['-365/364·(1+x/365)^(-364)', '−365/(364·(x/365 + 1)^364)'],
        ['e^x·(sin(x)/100+1)^99', '(sin(x)/100 + 1)^99·e^x'],
        ['(1+x/12)^12', '(x/12 + 1)^12'],
        ['(1+x/365)^365', '(x/365 + 1)^365'],
        ['(1+x/5000)^5000', '(x/5000 + 1)^5000'],
        ['(-1-x/365)^365', '−(x/365 + 1)^365'],
        ['(-1-x/365)^366', '(x/365 + 1)^366'],
        ['(1+x/100)^(201/2)', '(x/100 + 1)^(201/2)'],
        ['(1+x/365)^365·(1+x/365)', '(x/365 + 1)^366'],
        ['(1+x/365)^365/(x+365)^365', '1/365^365'],
        ['(3x+6)^300/(x+2)^300', '3^300'],
        ['(2x+4)^200/(3x+6)^200', '(2/3)^200'],
        ['(2x+2)^200/(x+2)^200', '(x + 1)^200/(x/2 + 1)^200'],
        ['(x/5000+1)^5000/(x+5000)^5000', '(x/5000 + 1)^5000/(x + 5000)^5000'],
        // Zu jeder Klammer gehört ihre eigene Zahl.
        ['(1+x/12)^120·(1+x/365)^365', '(x/12 + 1)^120·(x/365 + 1)^365'],
        ['(1+x/2)^40·(1+x/6)^30', '(x/2 + 1)^40·(x/6 + 1)^30'],
        ['(1+x/12)^300/(1+x/365)^500', '(x/12 + 1)^300/(x/365 + 1)^500'],
        ['(1+x/10007)^365', '(x/10007 + 1)^365'],
        ['(1+x/1000)^2000·(1+x/365)^1200', '(x/1000 + 1)^2000·(x/365 + 1)^1200'],
        ['(1+x/1000)^2000·(1+x²/1000)^1100', '(x/1000 + 1)^2000·(x^2/1000 + 1)^1100'],
        ['(1+x/365)^2000·(1+x/365)^2000', '(x/365 + 1)^4000'],
        ['(1+x/1000)^2000/1000^1100', '(x/1000 + 1)^2000/10^3300'],
        ['(x+365)^365·7^300', '7^300·(x + 365)^365'],
        // Auch in Summen, die selbst in einer Potenz stehen
        ['1/((1+x/365)^120/2+1)', '1/((x/365 + 1)^120/2 + 1)'],
        ['1/(2(1+x/50)^(-400)+(1+x/100)^(-120))', '1/(1/(x/100 + 1)^120 + 2/(x/50 + 1)^400)'],
        ['√((1+x/10)^(-360)+(1+x/12)^360)', '√((x/12 + 1)^360 + 1/(x/10 + 1)^360)'],
        ['√((1+x/20)^365+2)', '√((x/20 + 1)^365 + 2)'],
        ['x/((1-x/12)^360·x+2(1-x/12)^365)', 'x/(x·(x/12 − 1)^360 − 2·(x/12 − 1)^365)'],
        // Wurzeln aus der Zahl gehören ebenfalls in die Klammer.
        ['(1+x/12)^(121/2)', '(x/12 + 1)^(121/2)'],
        ['1/(1-x/100)^(320/3)', '1/(1 − x/100)^(320/3)'],
        ['√3·(1+x/365)^365', '√(3)·(x/365 + 1)^365'],
        ['√(1.01^3651)', '(√(101)·(101/100)^1825)/10'],
        // Kurze Faktoren und einfache Klammern bleiben, wie sie sind.
        ['1/(70436678·(x+100)²·7^30)', '1/(70436678·7^30·(x + 100)^2)'],
        ['(x+1)·sin(x)/7^30', '((x + 1)·sin(x))/7^30'],
    ])('schreibt hohe Potenzen von Summen ohne lange Zahlen: %s = %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('behält den Wert, wenn Vielfache derselben Summe zusammenkommen', async () => {
        const small = fc.integer({ min: 1, max: 40 });
        const shift = fc.integer({ min: -30, max: 30 }).filter((value) => value !== 0);
        const factor = fc.record({
            n: shift,
            d: small,
            isShifted: fc.boolean(),
            exponent: fc.integer({ min: -90, max: 90 }),
        });
        await fc.assert(
            fc.property(shift, fc.array(factor, { minLength: 2, maxLength: 4 }), (q, factors) => {
                // An der Stelle x = 101/7 ist keine der Summen null.
                const x = fraction(101, 7);
                const linear = (isShifted: boolean, at: Term): Term =>
                    sum(at, integer(isShifted ? q + 1 : q));
                const powers = (at: Term): Term[] =>
                    factors.map(({ n, d, isShifted, exponent }) =>
                        power(product(fraction(n, d), linear(isShifted, at)), integer(exponent)),
                    );
                // Eingesetzt sind es Zahlen, und die rechnet der Kern ohne Umformung aus.
                const expected = powers(x).reduce((result, part) => product(result, part));
                expect(replace(product(...powers(X)), X, x).key).toBe(expected.key);
            }),
        );
    });

    it('schreibt hohe Potenzen so, dass wieder derselbe Term gelesen wird', async () => {
        const digit = fc.integer({ min: 1, max: 400 });
        const exponents = fc.constantFrom(-150, -65, -21, 20, 33, 64.5, 100, 365);
        await fc.assert(
            fc.property(digit, digit, digit, exponents, exponents, (a, b, k, m, n) => {
                const source = `(${a}x+${b})·(1+x/${k})^(${m})·(3-x/${a})^(${Math.trunc(n)})/${b}`;
                const value = term(source);
                expect(term(formatTerm(value)).key).toBe(value.key);
            }),
        );
    });

    it('zählt gleiche Potenzen des Betrags nicht doppelt', () => {
        expect(formatTerm(product(call('abs', X), power(X, integer(-2))))).toBe('1/|x|');
    });
});

describe('exakte Werte', () => {
    it.each([
        ['√12', '2·√(3)'],
        ['√(10007²)', '10007'],
        ['√12345678987654321', '111111111'],
        ['(10007³)^(1/3)', '10007'],
        ['1/√2', '√(2)/2'],
        ['√(2/3)', '√(6)/3'],
        ['8^(2/3)', '4'],
        ['√(5+2√6)', '√(2) + √(3)'],
        ['√(3-2√2)', '√(2) − 1'],
        ['sin(π/6)', '1/2'],
        ['sin(7π/6)', '−1/2'],
        ['cos(3π/4)', '−√(2)/2'],
        ['cos(π/5)', '√(5)/4 + 1/4'],
        ['sin(π/7)', 'sin(π/7)'],
        ['sin(8π/7)', '−sin(π/7)'],
        ['tan(π/3)', '√(3)'],
        ['tan(3π/4)', '−1'],
        ['tan(π)', '0'],
        ['tan(7π/12)', '−√(3) − 2'],
        ['tan(π/7)', 'tan(π/7)'],
        ['arcsin(√3/2)', 'π/3'],
        ['arccos(-1/2)', '(2·π)/3'],
        ['arctan(-√3)', '−π/3'],
        ['arccos(0)', 'π/2'],
        ['cosh(0)', '1'],
        ['tanh(0)', '0'],
    ])('%s = %s', (source, expected) => {
        expect(formatTerm(constant(source))).toBe(expected);
    });

    it.each([
        ['1/0', 'Division durch null'],
        ['0^0', '0⁰ ist nicht definiert'],
        ['0^(-1/2)', 'Division durch null'],
        ['0^x', 'Basis muss positiv sein'],
        ['0^(-π)', 'Division durch null'],
        ['√(-4)', 'Wurzel aus einer negativen Zahl'],
        ['√(1-√2)', 'Wurzel aus einer negativen Zahl'],
        ['(-2)^x', 'Basis muss positiv sein'],
        ['ln(0)', 'Logarithmus nur für Werte > 0'],
        ['ln(1-√2)', 'Logarithmus nur für Werte > 0'],
        ['tan(π/2)', 'Tangens nicht definiert'],
        ['arcsin(2)', 'Arkussinus nur für Werte von −1 bis 1'],
        ['9^(9^9)', 'Zahl zu groß'],
    ])('%s ist nicht definiert', (source, message) => {
        expect(() => term(source)).toThrow(message);
    });

    it('lehnt Integralfunktionen an ihren Polen ab', () => {
        expect(() => call('Ei', integer(0))).toThrow('nicht definiert');
        expect(() => call('Ci', integer(0))).toThrow('nicht definiert');
    });

    it.each([
        ['(1-√2)^x', 'Basis muss positiv sein'],
        ['cos(2)^x', 'Basis muss positiv sein'],
        ['erf(-1)^(x+1)', 'Basis muss positiv sein'],
        ['x·(1-√2)^√2', 'Basis muss positiv sein'],
        ['x+Ci(-5)', 'Ci nur für Werte > 0'],
        ['x+0·Ci(1-√2)', 'Ci nur für Werte > 0'],
    ])('lehnt die negative Konstante in %s ab', (source, message) => {
        expect(() => term(source)).toThrow(message);
    });

    // Die Exponenten sind genau 1; bewiesen ist das hier nicht, das Gegenteil aber erst recht nicht.
    it.each([
        ['x·(1-√2)^(sin(1)^2+cos(1)^2)', '(1 − √(2))^(cos(1)^2 + sin(1)^2)·x'],
        ['x·(1-√2)^(ln(6)/(ln(2)+ln(3)))', '(1 − √(2))^(ln(6)/(ln(2) + ln(3)))·x'],
        ['x·(-2)^(cosh(1)^2-sinh(1)^2)', '(−2)^(cosh(1)^2 − sinh(1)^2)·x'],
    ])('lässt %s stehen', (source, expected) => {
        expect(formatTerm(term(source))).toBe(expected);
    });

    it.each([
        ['0^(erf(1)-1/2)+1', '1'],
        ['0^(1/2-erf(1))', 'Division durch null'],
        ['0^(ln(6)-ln(2)-ln(3))', 'nicht genau genug'],
        ['0^x', 'Basis muss positiv sein'],
    ])('unterscheidet bei %s, was über den Exponenten feststeht: %s', (source, expected) => {
        const write = (): string => {
            try {
                return formatTerm(term(source));
            } catch (error) {
                return String(error);
            }
        };
        expect(write()).toContain(expected);
    });

    it('rechnet mit negativen Basen, solange der Exponent ganz ist', () => {
        expect(formatTerm(term('x·(1-√2)^2'))).toBe('(√(2) − 1)^2·x');
        expect(formatTerm(term('(√2-1)^x'))).toBe('(√(2) − 1)^x');
        expect(formatTerm(term('x+Ci(√2-1)'))).toBe('x + Ci(√(2) − 1)');
    });

    it.each([
        ['erf(1/2)', 0.5204998778130465],
        ['2·Ei(-1)', -0.4387678687910406],
        ['cos(π·erf(1/2))', Math.cos(Math.PI * 0.5204998778130465)],
        ['(1-√2)^(2^60+1)+1', 1],
        ['(1-√6)^(2^53+1)', -Infinity],
        ['(1-√6)^(2^53)', Infinity],
    ])('kennt den Zahlenwert von %s', (source, expected) => {
        const value = constantValue(constant(source));
        if (Number.isFinite(expected)) expect(value).toBeCloseTo(expected, 14);
        else expect(value).toBe(expected);
    });
});

describe('Winkel im Bereich der Hauptwerte', () => {
    it.each([
        ['arcsin(sin(1/2))', '1/2'],
        ['arcsin(-sin(1))', '−1'],
        ['arccos(cos(3))', '3'],
        ['arctan(tan(1))', '1'],
        // 2 liegt jenseits von π/2, 4 jenseits von π.
        ['arcsin(sin(2))', 'arcsin(sin(2))'],
        ['arccos(cos(4))', 'arccos(cos(4))'],
        ['arctan(tan(2))', 'arctan(tan(2))'],
    ])('%s = %s', (source, expected) => {
        expect(formatTerm(term(source))).toBe(expected);
    });
});

describe('Vorzeichen', () => {
    it.each(['x²', '|x|', 'e^x', 'cosh(x)', 'x²+1', 'x²-2x+1', '√x', '2+cos(x)', 'x²+|x|'])(
        '%s ist nie negativ',
        (source) => {
            expect(isNonNegative(term(source))).toBe(true);
        },
    );

    it.each(['e^x', 'cosh(x)', 'x²+1', 'x²+x+1', '3+2sin(x)', 'x²-√2·x+1'])(
        '%s ist positiv',
        (source) => {
            expect(isPositive(term(source))).toBe(true);
        },
    );

    it.each(['x', 'x²', 'x²-2x+1', 'x²-1', 'sin(x)', '1+cos(x)', '1+x·sin(x)', 'x³+1', '1-x²'])(
        '%s ist nicht sicher positiv',
        (source) => {
            expect(isPositive(term(source))).toBe(false);
        },
    );

    // In Gleitkommazahlen bleibt von diesen Schranken ein Rundungsrest oder gar nichts übrig.
    it.each([
        ['√2+√11-√2·sin(x)-√11·sin(x)', 'nonnegative'],
        ['√2+√3+√17-(√2+√3+√17)·cos(x)', 'nonnegative'],
        ['√2+√11+10^(-30)-√2·sin(x)-√11·sin(x)', 'positive'],
        ['√2+√11-10^(-30)-√2·sin(x)-√11·sin(x)', null],
        ['e·x²-2e·x+e', 'nonnegative'],
        ['x²-200000000x+10^16', 'nonnegative'],
        ['x²-200000000x+9999999999999999', null],
        ['x²-200000000x+10000000000000001', 'positive'],
        ['x²-2x+1-10^(-20)', null],
        ['x²-2x+1+10^(-20)', 'positive'],
        ['3/2+Si(1)·cos(x)', 'positive'],
        ['erf(-1)·x²', null],
    ])('%s ist %s', (source, expected) => {
        const value = term(source);
        const sign = isPositive(value) ? 'positive' : isNonNegative(value) ? 'nonnegative' : null;
        expect(sign).toBe(expected);
    });

    it('behauptet kein Vorzeichen, das nicht an jeder Stelle gilt', async () => {
        const summand = fc.oneof(
            fc.constantFrom(2, 3, 5, 7, 11, 13, 17).map((n) => known.call('√', known.number(n))),
            fc.constantFrom(known.pi, known.e, known.call('erf', known.number(1, 2))),
            fc.integer({ min: 1, max: 9 }).map((n) => known.number(n, 3)),
        );
        const rest = fc.constantFrom(0n, 1n, -1n).map((n) => known.number(n, 10n ** 25n));
        const wave = known.call('sin', known.x);
        // a + b + c − (a + b + c)·sin x berührt null, Summand für Summand geschrieben
        const touching = fc
            .tuple(fc.array(summand, { minLength: 1, maxLength: 4 }), rest)
            .map(([parts, shift]) =>
                parts
                    .map((part) => known.difference(part, known.product(part, wave)))
                    .reduce(known.sum, shift),
            );
        // a·x² − 2ah·x + ah² ebenso, bei x = h
        const square = fc
            .tuple(summand, fc.integer({ min: -(10 ** 8), max: 10 ** 8 }), rest)
            .map(([a, h, shift]) => {
                const terms = [
                    known.product(a, known.power(known.x, 2)),
                    known.product(known.product(known.number(-2 * h), a), known.x),
                    known.product(known.number(BigInt(h) ** 2n), a),
                ];
                return { term: terms.reduce(known.sum, shift), h };
            });
        const check = (source: string, at: Known['at'], places: readonly Big[]): void => {
            const value = term(source);
            const [isAbove, isNotBelow] = [isPositive(value), isNonNegative(value)];
            for (const x of places) {
                const y = at(x)?.value ?? NOTHING;
                // Nach Bauart ist y null oder mindestens 10⁻²⁵, alles viel Kleinere ist Rundung.
                const sign = topOf(y) < -300 ? 0 : signOf(y);
                if (isAbove) expect(sign, source).toBe(1);
                if (isNotBelow) expect(sign, source).not.toBe(-1);
            }
        };
        const quarter = scale(pi(), -1);
        await fc.assert(
            fc.property(touching, square, (f, { term: g, h }) => {
                check(f.source, f.at, [quarter, NOTHING, negate(quarter)]);
                check(g.source, g.at, [big(h), big(h + 1), NOTHING]);
            }),
            { numRuns: 100 },
        );
    });
});

describe('Umbau', () => {
    it('multipliziert aus', () => {
        expect(formatTerm(expand(term('(x+1)³')))).toBe('x^3 + 3·x^2 + 3·x + 1');
        expect(formatTerm(expand(term('(x+1)(x-1)·e^x')))).toBe('x^2·e^x − e^x');
    });

    it('lässt sehr hohe Potenzen von Summen stehen', () => {
        expect(formatTerm(expand(term('(x+1)^50')))).toBe('(x + 1)^50');
    });

    it('ersetzt Teilterme und findet die Variable', () => {
        expect(formatTerm(replace(term('sin(x)+x²'), X, integer(0)))).toBe('0');
        expect(variableOf(constant('π')).key).toBe(X.key);
    });

    it('bestimmt den gemeinsamen Zahlenfaktor', () => {
        const value = sum(product(fraction(-2, 3), X), fraction(4, 9)) as SumTerm;
        expect(contentOf(value)).toEqual({ n: -2n, d: 9n });
        expect(formatTerm(reciprocal(value))).toBe('9/(2·(2 − 3·x))');
        expect(formatTerm(squareRoot(value))).toBe('√(4 − 6·x)/3');
    });
});
