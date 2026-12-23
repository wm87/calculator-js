import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rational } from '../../../src/core/exact/rational.ts';
import {
    evaluateRadix,
    type InputBase,
    type RadixOptions,
} from '../../../src/core/radix/evaluate.ts';
import { format } from '../../../src/core/radix/positional.ts';
import type { WordWidth } from '../../../src/core/radix/word.ts';

const options = (
    base: InputBase = 'DEC',
    width: WordWidth | null = null,
    isSigned = true,
): RadixOptions => ({ base, format: { width, isSigned } });

const run = (source: string, settings = options()): string => {
    const result = evaluateRadix(source, settings);
    if (result === null) throw new Error('leer');
    return format(result.value, 10);
};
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
    });

    it('übernimmt ANS exakt', () => {
        const third = rational(1n, 3n);
        expect(evaluateRadix('ANS*3', { ...options(), ans: third })?.value).toEqual(rational(1n));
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
        ['gcd(1)', 'DEC', 'gcd braucht zwei Argumente'],
        ['abs(1;2)', 'DEC', 'abs braucht ein Argument'],
    ] as const)('%s (%s) → %s', (source, base, expected) => {
        expect(message(source, options(base))).toBe(expected);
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
    ])('int8: %s läuft auf %s über', (source, expected, operation, exact) => {
        const result = evaluateRadix(source, int8);
        expect(result?.overflow).toEqual({ operation, exact });
        expect(run(source, int8)).toBe(expected);
    });

    it('meldet ohne Überlauf nichts', () => {
        for (const source of ['-128', '127', '0xFF', '-0x80', '100+27', '0b10000000']) {
            expect(evaluateRadix(source, int8)?.overflow).toBeNull();
        }
        expect(run('0xFF', int8)).toBe('-1');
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
        expect(message('1.5', int8)).toBe('Nur ganze Zahlen für die Breite 8 Bit erlaubt');
        expect(message('0x100', int8)).toBe('0x100 passt nicht in 8 Bit');
        expect(message('300', int8)).toBe('300 passt nicht in 8 Bit');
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
