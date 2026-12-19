import { describe, expect, it } from 'vitest';
import { calculate } from '../src/core/evaluator.js';

describe('evaluator.calculate', () => {
    it('respects operator precedence and implicit multiplication', () => {
        expect(calculate('2+3×4').result).toBe(14);
        expect(calculate('2(3+4)').result).toBe(14);
    });

    it('evaluates the Unicode minus used by the keypad', () => {
        expect(calculate('55−6').result).toBe(49);
    });

    it('evaluates right-associative exponents', () => {
        expect(calculate('2^3^2').result).toBe(512);
    });

    it('handles signed exponents and unary minus with conventional precedence', () => {
        expect(calculate('2^-2').result).toBe(0.25);
        expect(calculate('-2^2').result).toBe(-4);
        expect(calculate('(-2)^2').result).toBe(4);
    });

    it('evaluates trigonometric functions in degree and radian modes', () => {
        expect(calculate('sin(30)', { angleUnit: 'DEG' }).result).toBe(0.5);
        expect(calculate('sin(π/2)', { angleUnit: 'RAD' }).result).toBe(1);
        expect(calculate('asin(0.5)', { angleUnit: 'DEG' }).result).toBe(30);
        expect(calculate('sin⁻¹(0.5)', { angleUnit: 'RAD' }).result).toBeCloseTo(Math.PI / 6, 12);
    });

    it('supports hyperbolic functions and rejects undefined tangent values', () => {
        expect(calculate('sinh(1)').result).toBeCloseTo(Math.sinh(1), 11);
        expect(calculate('tanh(0)').result).toBe(0);
        expect(calculate('tan(90)').error).toBe('Tangens nicht definiert');
    });

    it('handles division by zero safely', () => {
        expect(calculate('5÷0').result).toBe('Error');
    });

    it('rejects invalid characters, incomplete expressions, and empty groups', () => {
        expect(calculate('1+@2').result).toBe('Error');
        expect(calculate('1+').result).toBe('Error');
        expect(calculate('()').result).toBe('Error');
    });
});
