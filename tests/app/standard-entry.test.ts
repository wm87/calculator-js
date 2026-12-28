import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toText } from '../../src/core/calculus/notation.ts';
import { fraction } from '../../src/core/calculus/term.ts';
import { fromTerm } from '../../src/core/calculus/value.ts';
import { ANGLE_UNITS, type AngleUnit } from '../../src/core/expression/evaluator.ts';
import { greatestCommonDivisor } from '../../src/core/exact/rational.ts';
import type { Environment } from '../../src/core/standard/exact.ts';
import type { Evaluation } from '../../src/core/standard/formula.ts';
import { createEntry, describeEntry, writeLine, type Entry } from '../../src/standard/entry.ts';

const calculate = (
    source: string,
    angleUnit: AngleUnit = 'DEG',
    variables: Environment['variables'] = new Map(),
): Entry => createEntry(source, { angleUnit, ans: null, variables }, []);
const lineOf = (...calculation: Parameters<typeof calculate>): string =>
    toText(writeLine(calculate(...calculation)));
const factsOf = (source: string, unit?: AngleUnit): Record<string, string> =>
    Object.fromEntries(
        describeEntry(calculate(source, unit)).map(({ label, content }) => [
            label,
            toText(content),
        ]),
    );

describe('Sehr kleine und sehr große Ergebnisse', () => {
    it.each(['12^−9000', '0.99^100000', '0.3^10000', '−(0.7^10000)', 'q = 0.99^100000'])(
        'speichert %s nicht als null',
        (source) => {
            expect(() => calculate(source)).toThrow('Ergebnis zu klein');
        },
    );

    it.each([
        ['12^−9000×12^9001', '12^(−9000) × 12^9001 ≈ 12'],
        ['ln(0.99^100000)÷ln(0.99)', 'ln(0.99^100000) ÷ ln(0.99) ≈ 100000'],
        ['3^−20000×3^20000', '3^(−20000) × 3^20000 = 1'],
        // Null oder nicht zu unterscheiden davon
        ['atanh(tanh(2))−2', 'artanh(tanh(2)) − 2 ≈ 0'],
        ['x² = 1E−2600', 'x^2 = 1·10^(−2600): x_1 = −1·10^(−1300), x_2 = 1·10^(−1300)'],
        ['x−1E−1300 = 0', 'x − 1·10^(−1300) = 0: x = 1·10^(−1300)'],
        ['1E0010', '1·10^10 = 10000000000'],
    ])('rechnet mit %s weiter', (source, expected) => {
        expect(lineOf(source)).toBe(expected);
    });

    it('setzt jedes exakte Ergebnis mit demselben Wert wieder ein', async () => {
        const digits = fc.integer({ min: 1, max: 999_999 });
        await fc.assert(
            fc.property(digits, fc.integer({ min: -2500, max: 2500 }), (mantissa, exponent) => {
                const first = calculate(`${mantissa}×10^(${exponent})`);
                const again = calculate(first.insertion);
                expect(again.value?.exact).not.toBeNull();
                expect(again.value?.exact?.key).toBe(first.value?.exact?.key);
            }),
        );
    });
});

/** Rechnet in Folge; jede Zeile kennt das ANS und die Variablen der vorigen. */
function calculateAll(...sources: readonly string[]): Entry {
    const variables = new Map<string, Evaluation>();
    let last: Entry | null = null;
    for (const source of sources) {
        const environment = { angleUnit: 'RAD', ans: last?.answer ?? null, variables } as const;
        last = createEntry(source, environment, []);
        const { statement, value } = last;
        if (statement.type === 'assignment' && value !== null) variables.set(statement.name, value);
    }
    if (last === null) throw new Error('Keine Rechnung');
    return last;
}

describe('Gerundete Zahlen im Speicher', () => {
    // Jede Folge ergibt n, aber keine lässt sich exakt auflösen.
    const sequences: readonly (readonly [string, (n: number) => string[]])[] = [
        ['sinh(asinh(n))', (n) => [`sinh(asinh(${n}))`]],
        ['asinh(sinh(n))', (n) => [`asinh(sinh(${n}))`]],
        ['acosh(cosh(n))', (n) => [`acosh(cosh(${n}))`]],
        ['n·r ÷ r', (n) => ['r=asinh(2)', `${n}·r`, 'Ans/r']],
        ['r + n − r', (n) => ['r=asinh(2)', `r+${n}`, 'Ans−r']],
        ['r ÷ (r ÷ n)', (n) => ['r=asinh(5)', `r/${n}`, 'r/Ans']],
        ['(√√(n·r))⁴ ÷ r', (n) => ['r=acosh(3)', `√(${n}·r)`, '√Ans', 'Ans^4', 'Ans/r']],
        ['2·sinh(a) ÷ 2', (n) => [`a=asinh(${n})`, 'b=e^a', 'b−1/b', 'Ans/2']],
    ];

    it.each(sequences)('%s gilt danach als ganz', (_, sequence) => {
        const checks: readonly (readonly [string, (n: number) => number])[] = [
            ['floor(Ans)', (n) => n],
            ['ceil(Ans)', (n) => n],
            ['ggT(Ans; 12)', (n) => Number(greatestCommonDivisor(BigInt(n), 12n))],
            ['Ans nCr 1', (n) => n],
            ['Ans mod 7', (n) => n % 7],
            ['floor(Ans/7)', (n) => Math.floor(n / 7)],
            ['Ans!÷(Ans−1)!', (n) => n],
        ];
        for (let n = 1; n <= 30; n += 1) {
            const steps = sequence(n);
            expect([n, calculateAll(...steps, `Ans−${n}`).value?.value]).toEqual([n, 0]);
            for (const [source, expected] of checks) {
                const { value } = calculateAll(...steps, source);
                expect([n, source, value?.value]).toEqual([n, source, expected(n)]);
            }
        }
    });

    it.each([
        ['1.1', 'floor(Ans²·100)', 121],
        ['1.1', 'ceil(Ans·10)', 11],
        ['0.25', 'floor(1/Ans)', 4],
        ['0.7', 'round(Ans·50%·10)', 4],
        ['30', 'Ans² mod 9', 0],
    ])('gelten auch als Dezimalzahl %s genau: %s = %d', (number, source, expected) => {
        expect(calculateAll(`asinh(sinh(${number}))`, source).value?.value).toBe(expected);
    });

    it('bleiben als gerundet gekennzeichnet', () => {
        expect(toText(writeLine(calculateAll('a=asinh(sinh(3))', 'a!')))).toBe('a! ≈ 6 (a ≈ 3)');
        expect(toText(writeLine(calculateAll('sinh(asinh(3))', 'floor(Ans)')))).toBe(
            'floor(Ans) ≈ 3 (Ans ≈ 3)',
        );
    });

    it('verdecken keinen Rest, der wirklich da ist', () => {
        expect(calculateAll('asinh(sinh(3))−1E−20', 'floor(Ans)').value?.value).toBe(2);
        expect(calculateAll('asinh(sinh(3))+1E−20', 'ceil(Ans)').value?.value).toBe(4);
    });
});

describe('Zähler der Periode', () => {
    const TWO: Environment['variables'] = new Map(
        ['k', 'n', 'm', 'j', 'l'].map((name) => [name, fromTerm(fraction(2, 1))]),
    );

    it.each([
        ['sin(x) = 0.5', 'x_1 = 30, x_2 = 150, jeweils + k·360 (DEG)'],
        ['sin(k·x) = 0.5', 'x_1 = 15, x_2 = 75, jeweils + n·180 (DEG, k = 2)'],
        ['sin(k·n·x) = 0.5', 'jeweils + m·90 (DEG, k = 2, n = 2)'],
        ['sin(k·n·m·j·l·x) = 0.5', 'jeweils + N·11.25 (DEG, '],
    ])('heißt in %s nicht wie etwas anderes in der Zeile', (source, expected) => {
        expect(lineOf(source, 'DEG', TWO)).toContain(expected);
    });

    it('heißt nicht wie die Unbekannte', () => {
        expect(lineOf('sin(k) = 0.5')).toContain('k_1 = 30, k_2 = 150, jeweils + n·360');
    });
});

describe('Details im eingestellten Winkelmaß', () => {
    it.each([
        ['47°', 'GON', { 'Grad/Min./Sek.': '47° 0′ 0″' }],
        ['atan 1', 'RAD', { 'Grad/Min./Sek.': '45° 0′ 0″' }],
        ['30°15′', 'RAD', { 'Grad/Min./Sek.': '30° 15′ 0″' }],
        ['2·atan(1/2)', 'RAD', { 'Grad/Min./Sek.': '≈ 53° 7′ 48.368″' }],
        ['2.5', 'RAD', { 'Std./Min./Sek.': '2 h 30 min 0 s' }],
        ['2.5', 'DEG', { 'Grad/Min./Sek.': '2° 30′ 0″' }],
        ['cos(131)', 'DEG', { Exakt: '−sin(41) (DEG)' }],
        ['arctan(12,94)−Ci(8)', 'GON', { Exakt: 'arctan(647/50) − Ci(8) (GON)' }],
        ['arcsin(0.3)+1', 'DEG', { Exakt: 'arcsin(3/10) + 1 (DEG)' }],
        // Ohne Winkelfunktion ist das Maß gleichgültig.
        ['Ci(8)+1', 'GON', { Exakt: 'Ci(8) + 1' }],
    ] as const)('beschreiben %s in %s mit %o', (source, unit, expected) => {
        expect(factsOf(source, unit)).toMatchObject(expected);
    });

    it.each(['sin(30)÷7', 'cos(1)+2'])('nennen %s in RAD weder Winkel noch Zeit', (source) => {
        expect(Object.keys(factsOf(source, 'RAD')).join()).not.toContain('Min./Sek.');
    });

    it('nennen als „Exakt“, was eingetippt wieder denselben Wert hat', async () => {
        const amount = fc.integer({ min: 1, max: 97 });
        const name = fc.constantFrom('sin', 'cos', 'tan', 'arctan', 'arctan 1/', 'ln');
        await fc.assert(
            fc.property(
                fc.tuple(amount, name, amount, amount),
                fc.constantFrom(...ANGLE_UNITS),
                ([factor, call, argument, summand], unit) => {
                    // Einziger Pol unter allen Argumenten von 1 bis 97
                    fc.pre(call !== 'tan' || argument !== 90 || unit !== 'DEG');
                    const source = `${factor}·${call}(${argument})−${summand}`;
                    const { value } = calculate(source, unit);
                    const written = factsOf(source, unit)['Exakt'];
                    fc.pre(written !== undefined && value !== null);
                    const again = calculate(written.replace(` (${unit})`, ''), unit).value;
                    const difference = Math.abs((again?.value ?? NaN) - value.value);
                    expect(difference).toBeLessThanOrEqual(
                        1e-9 * Math.max(1, Math.abs(value.value)),
                    );
                },
            ),
        );
    });
});

/** Zahlen mit 60 Nachkommastellen als ganze Zahlen, unabhängig vom Code der App */
const SCALE = 10n ** 60n;
/** ln(x) = 2·artanh((x − 1)/(x + 1)) */
function naturalLogarithm(scaled: bigint): bigint {
    const ratio = ((scaled - SCALE) * SCALE) / (scaled + SCALE);
    let [power, sum] = [ratio, 0n];
    for (let odd = 1n; power !== 0n; odd += 2n) {
        sum += power / odd;
        power = (((power * ratio) / SCALE) * ratio) / SCALE;
    }
    return 2n * sum;
}
function squareRoot(value: bigint): bigint {
    let root = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
    for (;;) {
        const next = (root + value / root) / 2n;
        if (next >= root) return root;
        root = next;
    }
}

describe('15 Ziffern in den Details', () => {
    it.each([
        ['72+6E14+acosh(6)', '≈ 600000000000074'],
        ['18.38+asinh(77)', '≈ 23.4169947653736'],
        ['arctan(acosh(10)÷19.90×9)', '≈ 53.5465024343698'],
    ])('runden %s nur einmal', (source, expected) => {
        expect(factsOf(source)['15 Ziffern']).toBe(expected);
    });

    // Unter 10^(−308) hat eine Gleitkommazahl immer weniger Bits.
    it.each([
        ['0.99^73950', '≈ 1.6697078494·10^(−323)', '≈ 1.66970784939905·10⁻³²³'],
        ['asinh(1)×1E−320', '≈ 8.8137358702·10^(−321)', '≈ 8.81373587019543·10⁻³²¹'],
    ])('passen bei %s zum Ergebnis', (source, result, digits) => {
        expect(lineOf(source)).toContain(result);
        expect(factsOf(source)['15 Ziffern']).toBe(digits);
    });

    it('stimmen mit einer Rechnung auf 60 Stellen überein', async () => {
        const hundredths = fc.integer({ min: 1, max: 9999 });
        await fc.assert(
            fc.property(hundredths, fc.integer({ min: 2, max: 40 }), (summand, argument) => {
                const root = squareRoot(BigInt(argument * argument + 1) * SCALE * SCALE);
                const logarithm = naturalLogarithm(BigInt(argument) * SCALE + root);
                const exact = (BigInt(summand) * SCALE) / 100n + logarithm;
                const shown = factsOf(`${summand / 100}+asinh(${argument})`)['15 Ziffern'];
                const [, whole = '', digits = ''] = /^≈ (\d+)\.(\d+)$/.exec(shown ?? '') ?? [];
                const unit = SCALE / 10n ** BigInt(15 - (whole === '0' ? 0 : whole.length));
                const written = BigInt(whole + digits) * (SCALE / 10n ** BigInt(digits.length));
                const error = written > exact ? written - exact : exact - written;
                expect([shown, 2n * error <= unit]).toEqual([shown, true]);
            }),
            { numRuns: 60 },
        );
    });
});
