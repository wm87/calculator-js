import { describe, expect, it } from 'vitest';
import { exp, integer } from '../../src/core/calculus/term.ts';
import { fromTerm, type Value } from '../../src/core/calculus/value.ts';
import { CalculatorError } from '../../src/core/errors.ts';
import { Session } from '../../src/views/session.ts';

const MISSING = new CalculatorError('ans-unavailable', 'Noch kein ANS.');
const NOT_A_NUMBER = 'Das letzte Ergebnis ist keine einzelne Zahl.';
const OUT_OF_RANGE = 'Das letzte Ergebnis ist für ANS zu groß oder zu klein.';

describe('Warum ANS fehlt', () => {
    it.each<readonly [name: string, ans: Value | null, expected: string]>([
        ['ohne Zahl', null, NOT_A_NUMBER],
        ['mit Überlauf', fromTerm(exp(integer(1000))), 'ANS ist hier zu groß.'],
        [
            'ohne feststehende Ziffern',
            { value: NaN, exact: integer(1) },
            'ANS lässt sich hier nicht genau genug bestimmen.',
        ],
        ['ohne Zahl und Term', { value: NaN, exact: null }, NOT_A_NUMBER],
    ])('sagt es nach einem Ergebnis %s', (_, ans, expected) => {
        const session = new Session();
        expect(session.explain(MISSING)).toBe('Noch kein ANS.');
        session.ans = ans;
        expect(session.explain(MISSING)).toBe(expected);
        expect(session.explain(new CalculatorError('syntax', 'Klammer fehlt'))).toBe(
            'Klammer fehlt',
        );
    });

    it('nennt einen eigenen Grund nur für dieses eine Ergebnis', () => {
        const session = new Session();
        session.storeNumber(null);
        expect(session.ans).toBeNull();
        expect(session.explain(MISSING)).toBe(OUT_OF_RANGE);
        session.ans = null;
        expect(session.explain(MISSING)).toBe(NOT_A_NUMBER);
        const value = { value: 1.5, exact: null };
        session.storeNumber(value);
        expect(session.ans).toBe(value);
        session.storeNumber(null);
        session.reset();
        expect(session.explain(MISSING)).toBe('Noch kein ANS.');
    });
});
