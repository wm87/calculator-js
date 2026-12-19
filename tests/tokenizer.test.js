import { describe, expect, it } from 'vitest';
import { tokenize } from '../src/core/tokenizer.js';

describe('tokenizer', () => {
    it('normalizes locale decimals and inserts implicit multiplication', () => {
        expect(tokenize('2(3+4)')).toEqual(['2', '×', '(', '3', '+', '4', ')']);
        expect(tokenize('2sin(30)')).toEqual(['2', '×', 'sin', '(', '30', ')']);
        expect(tokenize('1,25+0.5')).toEqual(['1.25', '+', '0.5']);
        expect(tokenize('55−6')).toEqual(['55', '-', '6']);
    });

    it('recognizes inverse and hyperbolic trigonometric functions', () => {
        expect(tokenize('asin(1)+cosh(0)+tan⁻¹(1)')).toEqual([
            'asin',
            '(',
            '1',
            ')',
            '+',
            'cosh',
            '(',
            '0',
            ')',
            '+',
            'tan⁻¹',
            '(',
            '1',
            ')',
        ]);
    });

    it('rejects unrecognized characters rather than silently dropping them', () => {
        expect(() => tokenize('1+@2')).toThrow('Ungültiges Zeichen');
        expect(() => tokenize('2abc')).toThrow('Ungültiges Zeichen');
    });
});
