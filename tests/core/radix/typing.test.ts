import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalculatorError } from '../../../src/core/errors.ts';
import { rational } from '../../../src/core/exact/rational.ts';
import type { InputBase } from '../../../src/core/radix/bases.ts';
import { evaluateRadix } from '../../../src/core/radix/evaluate.ts';

const failureOf = (source: string, base: InputBase = 'DEC'): CalculatorError | null => {
    try {
        const ans = { value: rational(7n), error: null };
        evaluateRadix(source, { base, format: { width: null, isSigned: true }, ans });
        return null;
    } catch (error) {
        if (error instanceof CalculatorError) return error;
        throw error;
    }
};

const LITERALS: Readonly<Record<InputBase, readonly string[]>> = {
    DEC: [
        '7',
        '.5',
        '12.25',
        '1 000',
        '12 345 678',
        '1_000',
        "1'0",
        '0x1F',
        '0x.8',
        '0b1_01',
        '0o17',
    ],
    HEX: ['A', 'DE AD', '0.8', '.F', '0x1F', '0o17', 'BE_EF', '0b1'],
    OCT: ['17', '7 7', '.4', '0x.8', '0b.1', '0d1_9', '0d1 000', '0d12 345 678'],
    BIN: ['1010', '10 10', '1.1', '0xFF', '0d19', '0d1 000', '0d98 765'],
};
const OPERATORS = [
    ...['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '**', '×', '÷', '−'],
    ...[' AND ', ' or ', ' XOR ', ' nand ', ' NOR ', ' XNOR ', ' DIV ', ' mod ', ' SHL ', ' SHR '],
];
const expressionIn = (base: InputBase): fc.Arbitrary<string> =>
    fc.letrec<{ expression: string }>((tie) => ({
        expression: fc.oneof(
            { maxDepth: 3 },
            fc.constantFrom(...LITERALS[base], 'ANS'),
            fc
                .tuple(tie('expression'), fc.constantFrom(...OPERATORS), tie('expression'))
                .map((parts) => parts.join('')),
            tie('expression').map((inner) => `(${inner})`),
            tie('expression').map((inner) => `-${inner}`),
            tie('expression').map((inner) => `NOT ${inner}`),
            tie('expression').map((inner) => `√(${inner})`),
            tie('expression').map((inner) => `(${inner})⁻²`),
            fc
                .tuple(
                    fc.constantFrom('gcd', 'LCM', 'max', 'min', 'rol'),
                    tie('expression'),
                    tie('expression'),
                )
                .map(([name, a, b]) => `${name}(${a}; ${b})`),
            fc
                .tuple(fc.constantFrom('abs', 'popcnt', 'gray', 'bswap'), tie('expression'))
                .map(([name, inner]) => `${name}(${inner})`),
        ),
    })).expression;

/** Fehler, die nur die Schreibweise betreffen; gerechnet ist dann noch nichts. */
const isUnreadable = (error: CalculatorError | null): boolean =>
    error !== null && ['input', 'syntax'].includes(error.code);

describe('Eingabe Zeichen für Zeichen', () => {
    it('nennt keinen Anfang einer lesbaren Eingabe falsch', async () => {
        const inputs = fc
            .constantFrom<InputBase[]>('DEC', 'HEX', 'OCT', 'BIN')
            .chain((base) => expressionIn(base).map((source) => ({ base, source })));
        await fc.assert(
            fc.property(inputs, ({ base, source }) => {
                fc.pre(!isUnreadable(failureOf(source, base)));
                for (let end = 1; end < source.length; end += 1) {
                    const start = source.slice(0, end);
                    const failure = failureOf(start, base);
                    expect([start, isUnreadable(failure), failure?.message]).toEqual([
                        start,
                        false,
                        failure?.message,
                    ]);
                }
            }),
            { numRuns: 1000 },
        );
    });

    it.each([
        ['HEX', '*A', 'Operand fehlt'],
        ['HEX', '*AN', 'Operand fehlt'],
        ['HEX', '5)+A', 'Schließende Klammer ohne Gegenstück'],
        ['HEX', '5)+AN', 'Schließende Klammer ohne Gegenstück'],
        ['HEX', '(5)B', 'Operator fehlt'],
        ['HEX', '(5)A(', 'Operator fehlt'],
        ['DEC', '*0x', 'Operand fehlt'],
        ['DEC', '5 <<<', 'Operand fehlt'],
        ['DEC', '5+⁻', 'Operand fehlt'],
        ['DEC', '(1) 0x', 'Operator fehlt'],
        ['DEC', '5 .', 'Operator fehlt'],
        ['DEC', 'ANS PO', 'Operator fehlt'],
        ['DEC', '1 0*1 00 1', 'Operator fehlt'],
        ['BIN', '1010 (1) 0d1 00', 'Operator fehlt'],
        ['BIN', '0d1 0000', 'Operator fehlt'],
    ] as const)(
        'nennt in %s einen Fehler, den nichts mehr behebt, sofort: %s',
        (base, source, message) => {
            expect(failureOf(source, base)).toMatchObject({ code: 'syntax', message });
        },
    );

    it.each([
        ['HEX', '(5)A'],
        ['HEX', 'ANS D'],
        ['HEX', '(5) AN'],
        ['DEC', '1 0'],
        ['DEC', '1+0x'],
        ['DEC', '5 M'],
        ['DEC', '5+M'],
        ['DEC', '2⁻'],
        ['DEC', '5 >>'],
        ['OCT', '0d1 9'],
        ['BIN', '1+0d1 0'],
        ['BIN', '0d1 00'],
        ['BIN', '0d1 234 56'],
    ] as const)('wartet in %s bei %s auf den Rest', (base, source) => {
        expect(failureOf(source, base)?.code).toBe('incomplete');
    });
});
