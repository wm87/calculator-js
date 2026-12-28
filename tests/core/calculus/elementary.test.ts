import { describe, expect, it } from 'vitest';
import { isProvablyNonElementary } from '../../../src/core/calculus/integration/elementary.ts';
import { call, product, subtract, sum, X, type Term } from '../../../src/core/calculus/term.ts';
import { constant, term } from './arbitrary.ts';

describe('Beweis, dass eine Funktion nicht elementar ist', () => {
    it.each(['erf(x)', 'x·Si(x)+cos(x)', 'erf(x)²', 'Ei(ln(x))', 'Ei(x)-Ei(-x)', 'Ci(x)-Ci(x+1)'])(
        '%s',
        (source) => {
            expect(isProvablyNonElementary(term(source))).toBe(true);
        },
    );

    it.each([
        'x²',
        'erf(1)·x',
        // Hierzu sagt der Satz über Integralfunktionen nichts.
        'ln(erf(x))',
        'e^(erf(x))',
    ])('nicht für %s', (source) => {
        expect(isProvablyNonElementary(term(source))).toBe(false);
    });

    it('lässt sich von versteckten Nullen nicht täuschen', () => {
        const hidden = subtract(constant('√(5+2√6)'), constant('√2+√3'));
        const special = call('erf', X);
        expect(isProvablyNonElementary(sum(X, product(hidden, special)))).toBe(false);
        // Beide Summanden sind gleich, nur verschieden geschrieben.
        const scaled = (factor: Term): Term => call('erf', product(factor, X));
        const difference = subtract(scaled(constant('√(5+2√6)')), scaled(constant('√2+√3')));
        expect(isProvablyNonElementary(difference)).toBe(false);
    });
});
