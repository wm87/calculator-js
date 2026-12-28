import { describe, expect, it } from 'vitest';
import { toCsv } from '../../src/core/csv.ts';
import { toUserMessage } from '../../src/core/errors.ts';
import { formatNumber, placeOf, powerOfTen } from '../../src/core/number-format.ts';

describe('formatNumber', () => {
    it('rundet, vermeidet −0 und schreibt den Exponenten groß', () => {
        expect(formatNumber(0.1 + 0.2)).toBe('0.3');
        expect(formatNumber(-0)).toBe('0');
        expect(formatNumber(1e21)).toBe('1E+21');
        expect(formatNumber(1 / 3, 4)).toBe('0.3333');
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

    it('schreibt Zahlen mit Dezimalkomma und trennt dann mit Semikolon', () => {
        const rows = [
            ['x', 'f(x)', 'Name'],
            ['0.5', '−1.5E+21', 'm²; auch qm'],
            ['3/2', '-7', '1.5 m, 2.5 m'],
        ];
        expect(toCsv(rows, ',').split('\r\n')).toEqual([
            'x;f(x);Name',
            '0,5;-1,5E+21;"m²; auch qm"',
            '3/2;-7;1.5 m, 2.5 m',
        ]);
        expect(toCsv(rows).split('\r\n')).toEqual([
            'x,f(x),Name',
            '0.5,-1.5E+21,m²; auch qm',
            '3/2,-7,"1.5 m, 2.5 m"',
        ]);
    });
});

describe('toUserMessage', () => {
    it('verschluckt keine Programmfehler', () => {
        const bug = new TypeError('Programmfehler');
        expect(() => toUserMessage(bug)).toThrow(bug);
    });
});

describe('powerOfTen', () => {
    it('gibt jede Zehnerpotenz so, wie man sie schreibt', () => {
        expect(powerOfTen(-5)).toBe(0.00001);
        expect(powerOfTen(23)).toBe(1e23);
        expect(powerOfTen(-0)).toBe(1);
        for (let exponent = -323; exponent <= 308; exponent += 1) {
            expect(placeOf(powerOfTen(exponent))).toBe(exponent);
        }
    });

    it('läuft über, statt keine Zahl zu ergeben', () => {
        expect(powerOfTen(309)).toBe(Infinity);
        expect(powerOfTen(Infinity)).toBe(Infinity);
        expect(powerOfTen(-Infinity)).toBe(0);
    });
});
