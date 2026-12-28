import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalculatorError } from '../../src/core/errors.ts';
import { continueFromAns, describeWithAns, mentionsAns } from '../../src/core/expression/ans.ts';
import { formatNumber } from '../../src/core/number-format.ts';
import { evaluate } from './float.ts';

const RAD = { angleUnit: 'RAD' } as const;

describe('evaluate', () => {
    it.each([
        ['2+3×4', 14],
        ['10-3-2', 5],
        ['55−6', 49],
        ['8÷4÷2', 1],
        ['17 mod 5', 2],
        ['2*3/4', 1.5],
        ['1,25+0.5', 1.75],
        ['.5+1', 1.5],
        ['5.', 5],
        ['50%', 0.5],
        ['5!', 120],
        ['0!', 1],
        ['3²+2³', 17],
        ['√16', 4],
        ['√(9)+1', 4],
        ['log(1000)', 3],
        ['ln(e)', 1],
    ])('%s = %d', (source, expected) => {
        expect(evaluate(source)).toBeCloseTo(expected, 12);
    });

    it.each([
        ['2(3+4)', 14],
        ['(1+1)(2+2)', 8],
        ['2π', 2 * Math.PI],
        ['2sin(30)', 1],
        ['1÷2(4)', 2],
        ['2e+3', 2 * Math.E + 3],
    ])('multipliziert implizit: %s', (source, expected) => {
        expect(evaluate(source)).toBeCloseTo(expected, 12);
    });

    it.each([
        ['2^3^2', 512],
        ['2^-2', 0.25],
        ['-2^2', -4],
        ['(-2)^2', 4],
        ['--5', 5],
        ['3×--2', 6],
        ['5---2', 3],
        ['4×-2', -8],
        ['√-(-9)', 3],
        ['0×-1', 0],
    ])('behandelt Potenzen und Vorzeichen: %s', (source, expected) => {
        expect(evaluate(source)).toBe(expected);
    });

    it('unterscheidet den Exponenten E von der Eulerschen Zahl e', () => {
        expect(evaluate('2E+3')).toBe(2000);
        expect(evaluate('1E-7×2')).toBe(2e-7);
    });

    it.each([
        ['sin(30)', 0.5],
        ['sin(210)', -0.5],
        ['sin(-90)', -1],
        ['sin(1800)', 0],
        ['cos(60)', 0.5],
        ['cos(120)', -0.5],
        ['cos(3690)', 0],
        ['tan(45)', 1],
        ['tan(135)', -1],
        ['tan(180)', 0],
        ['cos(0)', 1],
    ])('ist in DEG exakt: %s', (source, expected) => {
        expect(evaluate(source)).toBe(expected);
    });

    it('rechnet in RAD und mit Umkehr- und Hyperbelfunktionen', () => {
        expect(evaluate('sin(π÷2)', RAD)).toBe(1);
        expect(evaluate('sin(10π)', RAD)).toBe(0);
        expect(evaluate('cos(π÷2)', RAD)).toBe(0);
        expect(evaluate('sin(1E-16)', RAD)).toBe(1e-16);
        expect(evaluate('tan(1)', RAD)).toBeCloseTo(Math.tan(1), 14);
        expect(evaluate('sin⁻¹(0.5)', RAD)).toBeCloseTo(Math.PI / 6, 14);
        expect(evaluate('asin(0.5)')).toBeCloseTo(30, 12);
        expect(evaluate('acos(0)+atan(1)')).toBeCloseTo(135, 12);
        expect(evaluate('sinh(1)')).toBeCloseTo(Math.sinh(1), 14);
        expect(evaluate('cosh(1)-tanh(1)')).toBeCloseTo(Math.cosh(1) - Math.tanh(1), 14);
    });

    it.each([
        ['tan(90)', 'domain'],
        ['tan(36090)', 'domain'],
        ['asin(2)', 'domain'],
        ['√-1', 'domain'],
        ['log(0)', 'domain'],
        ['ln(-1)', 'domain'],
        ['5÷0', 'domain'],
        ['5 mod 0', 'domain'],
        ['0^-1', 'domain'],
        ['2.5!', 'domain'],
        ['171!', 'overflow'],
        ['10^400', 'overflow'],
        ['1E999', 'overflow'],
        ['', 'incomplete'],
        ['1+', 'incomplete'],
        ['(1+2', 'incomplete'],
        ['sin(', 'incomplete'],
        ['()', 'syntax'],
        ['1)', 'syntax'],
        ['×2', 'syntax'],
        ['2+!', 'syntax'],
        ['1 000', 'syntax'],
        ['(1 000)', 'syntax'],
        ['1.2.3', 'syntax'],
        ['1+@2', 'syntax'],
        ['2abc', 'syntax'],
        ['Ans+1', 'ans-unavailable'],
        ['('.repeat(10_000), 'syntax'],
        ['-'.repeat(10_000), 'syntax'],
    ])('meldet %s als %s', (source, code) => {
        expect(() => evaluate(source)).toThrow(expect.objectContaining({ code }) as Error);
    });

    it('stimmt für zufällige Rechnungen mit JavaScript überein', async () => {
        const operand = fc.integer({ min: -999, max: 999 });
        await fc.assert(
            fc.property(operand, operand, operand, (a, b, c) => {
                expect(evaluate(`${a}+${b}×${c}`)).toBe(a + b * c || 0);
                expect(evaluate(`(${a}-${b})×${c}`)).toBe((a - b) * c || 0);
            }),
        );
    });

    it('wirft für beliebige Eingaben höchstens erwartete Fehler', async () => {
        const fragment = fc.constantFrom(
            ...'0123456789.,+-−×÷^%!²³()√πeEx '.split(''),
            'sin',
            'Ans',
        );
        await fc.assert(
            fc.property(fc.array(fragment, { maxLength: 30 }), (fragments) => {
                try {
                    expect(evaluate(fragments.join(''), { ans: 2 })).not.toBeNaN();
                } catch (error) {
                    expect(error).toBeInstanceOf(CalculatorError);
                }
            }),
            { numRuns: 1000 },
        );
    });
});

describe('ANS', () => {
    it('rechnet mit sehr großen und sehr kleinen Ergebnissen weiter', () => {
        expect(evaluate('Ans+1', { ans: 1e21 })).toBe(1e21);
        expect(evaluate('ans×2', { ans: 1e-7 })).toBe(2e-7);
    });

    it('knüpft nur bei führendem Operator an das letzte Ergebnis an', () => {
        expect(continueFromAns('×6', true)).toBe('Ans×6');
        expect(continueFromAns('·6', true)).toBe('Ans·6');
        expect(continueFromAns('∙6', true)).toBe('Ans∙6');
        expect(continueFromAns('⁻¹', true)).toBe('Ans⁻¹');
        expect(continueFromAns('²³', true)).toBe('Ans²³');
        expect(continueFromAns(' mod 4', true)).toBe('Ansmod 4');
        expect(continueFromAns(' nCr 6', true)).toBe('AnsnCr 6');
        expect(continueFromAns('nPr6', true)).toBe('AnsnPr6');
        expect(continueFromAns('modul', true)).toBe('modul');
        expect(continueFromAns('×6', false)).toBe('×6');
        expect(continueFromAns('−3×6', true)).toBe('−3×6');
        expect(continueFromAns('5 mod 3', true)).toBe('5 mod 3');
        // Vor einer Wurzel ist die Hochzahl deren Exponent; hinter einem Rechenzeichen nicht.
        for (const root of ['³√8', '²√9', '⁴ √(16)'])
            expect(continueFromAns(root, true)).toBe(root);
        expect(continueFromAns('²·√9', true)).toBe('Ans²·√9');
    });

    it('macht Verlaufseinträge selbsterklärend und erneut berechenbar', () => {
        expect(describeWithAns('Ans+ANS', '2')).toBe('(2)+(2)');
        expect(evaluate(describeWithAns('Ans×2', '1E+21'))).toBe(2e21);
        expect(describeWithAns('1+2', null)).toBe('1+2');
    });

    it.each([
        ['2ans', '2(5)'],
        ['xans', 'x(5)'],
        ['AnsAns', '(5)(5)'],
        ['sinAns', 'sin(5)'],
        // Hier steht tan(s) und nicht t·Ans.
        ['tans', 'tans'],
        ['tansin(90)', 'tansin(90)'],
        // Auch andere Sprachen und Unlesbares bleiben unberührt.
        ['0xFF & Ans', '0xFF & (5)'],
        ['# ans @ log3ans', '# (5) @ log3(5)'],
    ])('erkennt ANS als eigenes Zeichen: %s wird zu %s', (source, expected) => {
        expect(describeWithAns(source, '5')).toBe(expected);
        expect(mentionsAns(source)).toBe(source !== expected);
    });

    it('liest jedes formatierte Ergebnis unverändert wieder ein', async () => {
        await fc.assert(
            fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (value) => {
                const text = formatNumber(value);
                fc.pre(Number.isFinite(Number(text)));
                expect(evaluate(text)).toBe(Number(text));
            }),
        );
    });
});

describe('Logarithmus mit Basis im Namen', () => {
    it.each([
        ['log10(1000)', 3],
        ['LOG10 (100)', 2],
        ['log2(8)', 3],
        ['2log2(4)', 4],
        ['log 10', 1],
        ['log 10(3)', 3],
    ])('%s = %d', (source, expected) => {
        expect(evaluate(source)).toBeCloseTo(expected, 12);
    });

    it('verlangt positive Werte', () => {
        expect(() => evaluate('log2(0)')).toThrow('Logarithmus nur für Werte > 0');
    });
});
