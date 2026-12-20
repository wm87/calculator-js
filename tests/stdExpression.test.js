import { describe, expect, it } from 'vitest';
import { calculate } from '../src/core/evaluator.js';
import { prepareStdExpression, resolveAns } from '../src/core/stdExpression.js';

describe('prepareStdExpression', () => {
    it('keeps a leading minus as a negative operand when ANS exists', () => {
        const multiplication = prepareStdExpression('-3×6', '-3');
        const keypadMultiplication = prepareStdExpression('−3×6', '-3');
        const division = prepareStdExpression('-21÷7', '-21');

        expect(multiplication).toBe('-3×6');
        expect(calculate(multiplication).result).toBe(-18);
        expect(keypadMultiplication).toBe('−3×6');
        expect(calculate(keypadMultiplication).result).toBe(-18);
        expect(division).toBe('-21÷7');
        expect(calculate(division).result).toBe(-3);
    });

    it('continues leading binary operators with ANS', () => {
        const expression = prepareStdExpression('×6', '-3');

        expect(expression).toBe('(-3)×6');
        expect(calculate(expression).result).toBe(-18);
    });
});

describe('resolveAns', () => {
    it('requires an earlier result and replaces ANS case-insensitively', () => {
        expect(() => resolveAns('Ans+1', null)).toThrow('ANS ist noch nicht verfügbar');
        expect(resolveAns('ans+ANS', '2')).toBe('(2)+(2)');
        expect(resolveAns('1+2', null)).toBe('1+2');
    });
});
