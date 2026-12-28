import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseExpression } from '../../../src/core/expression/parser.ts';
import { parseStatement } from '../../../src/core/standard/solve.ts';
import { evaluateExactly } from '../../../src/core/standard/exact.ts';
import { replaceArgument, writeWholeDegrees } from '../../../src/core/trigonometry/argument.ts';
import { focusOf, isAngleUnknown } from '../../../src/core/trigonometry/focus.ts';

describe('Worum es im Ausdruck geht', () => {
    it.each([
        ['2·sin(30)+1', 'sin – number'],
        ['−cos(x)²', 'cos – variable'],
        ['asin(0.5)', '– sin –'],
        ['√(tan(45))', 'tan – number'],
        ['(30+15)', '– – –'],
    ])('findet den Winkel in %s', (source, expected) => {
        const { angle, name, inverse } = focusOf(parseExpression(source));
        expect([name, inverse, angle?.type].map((part) => part ?? '–').join(' ')).toBe(expected);
    });

    it.each([
        ['30+15', true],
        ['30°15′', true],
        ['2·acos(0.5)', true],
        ['|asin(−1)|', true],
        ['√900', true],
        ['2·sinh(1)', false],
        ['√(sinh(1))', false],
        ['90°/30°', false],
        ['atan(1)²', false],
    ])('liest %s als Winkel: %s', (source, expected) => {
        expect(focusOf(parseExpression(source)).isAngle).toBe(expected);
    });
});

describe('Bedeutung der Unbekannten', () => {
    it.each([
        // Die Unbekannte steht in einer Winkelfunktion oder neben einem Winkel.
        ['sin(x) = 1/2', true],
        ['x·cos(x) = 1', true],
        ['45 = x', true],
        ['2x + 10 = 90', true],
        ['x + 30° = 90', true],
        ['2x = sin⁻¹(1/2)', true],
        ['x/2 = 45°', true],
        ['x/30° = 2', true],
        ['|x| = 45', true],
        // Hier ist sie eine Zahl.
        ['tan⁻¹(x) = 45', false],
        ['cos⁻¹(x) = 0', false],
        ['tanh(x) = 1/2', false],
        ['sin(30) = x', false],
        ['x² = 4', false],
        ['x·x = 4', false],
        ['ln(x) = 1', false],
        ['x·sin(30) = 5', false],
        ['x·30° = 60°', false],
        ['x° = 45', false],
        ['1/x = 4', false],
        ['x/sin(30) = 10', false],
    ])('%s: Winkel %s', (source, expected) => {
        const statement = parseStatement(source, new Set());
        if (statement.type !== 'equation') throw new Error('keine Gleichung');
        expect(isAngleUnknown(statement)).toBe(expected);
    });
});

describe('Neuer Winkel in einer Funktion', () => {
    it.each([
        ['sin(30)', 'sin(31)'],
        ['2·sin((20+10))+cos(30)', '2·sin(31)+cos(30)'],
        ['sin 30', 'sin(31)'],
        ['sin30', 'sin(31)'],
        ['2 sin 30 + 1', '2 sin(31) + 1'],
        ['-sin 30', '-sin(31)'],
        ['sin 30° + 1', 'sin(31) + 1'],
        ['sin 30°15′20″·2', 'sin(31)·2'],
        ['cos|−60|', 'cos(31)'],
        ['sin√900', 'sin(31)'],
        ['sin -30', 'sin(31)'],
        // Ohne Klammern gilt die Funktion nur für den nächsten Operanden.
        ['sin 2π', 'sin(31)π'],
        ['sin(cos(60))', 'sin(31)'],
        ['SIN (30)', 'SIN(31)'],
        ['sinh30·sin30', 'sinh30·sin(31)'],
        ['3^sin 30', '3^sin(31)'],
        // Ein Exponent zwischen Name und Winkel bleibt stehen, wie er geschrieben ist.
        ['sin²(30)', 'sin²(31)'],
        ['cos^100(20)', 'cos^100(31)'],
        ['sin⁻²(30)', 'sin⁻²(31)'],
        ['sin^-2(30)', 'sin^-2(31)'],
        ['sin^−2 30', 'sin^−2(31)'],
        ['sin^(2)(30)', 'sin^(2)(31)'],
        ['sin^((1+1))(30)', 'sin^((1+1))(31)'],
        ['sin^2.5(30)', 'sin^2.5(31)'],
        ['1+cos^12(20)^2', '1+cos^12(31)^2'],
        ['sin^√2(30)', 'sin^√2(31)'],
        ['2·cos^-√(3) 20+1', '2·cos^-√(3)(31)+1'],
        ['sin^|−2|(30)', 'sin^|−2|(31)'],
        ['tan^ln 5(30)', 'tan^ln 5(31)'],
        ['sin^cos²(60)(30)', 'sin^cos²(60)(31)'],
        ['arcsin^cos(60)(0.5)', 'arcsin^cos(31)(0.5)'],
        ['sin⁻¹(0.5)·sin^-1(0.5)·sin 30', 'sin⁻¹(0.5)·sin^-1(0.5)·sin(31)'],
        ['arcsin(0.5)+sin(30)', 'arcsin(0.5)+sin(31)'],
    ])('macht aus %s mit 31 %s', (source, expected) => {
        const replaced = replaceArgument(source, '31');
        expect(replaced?.source).toBe(expected);
        expect(replaced?.source.slice(replaced.start, replaced.end)).toBe('31');
    });

    it.each<readonly [degrees: number, inDegrees: string, inRadians: string, inGon: string]>([
        [0, '0', '0', '0'],
        [30, '30', 'π/6', '100/3'],
        [45, '45', 'π/4', '50'],
        [180, '180', 'π', '200'],
        [359, '359', '359π/180', '3590/9'],
    ])('schreibt %d° in jedem Maß genau', (degrees, inDegrees, inRadians, inGon) => {
        expect(writeWholeDegrees(degrees, 'DEG')).toBe(inDegrees);
        expect(writeWholeDegrees(degrees, 'RAD')).toBe(inRadians);
        expect(writeWholeDegrees(degrees, 'GON')).toBe(inGon);
    });

    it('klammert zusammengesetzte Winkel', () => {
        expect(replaceArgument('2·sin π', '7π/12')?.source).toBe('2·sin(7π/12)');
        expect(replaceArgument('sin 30', '100/3')?.source).toBe('sin(100/3)');
    });

    it.each(['30', 'sinh(1)', 'asin(0.5)', 'sin⁻¹(0.5)', 'sin^(-1)(0.5)', 'sin(', 'sin^(2', ''])(
        'findet in %j keinen Winkel',
        (source) => {
            expect(replaceArgument(source, '31')).toBeNull();
        },
    );

    it('findet den Winkel auch hinter vielen Umkehrfunktionen ohne langes Suchen', () => {
        const inverses = 'sin⁻¹(1/9)+'.repeat(60);
        // Für jede bis ans Ende gesucht, dauerte das über zehn Sekunden.
        expect(replaceArgument(`${inverses}sin(30)`, '31')?.source).toBe(`${inverses}sin(31)`);
    });

    it('ändert nur den Winkel der ersten Funktion', async () => {
        const environment = { angleUnit: 'DEG', ans: null, variables: new Map() } as const;
        const evaluate = (source: string): number =>
            evaluateExactly(parseExpression(source), environment).value;
        const angle = fc.integer({ min: 1, max: 89 });
        const written = fc.constantFrom(
            (a: number) => `sin ${a}`,
            (a: number) => `sin(${a})`,
            (a: number) => `sin ${a}°`,
            (a: number) => `sin(${a - 1}+1)`,
        );
        await fc.assert(
            fc.property(angle, angle, angle, written, (old, next, other, write) => {
                const source = `3·${write(old)} − cos ${other}/2`;
                const replaced = replaceArgument(source, String(next))?.source ?? '';
                expect(evaluate(replaced)).toBeCloseTo(
                    evaluate(`3·sin(${next}) − cos(${other})/2`),
                    12,
                );
            }),
            { numRuns: 40 },
        );
    });
});
