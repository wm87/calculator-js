import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { exp, fraction, integer, number, PI, power } from '../../../src/core/calculus/term.ts';
import { fromTerm, type Value } from '../../../src/core/calculus/value.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { displayRational } from '../../../src/core/exact/decimal.ts';
import {
    absolute,
    add,
    divide,
    integerRoot,
    multiply,
    negate,
    rational,
    type Rational,
} from '../../../src/core/exact/rational.ts';
import { readAnswer, toValue, type Answer } from '../../../src/core/radix/answer.ts';
import { INPUT_BASES, INPUT_BASE_NAMES, type InputBase } from '../../../src/core/radix/bases.ts';
import { createEntry, titleOf } from '../../../src/core/radix/entry.ts';
import { evaluateRadix, type RadixResult } from '../../../src/core/radix/evaluate.ts';
import {
    displayInBase,
    roundForDisplay,
    writeRounded,
    writeSource,
} from '../../../src/core/radix/inspect.ts';
import { describeResult } from '../../../src/core/radix/notice.ts';
import type { WordFormat } from '../../../src/core/radix/word.ts';

const free: WordFormat = { width: null, isSigned: true };
const int8: WordFormat = { width: 8, isSigned: true };
const int64: WordFormat = { width: 64, isSigned: true };

const rootOf = (value: bigint): Value => fromTerm(power(number(rational(value)), fraction(1, 2)));
const root2 = rootOf(2n);
/** Ergebnis einer Näherungsrechnung, von dem nur die Gleitkommazahl bekannt ist */
const approximate = (value: number): Value => ({ value, exact: null });

const evaluate = (
    source: string,
    ans: Value | null,
    format = free,
    base: InputBase = 'DEC',
): RadixResult => {
    const result = evaluateRadix(source, { base, format, ans: readAnswer(ans) });
    if (result === null) throw new Error('leer');
    return result;
};
const failureOf = (source: string, ans: Value, format = free): string => {
    try {
        evaluate(source, ans, format);
        return '';
    } catch (error) {
        if (error instanceof CalculatorError) return error.message;
        throw error;
    }
};

const isWithin = (distance: Rational, limit: Rational): boolean =>
    absolute(distance.n) * limit.d <= limit.n * distance.d;

/**
 * Der Wert, auf eine bis vierzig geltende Ziffern zur Basis gerundet, unabhängig vom Code der App.
 * Mehr Ziffern zeigt BIN von einer gerundeten Zahl nirgends.
 */
function roundings(value: Rational, radix: number): Rational[] {
    const base = BigInt(radix);
    const [n, d] = [absolute(value.n), value.d];
    let exponent = 0;
    while (n >= d * base ** BigInt(exponent + 1)) exponent += 1;
    while (n !== 0n && n * base ** BigInt(-Math.min(0, exponent)) < d) exponent -= 1;
    return Array.from({ length: 40 }, (_, index) => {
        const places = index - exponent;
        const up = base ** BigInt(Math.max(0, places));
        const down = base ** BigInt(Math.max(0, -places));
        const digits = (2n * n * up + d * down) / (2n * d * down);
        return rational((value.n < 0n ? -digits : digits) * down, up);
    });
}

/** ANS, wie BIN es kennt, und sein wahrer Wert */
interface Known {
    readonly answer: Answer | null;
    readonly truth: Rational;
}

/** Rechenausdruck in ANS samt seinem wahren Wert, falls es einen gibt */
interface Case {
    readonly source: string;
    readonly compute: (ans: Rational) => Rational | null;
}
const expressions = fc.letrec<{ expression: Case }>((tie) => {
    const combine = (
        symbol: string,
        apply: (a: Rational, b: Rational) => Rational | null,
    ): fc.Arbitrary<Case> =>
        fc.tuple(tie('expression'), tie('expression')).map(([a, b]) => ({
            source: `(${a.source})${symbol}(${b.source})`,
            compute: (ans) => {
                const [x, y] = [a.compute(ans), b.compute(ans)];
                return x === null || y === null ? null : apply(x, y);
            },
        }));
    return {
        expression: fc.oneof(
            { maxDepth: 4, withCrossShrink: true },
            { weight: 3, arbitrary: fc.constant<Case>({ source: 'ANS', compute: (ans) => ans }) },
            {
                weight: 1,
                arbitrary: fc.tuple(fc.bigInt(0n, 5000n), fc.bigInt(1n, 60n)).map(([n, d]) => ({
                    source: `${n}/${d}`,
                    compute: () => rational(n, d),
                })),
            },
            { weight: 2, arbitrary: combine('+', add) },
            { weight: 2, arbitrary: combine('-', (a, b) => add(a, negate(b))) },
            { weight: 2, arbitrary: combine('*', multiply) },
            { weight: 2, arbitrary: combine('/', (a, b) => (b.n === 0n ? null : divide(a, b))) },
            {
                weight: 1,
                arbitrary: fc
                    .tuple(tie('expression'), fc.integer({ min: -4, max: 6 }))
                    .map(([base, exponent]) => ({
                        source: `(${base.source})**${exponent}`,
                        compute: (ans: Rational) => {
                            const value = base.compute(ans);
                            if (value === null || (value.n === 0n && exponent < 0)) return null;
                            const size = BigInt(Math.abs(exponent));
                            const [n, d] = [value.n ** size, value.d ** size];
                            return exponent < 0 ? rational(d, n) : rational(n, d);
                        },
                    })),
            },
        ),
    };
}).expression;

describe('Gerundetes ANS', () => {
    const relative = (digits: number, value: Rational): Rational =>
        multiply(value, rational(1n, 10n ** BigInt(digits)));

    it('geht mit allen bekannten Ziffern ein', () => {
        expect(readAnswer(fromTerm(fraction(1, 3)))).toEqual({
            value: rational(1n, 3n),
            error: null,
        });
        const answer = readAnswer(root2);
        if (answer?.error == null) throw new Error('√2 ist kein Bruch');
        expect(answer.error).toEqual(relative(50, answer.value));
        expect(displayRational(answer.value, 45)).toBe(
            '1.41421356237309504880168872420969807856967188',
        );
        expect(readAnswer(approximate(0.5))).toEqual({
            value: rational(1n, 2n),
            error: relative(15, rational(1n, 2n)),
        });
        expect(readAnswer(approximate(Infinity))).toBeNull();
        expect(readAnswer(null)).toBeNull();
        // e^1000 ist zu groß für eine Gleitkommazahl und trotzdem bekannt.
        const large = readAnswer(fromTerm(exp(number(rational(1000n)))));
        expect(displayRational(large?.value ?? rational(0n))).toBe('1.97007111402·10⁴³⁴');
    });

    it('zeigt in jeder Basis nur Ziffern, die feststehen', () => {
        const result = evaluate('ANS', root2);
        // √2 = 1.6A09E667F3BCC908…₁₆
        expect(displayInBase(result, 'HEX', free)).toBe('≈ 1.6A09E667F');
        expect(displayInBase(result, 'DEC', free)).toBe('≈ 1.41421356237');
        expect(displayInBase(result, 'OCT', free)).toBe('≈ 1.324047463177');
        expect(writeSource(result, 'DEC', free)).toBe('1.4142135623731');
        expect(displayInBase(evaluate('1/3', root2), 'DEC', free)).toBe('0.(3)');
    });

    const scale = 10n ** 100n;
    const roots = (create: (n: bigint) => Value): fc.Arbitrary<Known> =>
        fc
            .bigInt({ min: 2n, max: 10n ** 6n })
            .filter((n) => integerRoot(n) ** 2n !== n)
            .map((n) => ({
                answer: readAnswer(create(n)),
                truth: rational(integerRoot(n * scale * scale), scale),
            }));
    /** Jede Abweichung, die die Fehlerschranke zulässt, vor allem die größte */
    const edges: fc.Arbitrary<Known> = fc
        .record({
            n: fc.bigInt({ min: -(10n ** 6n), max: 10n ** 6n }).filter((n) => n !== 0n),
            d: fc.bigInt(1n, 10n ** 7n),
            digits: fc.integer({ min: 3, max: 30 }),
            share: fc.constantFrom(-4n, -4n, -1n, 0n, 3n, 4n, 4n),
        })
        .map(({ n, d, digits, share }) => {
            const value = rational(n, d);
            const error = relative(digits, rational(absolute(value.n), value.d));
            const truth = add(value, multiply(error, rational(share, 4n)));
            return { answer: { value, error }, truth };
        });

    it.each([
        ['aus der Formel', roots(rootOf)],
        ['als Gleitkommazahl', roots((n) => approximate(Math.sqrt(Number(n))))],
        ['mit beliebiger Abweichung', edges],
    ])('schließt in jeder Rechnung den wahren Wert ein: ANS %s', async (_, known) => {
        await fc.assert(
            fc.property(known, expressions, ({ answer, truth: ans }, { source, compute }) => {
                const truth = compute(ans);
                fc.pre(truth !== null);
                let result: RadixResult | null;
                try {
                    result = evaluateRadix(source, { base: 'DEC', format: free, ans: answer });
                } catch (error) {
                    // Auslöschung kann alle Ziffern kosten; eine Behauptung steht dann nicht da.
                    if (error instanceof CalculatorError) return;
                    throw error;
                }
                if (result === null) throw new Error('leer');
                const { value, error } = result;
                // Die Wurzeln des Orakels sind selbst um höchstens 10⁻¹⁰⁰ zu klein.
                const slack = multiply(rational(1n, 10n ** 70n), {
                    n: absolute(truth.n) + truth.d,
                    d: truth.d,
                });
                const distance = add(value, negate(truth));
                expect(isWithin(distance, add(error ?? rational(0n), slack))).toBe(true);
                if (error === null) return;
                for (const base of INPUT_BASE_NAMES) {
                    const { radix } = INPUT_BASES[base];
                    const shown = roundForDisplay(result, radix);
                    const candidates = roundings(truth, radix);
                    // Richtig gerundet ist die Anzeige, wenn auch der wahre Wert so gerundet wird.
                    expect(
                        candidates.some(({ n, d }) => n === shown.n && d === shown.d),
                        `${source}: ${displayInBase(result, base, free)}`,
                    ).toBe(true);
                }
            }),
        );
    });

    it.each([
        ['ANS**6', (x: Rational) => rational(x.n ** 6n, x.d ** 6n)],
        ['ANS**-3', (x: Rational) => rational(x.d ** 3n, x.n ** 3n)],
        ['ANS*(3-ANS)', (x: Rational) => multiply(x, add(rational(3n), negate(x)))],
        ['(ANS+1)/(ANS-2)', (x: Rational) => rational(x.n + x.d, x.n - 2n * x.d)],
    ])('erreicht auch an beiden Enden der Schranke den Wert von %s', (source, compute) => {
        const [middle, reach] = [rational(1n, 2n), rational(1n, 10n ** 6n)];
        const ans = { value: middle, error: reach };
        const result = evaluateRadix(source, { base: 'DEC', format: free, ans });
        for (const end of [add(middle, reach), add(middle, negate(reach))]) {
            const distance = add(result?.value ?? rational(0n), negate(compute(end)));
            expect(isWithin(distance, result?.error ?? rational(0n))).toBe(true);
        }
    });

    it.each([
        ['ANS**47', root2, '11863283.203'],
        ['ANS**48', root2, '16777216'],
        ['ANS**100', root2, '1125899906840000'],
        ['ANS**-100', root2, '8.881784197·10⁻¹⁶'],
        ['ANS**3000', root2, '3.50746621104·10⁴⁵¹'],
        ['ANS**100', fromTerm(PI), '5.18784831432·10⁴⁹'],
        ['ANS**200', approximate(1.1673039782614187), '27339661110800'],
        ['ANS*ANS + 3', root2, '5'],
    ])('rechnet auch mit hohen Potenzen weiter: %s', (source, ans, expected) => {
        expect(writeRounded(evaluate(source, ans))).toBe(expected);
    });

    it('rechnet auch lange Produkte und Summen zu Ende', () => {
        const write = (count: number, create: (index: number) => string, symbol: string): string =>
            writeRounded(
                evaluate(Array.from({ length: count }, (_, i) => create(i)).join(symbol), root2),
            );
        expect(write(80, () => 'ANS', '*')).toBe('1099511627780');
        expect(write(1000, () => 'ANS', '+')).toBe('1414.21356237');
        // Σ 1/(√2 + k) für k = 0 … 59, mit 50 Stellen nachgerechnet
        expect(write(60, (index) => `1/(ANS+${index})`, '+')).toBe('4.15638739432');
    });

    it('zählt mit, wie viele Ziffern eine Differenz auslöscht', () => {
        const ans = approximate(Math.SQRT2);
        const uncertain = 'Der Wert lässt sich nicht genau genug bestimmen';
        // √2 − 1.4142135623 = 7.3095…·10⁻¹¹, aber mit ANS = 1.414213562373096 sind es 7.3096·10⁻¹¹.
        expect(displayInBase(evaluate('ANS-1.4142135623', ans), 'DEC', free)).toBe(
            '≈ 0.0000000000731',
        );
        expect(failureOf('ANS-1.4142135623730951', ans)).toBe(uncertain);
        expect(failureOf('1/(ANS*ANS-2)', root2)).toBe(uncertain);
        expect(failureOf('ANS*ANS-2', root2)).toBe(uncertain);
        // Beide Male ist es dasselbe ANS, so ungenau es auch ist.
        expect(displayInBase(evaluate('ANS*1000-ANS*999', ans), 'DEC', free)).toBe(
            '≈ 1.41421356237',
        );
    });

    it.each([
        ['ANS-ANS', '0'],
        ['ANS*0+7', '7'],
        ['ANS**0', '1'],
        ['3*ANS-2*ANS-ANS+1/3', '0.(3)'],
    ])('nennt genau, was nicht von ANS abhängt: %s = %s', (source, expected) => {
        const result = evaluate(source, root2);
        expect(result.error).toBeNull();
        expect(displayInBase(result, 'DEC', free)).toBe(expected);
    });

    it.each([
        ['ANS % 10', 'DIV und MOD'],
        ['7 DIV ANS', 'DIV und MOD'],
        ['ANS AND 0xFF', 'AND'],
        ['1 << ANS', '<<'],
        ['NOT ANS', 'NOT'],
        ['2**ANS', 'Potenzen'],
        ['gcd(ANS; 10)', 'gcd'],
        ['popcnt(ANS)', 'popcnt'],
        ['max(ANS; 3)', 'max'],
    ])('rät bei %s nicht, welche ganze Zahl gemeint ist', (source, purpose) => {
        const reason = `Nur genaue ganze Zahlen für ${purpose} erlaubt; ANS ist gerundet`;
        // √2·10⁴⁰ ist 14142135623730950488…785696,7…; die Gleitkommazahl endet dagegen auf Nullen.
        for (const ans of [root2, approximate(1.4142135623730951e40), approximate(3)]) {
            expect(failureOf(source, ans)).toBe(reason);
        }
    });

    it('zieht aus einer gerundeten Zahl keine Wurzel, denn sie könnte ganz sein', () => {
        expect(failureOf('√ANS', approximate(17))).toBe(
            'Wurzel nur aus genauen Zahlen; ANS ist gerundet',
        );
    });

    it('unterscheidet null, zu groß und zu ungenau', () => {
        expect(failureOf('ANS/0', root2)).toBe('Division durch null');
        expect(failureOf('1/(ANS-ANS)', root2)).toBe('Division durch null');
        expect(failureOf('ANS**100000', root2)).toBe('Ergebnis zu groß');
        expect(failureOf('ANS**-100000', root2)).toBe('Ergebnis zu groß');
    });

    it.each([
        [
            fromTerm(power(number(rational(2n * 10n ** 40n)), fraction(1, 2))),
            '141421356237000000000',
        ],
        [root2, '1.41421356237'],
        [approximate(1e20), '100000000000000000000'],
    ])('passt in keine feste Breite, denn dort zählt jedes Bit: %o', (ans, digits) => {
        const reason = `ANS ≈ ${digits} ist gerundet; 64 Bit brauchen eine genaue ganze Zahl`;
        expect(failureOf('ANS', ans, int64)).toBe(reason);
        expect(failureOf('1+ANS*2', ans, int64)).toBe(reason);
        expect(evaluate('5', ans, int64).error).toBeNull();
    });

    it('nennt bei einem genauen ANS den Überlauf mit =', () => {
        const ans = fromTerm(number(rational(10n ** 20n)));
        const result = evaluate('ANS', ans, int64);
        expect(describeResult(result, int64).text).toBe(
            'Überlauf: ANS = 100000000000000000000 passt nicht in int64.',
        );
    });

    it('geht als neues ANS mit seiner Fehlerschranke weiter', () => {
        const again = (source: string, ans: Answer): Answer => {
            const result = evaluateRadix(source, { base: 'DEC', format: free, ans });
            if (result === null) throw new Error('leer');
            return result;
        };
        const { value, error } = again('ANS/2', evaluate('ANS*2', root2));
        expect(displayRational(value, 45)).toBe('1.41421356237309504880168872420969807856967188');
        expect(isWithin(error ?? rational(1n), relative(48, value))).toBe(true);
        const small = evaluate('ANS/10**400', root2);
        expect(writeRounded(again('ANS*10**400', small))).toBe('1.41421356237');
    });

    it.each<readonly [source: string, expected: Value | null]>([
        ['1/3', fromTerm(fraction(1, 3))],
        ['ANS*2', { value: 2 * Math.SQRT2, exact: null }],
        ['ANS/10**307', { value: Math.SQRT2 * 1e-307, exact: null }],
        // Außerhalb der Gleitkommazahlen gibt es keinen Wert, auch nicht 0 oder einen mit falschen Ziffern.
        ['ANS*10**400', null],
        ['ANS/10**400', null],
        ['ANS/10**320', null],
    ])('gibt %s nur mit richtigen Ziffern an die anderen Modi weiter', (source, expected) => {
        expect(toValue(evaluate(source, root2))).toEqual(expected);
    });

    it('sucht die Ziffern eines ANS, das sich nicht bestimmen lässt, nur einmal', () => {
        // e^(e^1000) hat mehr Stellen, als sich hinschreiben lassen.
        const ans = fromTerm(exp(exp(integer(1000))));
        const stepsOf = (): number => {
            const start = spentSteps();
            expect(readAnswer(ans)).toBeNull();
            return spentSteps() - start;
        };
        expect(stepsOf()).toBeGreaterThan(0);
        expect(stepsOf()).toBe(0);
    });

    it('schreibt auch winzige gerundete Zahlen lesbar in das Feld', () => {
        const result = evaluate('ANS/10**300', root2);
        const source = writeSource(result, 'DEC', free);
        expect(source).toBe(`14142135623731/1${'0'.repeat(313)}`);
    });
});

describe('Verlauf', () => {
    const record = (source: string, base: InputBase, format: WordFormat, ans: Value | null) => {
        const entry = createEntry(
            { source, base, format },
            readAnswer(ans),
            evaluate(source, ans, format, base),
        );
        return [titleOf(entry), entry.result];
    };

    it.each([
        ['10*11', 'DEC', free, '10*11  (unbegrenzt)', '110'],
        ['10*11', 'BIN', free, '10*11  (BIN, unbegrenzt)', '110'],
        ['10*11', 'HEX', free, '10*11  (HEX, unbegrenzt)', '110'],
        ['10*11', 'OCT', free, '10*11  (OCT, unbegrenzt)', '110'],
        ['FF', 'HEX', int8, 'FF  (HEX, int8)', 'FF'],
        ['5', 'DEC', { width: 16, isSigned: false }, '5  (uint16)', '5'],
    ] as const)('nennt zu %s in %s alles, was es bedeutet', (source, base, format, ...expected) => {
        expect(record(source, base, format, null)).toEqual(expected);
    });

    it('schreibt ein genaues ANS aus und nennt ein gerundetes daneben', () => {
        const third = fromTerm(fraction(1, 3));
        expect(record('ANS*3', 'DEC', free, third)).toEqual(['(1/3)*3  (unbegrenzt)', '1']);
        expect(record('ANS*2', 'HEX', free, root2)).toEqual([
            'ANS*2  (HEX, unbegrenzt, Ans ≈ 1.41421356237)',
            '≈ 2.D413CCCFE',
        ]);
        expect(record('5', 'DEC', free, root2)).toEqual(['5  (unbegrenzt)', '5']);
        const entry = createEntry(
            { source: 'ANS*2', base: 'DEC', format: free },
            readAnswer(root2),
            evaluate('ANS*2', root2),
        );
        expect(entry.ans).toBe(readAnswer(root2));
    });
});

describe('Meldung neben dem Ergebnis', () => {
    it('nennt das ANS, mit dem gerechnet wurde', () => {
        const result = evaluate('ANS*2', root2);
        expect(describeResult(result, free)).toEqual({
            text: 'ANS × 2 ≈ 2.82842712475, denn ANS ist hier gerundet.',
            tone: 'info',
            isLasting: true,
        });
        expect(describeResult(result, free, readAnswer(root2)).text).toBe(
            'ANS × 2 ≈ 2.82842712475, gerechnet mit dem damaligen ANS ≈ 1.41421356237.',
        );
    });

    it('kürzt sehr lange Rechnungen, aber nie das Ergebnis', () => {
        const sum = Array.from({ length: 600 }, (_, index) => String(index)).join('+');
        const { text } = describeResult(evaluate(sum, null), free);
        expect(text).toMatch(/^0 \+ 1 \+ 2 .*….* \+ 599 = 179700$/);
        expect(text.length).toBeLessThan(330);
        const ones = Array.from({ length: 200 }, () => '1').join('+');
        const overflow = describeResult(evaluate(ones, null, int8), int8).text;
        expect(overflow).toMatch(/^Überlauf: 1 \+ 1 .*….* \+ 1 = 128 passt nicht in int8\.$/);
        expect(overflow.length).toBeLessThan(360);
    });
});
