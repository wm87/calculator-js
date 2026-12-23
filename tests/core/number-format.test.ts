import { describe, expect, it } from 'vitest';
import { toCsv } from '../../src/core/csv.ts';
import { toUserMessage } from '../../src/core/errors.ts';
import { formatNumber, parseDecimal } from '../../src/core/number-format.ts';

describe('formatNumber', () => {
    it('rundet, vermeidet −0 und schreibt den Exponenten groß', () => {
        expect(formatNumber(0.1 + 0.2)).toBe('0.3');
        expect(formatNumber(-0)).toBe('0');
        expect(formatNumber(1e21)).toBe('1E+21');
        expect(formatNumber(1 / 3, 4)).toBe('0.3333');
    });
});

describe('parseDecimal', () => {
    it('akzeptiert Komma, typografisches Minus und Exponenten', () => {
        expect(parseDecimal(' −1,5 ')).toBe(-1.5);
        expect(parseDecimal('1E+21')).toBe(1e21);
        expect(parseDecimal('.5')).toBe(0.5);
    });

    it.each(['', 'abc', '1,2,3', '0x10', 'Infinity', '1e999'])('lehnt „%s“ ab', (source) => {
        expect(parseDecimal(source)).toBeNull();
    });
});

describe('toCsv', () => {
    it('maskiert Sonderzeichen', () => {
        expect(
            toCsv([
                ['x', 'a"b'],
                ['1,5', '2'],
            ]),
        ).toBe('x,"a""b"\r\n"1,5",2');
    });
});

describe('toUserMessage', () => {
    it('verschluckt keine Programmfehler', () => {
        const bug = new TypeError('Programmfehler');
        expect(() => toUserMessage(bug)).toThrow(bug);
    });
});
