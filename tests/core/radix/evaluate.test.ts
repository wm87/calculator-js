import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalculatorError } from '../../../src/core/errors.ts';
import { rational, type Rational } from '../../../src/core/exact/rational.ts';
import { describeInRadix } from '../../../src/core/expression/ans.ts';
import { INPUT_BASES, type InputBase } from '../../../src/core/radix/bases.ts';
import {
    evaluateRadix,
    type RadixOptions,
    type RadixResult,
} from '../../../src/core/radix/evaluate.ts';
import { format } from '../../../src/core/radix/positional.ts';
import { WORD_WIDTHS, type WordWidth } from '../../../src/core/radix/word.ts';

const options = (
    base: InputBase = 'DEC',
    width: WordWidth | null = null,
    isSigned = true,
): RadixOptions => ({ base, format: { width, isSigned } });

const evaluate = (source: string, settings = options()): RadixResult => {
    const result = evaluateRadix(source, settings);
    if (result === null) throw new Error('leer');
    return result;
};
const run = (source: string, settings = options()): string =>
    format(evaluate(source, settings).value, 10);
const message = (source: string, settings = options()): string => {
    try {
        evaluateRadix(source, settings);
        return '';
    } catch (error) {
        return error instanceof Error ? error.message : '';
    }
};

describe('Ausdrücke ohne Wortbreite', () => {
    it.each([
        ['182', '182'],
        ['0xFF', '255'],
        ['0b1010_1010', '170'],
        ['0o17', '15'],
        ['1 000', '1000'],
        ['0.1+0.2', '0.3'],
        ['0b0.1', '0.5'],
        ['1/3', '0.(3)'],
        ['2+3*4', '14'],
        ['(2+3)×4', '20'],
        ['2**10', '1024'],
        ['2**3**2', '512'],
        ['-2**2', '-4'],
        ['2**-2', '0.25'],
        ['5²−3²', '16'],
        ['7 DIV 2', '3'],
        ['-7 DIV 2', '-3'],
        ['-7 MOD 3', '-1'],
        ['7 % 4', '3'],
        ['12 AND 10', '8'],
        ['12 | 3', '15'],
        ['12 ^ 10', '6'],
        ['NOT 0', '-1'],
        ['~5', '-6'],
        ['1 << 100', '1267650600228229401496703205376'],
        ['-16 >> 2', '-4'],
        ['1 OR 2 AND 3 XOR 1', '3'],
        ['1 + 1 << 2', '8'],
        ['gcd(12; 18)', '6'],
        ['lcm(4, 6)', '12'],
        ['lcm(0, 6)', '0'],
        ['lcm(0; 0)', '0'],
        ['1 SHL 3', '8'],
        ['8 SHR 1', '4'],
        ['max(3;5) − min(3;5)', '2'],
        ['abs(-9)', '9'],
        ['√17', '4'],
        ['sqrt(144)', '12'],
        ['popcnt(255)', '8'],
        ['gray(5)', '7'],
        ['ungray(7)', '5'],
        ['+5', '5'],
        ['2^2^2', '2'],
    ])('%s = %s', (source, expected) => {
        expect(run(source)).toBe(expected);
    });

    it('liest Ziffern in der gewählten Basis', () => {
        expect(run('FF', options('HEX'))).toBe('255');
        expect(run('ff AND 0F', options('HEX'))).toBe('15');
        expect(run('0b1', options('HEX'))).toBe('177');
        expect(run('0d10', options('HEX'))).toBe('3344');
        expect(run('101', options('BIN'))).toBe('5');
        expect(run('17', options('OCT'))).toBe('15');
        expect(run('0d19 + 1', options('BIN'))).toBe('20');
        expect(run('A.8', options('HEX'))).toBe('10.5');
    });

    it.each([
        ['2³²', '4294967296'],
        ['2²³', '8388608'],
        ['2¹⁶', '65536'],
        ['2²**3', '64'],
        ['2**3²', '512'],
        ['2⁻²', '0.25'],
        ['-2²', '-4'],
        ['(-2)²', '4'],
        ['5⁰', '1'],
        ['√3²', '3'],
    ])('liest hochgestellte Ziffern als einen Exponenten: %s = %s', (source, expected) => {
        expect(run(source)).toBe(expected);
    });

    it.each([
        ['5 – 3', '2'],
        ['5⋅3∙2·2', '60'],
        ['1\u00a0000 + 1\u202f000', '2000'],
        ['12 ∧ 10 ∨ 3 ⊕ 1', '10'],
        ['¬0', '-1'],
        ["1'0_0", '100'],
        ['1 000 000.5', '1000000.5'],
        ['1 000_000', '1000000'],
        ["1_000 000'000.5", '1000000000.5'],
        ['1_000_0', '10000'],
    ])('nimmt Schreibweisen aus Texten an: %s = %s', (source, expected) => {
        expect(run(source)).toBe(expected);
    });

    it.each(['2 1/2', '5 3', '1 2 3', '12 34 56', '1 0000', '1000 000', '1 000_0', '2³ ²'])(
        'rät bei %s nicht, sondern vermisst einen Operator',
        (source) => {
            expect(message(source)).toBe('Operator fehlt');
        },
    );

    it('trennt Bits und Bytes beliebig', () => {
        expect(run('DE AD BE EF', options('HEX'))).toBe(String(0xdeadbeef));
        expect(run('1010 10', options('BIN'))).toBe('42');
        expect(run('0b1010 1010')).toBe('170');
    });

    it.each([
        ['5 >> 30000', '0'],
        ['-5 >> 30000', '-1'],
        ['0 << 30000', '0'],
        ['1**30000', '1'],
        ['0**30000', '0'],
        ['(-1)**20001', '-1'],
        ['(-1)**-20002', '1'],
        [`5 >> ${'9'.repeat(400)}`, '0'],
    ])('nennt kleine Ergebnisse nicht zu groß: %s = %s', (source, expected) => {
        expect(run(source)).toBe(expected);
    });

    it.each([
        ['(1 << 15000) * (1 << 15000)'],
        ['1/(1 << 15000)/(1 << 15000)'],
        ['lcm(3**9000; 2**15000)'],
        ['2¹⁰⁰⁰⁰⁰'],
    ])('begrenzt auch zusammengesetzte Ergebnisse: %s', (source) => {
        expect(message(source)).toBe('Ergebnis zu groß');
    });

    it('nimmt lange Zahlen bis zur Grenze an', () => {
        expect(run('9'.repeat(6000))).toBe('9'.repeat(6000));
        expect(message('9'.repeat(7000))).toBe('Zahl zu lang');
        expect(message('F'.repeat(5002), options('HEX'))).toBe('Zahl zu lang');
        expect(message(`0.${'1'.repeat(7000)}`)).toBe('Zahl zu lang');
    });

    it('liest jedes eigene Ergebnis bis zur Grenze wieder ein', async () => {
        const digits = fc.integer({ min: 19_800, max: 20_000 });
        await fc.assert(
            fc.property(
                digits,
                fc.nat({ max: 200 }),
                fc.constantFrom<InputBase[]>('HEX', 'DEC', 'OCT', 'BIN'),
                (length, places, base) => {
                    const value = rational((1n << BigInt(length)) + 1n, 1n << BigInt(places));
                    const { radix } = INPUT_BASES[base];
                    expect(evaluate(format(value, radix), options(base)).value).toEqual(value);
                },
            ),
            { numRuns: 20 },
        );
    });

    it('bricht Ketten riesiger Brüche nach gezählten Schritten ab', () => {
        const huge = '(3**12000/7**7000)';
        expect(evaluate(`${huge} + 1 + 1`).value).toEqual(
            rational(3n ** 12_000n + 2n * 7n ** 7000n, 7n ** 7000n),
        );
        for (const link of [' + 1', ` ÷ ${huge} × ${huge}`, ' + gcd(3**12000; 7**7000)']) {
            expect(message(huge + link.repeat(100)), link).toBe('Ausdruck zu aufwendig');
        }
    });

    it('rechnet lange Ketten üblicher Zahlen zu Ende', () => {
        const terms = Array.from({ length: 200 }, (_, index) => `1/${index + 1}`);
        const common = Array.from({ length: 200 }, (_, index) => BigInt(index + 1)).reduce(
            (product, factor) => product * factor,
        );
        const sum = terms.reduce((total, _, index) => total + common / BigInt(index + 1), 0n);
        expect(evaluate(terms.join(' + ')).value).toEqual(rational(sum, common));
        expect(run(`1${' + 1'.repeat(3000)}`)).toBe('3001');
    });

    it.each([
        ['√0.25', '0.5', 'sqrt(0.25)', []],
        ['sqrt(1/4)', '0.5', 'sqrt(1 ÷ 4)', []],
        ['√17', '4', '⌊sqrt(17)⌋', ['ganzzahlige Wurzel']],
        ['3·√(2)', '3', '3 × ⌊sqrt(2)⌋', ['ganzzahlige Wurzel']],
        ['√2*√2', '1', '⌊sqrt(2)⌋ × ⌊sqrt(2)⌋', ['ganzzahlige Wurzel']],
        ['-7 MOD 3', '-1', '−7 MOD 3', [expect.stringContaining('wie in C')]],
        ['7 % -3', '1', '7 MOD −3', [expect.stringContaining('wie in C')]],
        ['7 % 3', '1', '7 MOD 3', []],
        ['-6 % 3', '0', '−6 MOD 3', []],
        ['6 % -3', '0', '6 MOD −3', []],
        ['0**0', '1', '0**0', [expect.stringContaining('0⁰')]],
        ['2**0', '1', '2**0', []],
        ['0**5', '0', '0**5', []],
        ['0⁵', '0', '0⁵', []],
    ])('kennzeichnet, wo %s anders gemeint ist als erwartet', (source, value, text, notes) => {
        expect(run(source)).toBe(value);
        expect(evaluate(source)).toMatchObject({ text, notes });
    });

    it('sagt in HEX, dass 0b und 0d Ziffern sind', () => {
        const hex = options('HEX');
        expect(evaluate('0xF0 OR 0b1010', hex)).toMatchObject({
            text: '0xF0 OR 0xB1010',
            notes: ['0b1010 gilt in HEX als 0xB1010'],
        });
        for (const [source, read] of [
            ['0b10', '0xB10'],
            ['0b1_0', '0xB10'],
            ["0b1'0", '0xB10'],
            ['0d10', '0xD10'],
            ['0d1_0', '0xD10'],
        ] as const) {
            expect(evaluate(source, hex).notes).toEqual([`${source} gilt in HEX als ${read}`]);
        }
        for (const source of ['0B 10', 'B10', '0xB1', '0x0b1', '0x0d10', '0b2', '0F']) {
            expect(evaluate(source, hex).notes, source).toEqual([]);
        }
        expect(evaluate('0b1010').notes).toEqual([]);
    });

    it('kürzt überlange Zahlen im verstandenen Ausdruck sichtbar', () => {
        const { text } = evaluate(`${'7'.repeat(1000)} + 1`);
        expect(text).toBe(`${'7'.repeat(40)}…${'7'.repeat(40)} + 1`);
        const pattern = '1'.repeat(128);
        expect(evaluate(`0b${pattern} + 1`).text).toBe(`0b${pattern} + 1`);
    });

    it('zeigt den verstandenen Ausdruck mit nötigen Klammern', () => {
        const textOf = (source: string, settings = options()): string | undefined =>
            evaluateRadix(source, settings)?.text;
        expect(textOf('((ff)) and (0f or 1)', options('HEX'))).toBe('0xFF AND (0xF OR 0x1)');
        expect(textOf('(1+2)*3')).toBe('(1 + 2) × 3');
        expect(textOf('1-(2-3)')).toBe('1 − (2 − 3)');
        expect(textOf('(1-2)-3')).toBe('1 − 2 − 3');
        expect(textOf('(-2)**2')).toBe('(−2)**2');
        expect(textOf('not(1+2)')).toBe('NOT (1 + 2)');
        expect(textOf('gcd(12;18)')).toBe('gcd(12; 18)');
        expect(textOf('2²**3')).toBe('2²**3');
        expect(textOf('(2²)³')).toBe('(2²)³');
        expect(textOf('(2**2)³')).toBe('(2**2)³');
        expect(textOf('(-2)⁻³ + 2**-3')).toBe('(−2)⁻³ + 2**(−3)');
    });

    it('bedeutet mit ausgeschriebenem ANS noch dasselbe', async () => {
        const operand = fc.constantFrom('2', '3', 'ANS', 'ANS', ' ANS ', '(1+ANS)');
        const power = fc.constantFrom('', '', '²', '⁻¹', '**2', '**-2', '²**2', '**2²', '³');
        const factor = fc
            .tuple(fc.constantFrom('', '√', '√', '√ ', '-', '√-', '√√'), operand, power)
            .map((parts) => parts.join(''));
        const sources = fc
            .array(factor, { minLength: 1, maxLength: 3 })
            .chain((factors) =>
                fc.constantFrom('+', '*', ' MOD ').map((operator) => factors.join(operator)),
            );
        const values = fc.constantFrom(
            rational(5n),
            rational(16n),
            rational(-6n),
            rational(9n, 4n),
        );
        const outcome = (source: string, ans?: Rational): string => {
            try {
                return run(source, {
                    ...options(),
                    ...(ans !== undefined && { ans: { value: ans, error: null } }),
                });
            } catch (error) {
                return error instanceof CalculatorError ? error.message : String(error);
            }
        };
        await fc.assert(
            fc.property(sources, values, (source, ans) => {
                const written = ans.d === 1n ? `${ans.n}` : `${ans.n}/${ans.d}`;
                const spelled = describeInRadix(source, written);
                expect([source, spelled, outcome(spelled)]).toEqual([
                    source,
                    spelled,
                    outcome(source, ans),
                ]);
            }),
            { numRuns: 500 },
        );
        expect(describeInRadix('√ANS²', '5')).toBe('√((5)²)');
        expect(describeInRadix('√ANS**2', '5')).toBe('√+(5)**2');
        expect(describeInRadix('√ANS', '5')).toBe('√(5)');
        expect(describeInRadix('2·ANS²', '5')).toBe('2·(5)²');
    });

    it('übernimmt ANS exakt', () => {
        const ans = { value: rational(1n, 3n), error: null };
        expect(evaluateRadix('ANS*3', { ...options(), ans })).toMatchObject({
            value: rational(1n),
            error: null,
        });
        expect(message('ANS')).toBe('ANS ist noch nicht verfügbar');
    });

    it('meldet leere Eingaben als null', () => {
        expect(evaluateRadix('  ', options())).toBeNull();
    });

    it.each([
        ['102', 'BIN', 'Ungültige Ziffern für BIN: 102. Meintest du 0x102?'],
        ['FF', 'DEC', 'Ungültige Ziffern für DEC: FF. Meintest du 0xFF?'],
        ['12G', 'HEX', 'Ungültige Ziffern für HEX: 12G.'],
        ['xyz', 'HEX', 'Unbekannter Name: xyz'],
        ['1.2.3', 'DEC', 'Ungültige Ziffern für DEC: 1.2.3.'],
        ['5 € 3', 'DEC', 'Ungültiges Zeichen: €'],
        ['1,5', 'DEC', 'Komma nur zwischen Argumenten; Dezimalstellen folgen einem Punkt'],
        ['1+', 'DEC', 'Ausdruck unvollständig'],
        ['(1', 'DEC', 'Ausdruck unvollständig'],
        ['1)', 'DEC', 'Schließende Klammer ohne Gegenstück'],
        ['(1 0x2)', 'DEC', 'Operator fehlt'],
        ['1 (2)', 'DEC', 'Operator fehlt'],
        ['* 2', 'DEC', 'Operand fehlt'],
        [')', 'DEC', 'Operand fehlt'],
        ['1/0', 'DEC', 'Division durch null'],
        ['0**-1', 'DEC', 'Division durch null'],
        ['1 MOD 0', 'DEC', 'Division durch null'],
        ['0.5 AND 1', 'DEC', 'Nur ganze Zahlen für AND erlaubt'],
        ['1 << -1', 'DEC', 'Schiebeweite darf nicht negativ sein'],
        ['1 << 999999', 'DEC', 'Ergebnis zu groß'],
        ['9**99999', 'DEC', 'Ergebnis zu groß'],
        ['1 >>> 1', 'DEC', '>>> braucht eine feste Wortbreite'],
        ['rol(1;1)', 'DEC', 'rol braucht eine feste Wortbreite'],
        ['popcnt(-1)', 'DEC', 'popcnt braucht für negative Zahlen eine Wortbreite'],
        ['sqrt(-1)', 'DEC', 'Wurzel aus einer negativen Zahl'],
        ['√0.5', 'DEC', 'Wurzel ist irrational; abgerundet wird nur bei ganzen Zahlen'],
        ['²', 'DEC', 'Operand fehlt'],
        ['0x', 'DEC', 'Ausdruck unvollständig'],
        ['1 + 0b ', 'DEC', 'Ausdruck unvollständig'],
        ['0x + 1', 'DEC', 'Ungültige Ziffern für HEX: 0x.'],
        ['0b12', 'DEC', 'Ungültige Ziffern für BIN: 0b12.'],
        ['0o9', 'HEX', 'Ungültige Ziffern für OCT: 0o9.'],
        ['0d1F', 'BIN', 'Ungültige Ziffern für DEC: 0d1F.'],
        ['0x.', 'DEC', 'Ausdruck unvollständig'],
        ['0b.', 'DEC', 'Ausdruck unvollständig'],
        ['1+0x.', 'HEX', 'Ausdruck unvollständig'],
        ['0x. + 1', 'DEC', 'Ziffern fehlen nach dem Punkt'],
        ['.', 'DEC', 'Ausdruck unvollständig'],
        ['1+.', 'DEC', 'Ausdruck unvollständig'],
        ['.+1', 'DEC', 'Ziffern fehlen nach dem Punkt'],
        ['. 5', 'DEC', 'Ziffern fehlen nach dem Punkt'],
        ['1_', 'DEC', 'Ausdruck unvollständig'],
        ['1_ 0', 'DEC', 'Ungültiges Zeichen: _'],
        ['_1', 'DEC', 'Ungültiges Zeichen: _'],
        ['5 >', 'DEC', 'Ausdruck unvollständig'],
        ['5 > 3', 'DEC', 'Ungültiges Zeichen: >'],
        ['2⁻', 'DEC', 'Ausdruck unvollständig'],
        ['5 xn', 'DEC', 'Ausdruck unvollständig'],
        ['popcnt', 'DEC', 'Ausdruck unvollständig'],
        ['popcnt 5', 'DEC', 'Klammer fehlt nach popcnt'],
        ['5 a', 'DEC', 'Ungültige Ziffern für DEC: a. Meintest du 0xa?'],
        ['gcd(1)', 'DEC', 'gcd braucht zwei Argumente'],
        ['abs(1;2)', 'DEC', 'abs braucht ein Argument'],
    ] as const)('%s (%s) → %s', (source, base, expected) => {
        expect(message(source, options(base))).toBe(expected);
    });

    it('zitiert auch endlose Eingaben kurz', () => {
        const cut = (letter: string): string => `${letter.repeat(39)}…`;
        expect(message('a'.repeat(5000))).toBe(`Ungültige Ziffern für DEC: ${cut('a')}.`);
        expect(message('x'.repeat(5000))).toBe(`Unbekannter Name: ${cut('x')}`);
        expect(message(`0b${'2'.repeat(5000)}`)).toBe(
            `Ungültige Ziffern für BIN: 0b${'2'.repeat(37)}….`,
        );
        const ones = `0b${'1'.repeat(120)}`;
        expect(message(ones, options('DEC', 8))).toBe(`0b${'1'.repeat(37)}… passt nicht in 8 Bit`);
        expect(evaluate(ones, options('HEX')).notes).toEqual([
            `0b${'1'.repeat(37)}… gilt in HEX als 0xB${'1'.repeat(36)}…`,
        ]);
    });

    it('begrenzt die Verschachtelung', () => {
        expect(message('('.repeat(200))).toBe('Ausdruck zu tief verschachtelt');
        expect(message('~'.repeat(200) + '1')).toBe('Ausdruck zu tief verschachtelt');
    });
});

describe('Ausdrücke mit fester Wortbreite', () => {
    const int8 = options('DEC', 8);
    const uint8 = options('DEC', 8, false);

    it.each([
        ['127+1', '-128', '127 + 1', 128n],
        ['100*3', '44', '100 × 3', 300n],
        ['-100-100', '56', '−100 − 100', -200n],
        ['200', '-56', '200', 200n],
        ['-(-128)', '-128', '−(−128)', 128n],
        ['64<<1', '-128', '64 << 1', 128n],
        ['-128/-1', '-128', '−128 ÷ −1', 128n],
        ['2**7', '-128', '2**7', 128n],
        ['abs(-128)', '-128', 'abs(−128)', 128n],
        ['gcd(-128; -128)', '-128', 'gcd(−128; −128)', 128n],
        ['gcd(0; -128)', '-128', 'gcd(0; −128)', 128n],
        ['-(0x80)', '-128', '−(0x80)', 128n],
    ])('int8: %s läuft auf %s über', (source, expected, operation, exact) => {
        const result = evaluateRadix(source, int8);
        expect(result?.overflow).toEqual({ operation, exact });
        expect(run(source, int8)).toBe(expected);
    });

    it('meldet von mehreren Überläufen den ersten', () => {
        expect(evaluateRadix('127+1-1', int8)).toMatchObject({
            value: rational(127n),
            overflow: { operation: '127 + 1', exact: 128n },
        });
    });

    it.each([
        ['1 << 200', true, '200', '−56', 'Schiebeweite darf nicht negativ sein'],
        ['5 >> 200', true, '200', '−56', 'Schiebeweite darf nicht negativ sein'],
        ['√200', true, '200', '−56', 'Wurzel aus einer negativen Zahl'],
        ['2**200', true, '200', '−56', 'Nur ganze Zahlen für die Breite 8 Bit erlaubt'],
        ['10/(255+1)', true, '255', '−1', 'Division durch null'],
        ['10/(255+1)', false, '255 + 1 = 256', '0', 'Division durch null'],
        ['100/(200+56)', false, '200 + 56 = 256', '0', 'Division durch null'],
        [
            '(100+100) AND 0.5',
            true,
            '100 + 100 = 200',
            '−56',
            'Nur ganze Zahlen für die Breite 8 Bit erlaubt',
        ],
    ])(
        'nennt vor dem Folgefehler von %s den Überlauf (mit Vorzeichen: %s)',
        (source, isSigned, overflow, wrapped, reason) => {
            const name = isSigned ? 'int8' : 'uint8';
            expect(message(source, isSigned ? int8 : uint8)).toBe(
                `Überlauf: ${overflow} passt nicht in ${name} und zählt als ${wrapped}. ${reason}`,
            );
        },
    );

    it('gibt einem Überlauf nur die Schuld, wo es einen gab', () => {
        // Ein Bitmuster ist kein Überlauf.
        expect(message('5 >> 0xC8', int8)).toBe('Schiebeweite darf nicht negativ sein');
        expect(message('200 +* 1', int8)).toBe('Operand fehlt');
        expect(message('200 +', int8)).toBe('Ausdruck unvollständig');
        expect(message('200 + ANS', int8)).toBe('ANS ist noch nicht verfügbar');
    });

    it('meldet ohne Überlauf nichts', () => {
        const patterns = ['0xFF', '-0xFF', '-0x81', '-0b11111111', '0b10000000'];
        for (const source of ['-128', '127', '-0x80', '100+27', 'gcd(-128; 64)', ...patterns]) {
            expect(evaluateRadix(source, int8)?.overflow).toBeNull();
        }
        expect(run('0xFF', int8)).toBe('-1');
        // Ein Muster heißt mit und ohne Klammern gleich.
        for (const source of ['-0xFF', '-(0xFF)', '0 - 0xFF']) expect(run(source, int8)).toBe('1');
        expect(run('-0x80', int8)).toBe('-128');
        expect(evaluateRadix('-0xFF', uint8)?.overflow?.exact).toBe(-255n);
        expect(evaluateRadix('-1', uint8)?.overflow).toEqual({ operation: '−1', exact: -1n });
        expect(run('-1', uint8)).toBe('255');
    });

    it('unterscheidet arithmetisches und logisches Schieben', () => {
        expect(run('-16 >> 2', int8)).toBe('-4');
        expect(run('-16 >>> 2', int8)).toBe('60');
        expect(run('0xF0 >> 2', uint8)).toBe('60');
    });

    it('kennt die Bitfunktionen', () => {
        expect(run('rol(0x81;1)', uint8)).toBe('3');
        expect(run('ror(0x81;1)', uint8)).toBe('192');
        expect(run('rev(1)', uint8)).toBe('128');
        expect(run('clz(1)', uint8)).toBe('7');
        expect(run('ctz(8)', uint8)).toBe('3');
        expect(run('popcnt(-1)', int8)).toBe('8');
        expect(run('bswap(0x1234)', options('DEC', 16, false))).toBe(String(0x3412));
        expect(run('12 NAND 10', uint8)).toBe('247');
        expect(run('12 NOR 10', uint8)).toBe('241');
        expect(run('12 XNOR 10', uint8)).toBe('249');
    });

    it('teilt ganzzahlig und lehnt Brüche und zu große Zahlen ab', () => {
        expect(run('7/2', int8)).toBe('3');
        // „7 ÷ 2 = 3“ wäre falsch.
        expect(evaluate('7/2', int8).text).toBe('7 DIV 2');
        expect(evaluate('8/2', int8).text).toBe('8 ÷ 2');
        expect(evaluate('√17', int8)).toMatchObject({ text: '⌊sqrt(17)⌋', value: rational(4n) });
        expect(message('1.5', int8)).toBe('Nur ganze Zahlen für die Breite 8 Bit erlaubt');
        expect(message('0x100', int8)).toBe('0x100 passt nicht in 8 Bit');
        expect(message('300', int8)).toBe('300 passt nicht in 8 Bit');
    });

    it('rechnet in jeder Breite wie BigInt und meldet genau die Überläufe', async () => {
        const word = fc.bigInt({ min: -(2n ** 130n), max: 2n ** 130n });
        const count = fc.bigInt({ min: 0n, max: 100n });
        const operations: readonly (readonly [string, (a: bigint, b: bigint) => bigint])[] = [
            ['+', (a, b) => a + b],
            ['-', (a, b) => a - b],
            ['*', (a, b) => a * b],
            ['DIV', (a, b) => a / b],
            ['%', (a, b) => a % b],
            ['&', (a, b) => a & b],
            ['|', (a, b) => a | b],
            ['XOR', (a, b) => a ^ b],
        ];
        const shifts: typeof operations = [
            ['<<', (a, b) => a << b],
            ['>>', (a, b) => a >> b],
        ];
        const calculation = fc.oneof(
            fc.tuple(word, fc.constantFrom(...operations), word),
            fc.tuple(word, fc.constantFrom(...shifts), count),
        );
        await fc.assert(
            fc.property(
                calculation,
                fc.constantFrom(null, ...WORD_WIDTHS),
                fc.boolean(),
                ([first, [symbol, compute], second], width, isSigned) => {
                    const fit = (value: bigint): bigint => {
                        if (width === null) return value;
                        return isSigned
                            ? BigInt.asIntN(width, value)
                            : BigInt.asUintN(width, value);
                    };
                    const [a, b] = [fit(first), fit(second)];
                    fc.pre(b !== 0n || (symbol !== 'DIV' && symbol !== '%'));
                    const exact = compute(a, b);
                    const source = `(${a}) ${symbol} (${b})`;
                    const result = evaluate(source, options('DEC', width, isSigned));
                    expect(result.value).toEqual(rational(fit(exact)));
                    expect(result.overflow?.exact ?? fit(exact)).toBe(exact);
                },
            ),
        );
    });

    it('zeigt einen Ausdruck, der dasselbe bedeutet wie die Eingabe', async () => {
        const literal = fc.oneof(
            fc.nat({ max: 127 }).map(String),
            fc.nat({ max: 255 }).map((value) => `0x${value.toString(16)}`),
            fc.nat({ max: 255 }).map((value) => `0b${value.toString(2)}`),
        );
        const { expression } = fc.letrec<{ expression: string }>((tie) => ({
            expression: fc.oneof(
                { maxDepth: 4 },
                literal,
                fc
                    .tuple(
                        tie('expression'),
                        fc.constantFrom('+', '-', '*', '/', '%', '&', '|', '^', '<<', 'NAND'),
                        tie('expression'),
                    )
                    .map((parts) => parts.join(' ')),
                tie('expression').map((inner) => `(${inner})`),
                tie('expression').map((inner) => `-${inner}`),
                tie('expression').map((inner) => `~${inner}`),
                fc.tuple(tie('expression'), fc.constantFrom('²', '³')).map(([a, b]) => a + b),
                fc.tuple(tie('expression'), tie('expression')).map(([a, b]) => `gcd(${a}; ${b})`),
            ),
        }));
        await fc.assert(
            fc.property(
                expression,
                fc.constantFrom<(WordWidth | null)[]>(null, 8, 16),
                fc.boolean(),
                (source, width, isSigned) => {
                    const settings = options('DEC', width, isSigned);
                    fc.pre(message(source, settings) === '');
                    const { value, text, overflow } = evaluate(source, settings);
                    const again = evaluate(text, settings);
                    expect(again.value, text).toEqual(value);
                    expect(again.text).toBe(text);
                    expect(again.overflow).toEqual(overflow);
                },
            ),
            { numRuns: 400 },
        );
    });

    it('rechnet in 32 Bit wie die Plattform', async () => {
        const int = fc.integer({ min: -(2 ** 31), max: 2 ** 31 - 1 });
        const operations: readonly (readonly [string, (a: number, b: number) => number])[] = [
            ['+', (a, b) => (a + b) | 0],
            ['-', (a, b) => (a - b) | 0],
            ['*', (a, b) => Math.imul(a, b)],
            ['&', (a, b) => a & b],
            ['|', (a, b) => a | b],
            ['^', (a, b) => a ^ b],
        ];
        await fc.assert(
            fc.property(int, int, fc.constantFrom(...operations), (a, b, [symbol, compute]) => {
                const expected = compute(a, b);
                const source = `(${a}) ${symbol} (${b})`;
                expect(run(source, options('DEC', 32))).toBe(String(expected));
                expect(run(source, options('DEC', 32, false))).toBe(String(expected >>> 0));
            }),
        );
    });
});
