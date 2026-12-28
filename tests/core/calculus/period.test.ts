import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import type { Condition } from '../../../src/core/calculus/parse.ts';
import { commonPeriod, conditionsBeyond, periodOf } from '../../../src/core/calculus/period.ts';
import { constant, term } from './arbitrary.ts';

describe('periodOf', () => {
    // Ein Budget kann nur anhalten, was mitzählt; hier multipliziert die Suche lange Polynome.
    it('zählt den Aufwand für hohe Potenzen', () => {
        const before = spentSteps();
        expect(periodOf(term('1-2cos(x-1)^120'))?.key).toBe(constant('π').key);
        expect(spentSteps() - before).toBeGreaterThan(10_000);
    });

    it.each<[string, string | null]>([
        ['sin(x)²', 'π'],
        ['sin(2x)+cos(3x)', '2·π'],
        ['sin(x)·cos(x)·cos(2x)·cos(4x)', 'π/4'],
        ['sin(2x)·cos(2x)·cos(4x)·cos(8x)', 'π/8'],
        ['16sin(x)^5-20sin(x)³+5sin(x)', '(2·π)/5'],
        ['32cos(x)^6-48cos(x)^4+18cos(x)²-1', 'π/3'],
        ['tan(x)+tan(x+π/3)+tan(x+2π/3)', 'π/3'],
        ['tan(x)·tan(x+π/3)·tan(x-π/3)', 'π/3'],
        ['|sin(x)·cos(x)·cos(2x)|', 'π/4'],
        ['|sin(x)|+|cos(x)|', 'π/2'],
        ['√(sin(x)²)', 'π'],
        ['e^(sin(2x))+cos(4x)', 'π'],
        ['sin(cos(x))', '2·π'],
        ['sin(x)+sin(100x)', '2·π'],
        ['sin(3x/2+1)', '(4·π)/3'],
        ['sin(x+π/18)', '2·π'],
        ['cos(-π·x)', '2'],
        ['ln(tan(x))', 'π'],
        // Das Ausmultiplizieren ist hier zu aufwendig; geteilt wird trotzdem.
        ['((cos(2x)-7/3)·sin(x+1)·cos(x))^4', 'π'],
        ['|ln|tan(x)||', 'π/2'],
        ['sin(erf(-1)·x)', '(2·π)/erf(1)'],
        ['sin(10^17·x)+sin(x)', '2·π'],
        // Als Gleitkommazahlen sind beide Vielfachen gleich; die Periode ist aber 2π, nicht 2π/10¹⁷.
        ['sin((10^17+1)·x)+sin(10^17·x)', null],
        ['sin(10^310·x)+sin(x)', null],
        ['x·sin(x)', null],
        ['sin(x)+sin(√2·x)', null],
        ['sin(x²)', null],
        ['x²', null],
    ])('%s: %s', (source, expected) => {
        const period = periodOf(term(source));
        expect(period === null ? null : formatTerm(period)).toBe(expected);
    });

    it('nennt für Konstanten keine Periode', () => {
        expect(periodOf(term('sin(x)²+cos(x)²'))).toBeNull();
        expect(periodOf(term('(sin(x)+cos(x))²-2sin(x)·cos(x)'))).toBeNull();
    });
});

describe('conditionsBeyond', () => {
    const beyond = (kind: Condition['kind'], sources: readonly string[], period: string) => {
        const conditions = sources.map((source): Condition => ({ kind, term: term(source) }));
        return conditionsBeyond(conditions, constant(period)).map((condition) =>
            sources.at(conditions.indexOf(condition)),
        );
    };

    it.each<[Condition['kind'], string, readonly string[], readonly string[]]>([
        // Um π/2 verschoben tauschen Sinus und Kosinus die Rollen.
        ['nonzero', 'π/2', ['sin(x)', 'cos(x)'], []],
        ['nonzero', 'π/2', ['sin(x)'], ['sin(x)']],
        ['nonzero', 'π/2', ['sin(x)', 'cos(x)', 'x'], ['x']],
        ['nonzero', 'π/6', ['sin(3x)', 'cos(3x)'], []],
        ['nonzero', 'π/3', ['sin(x)', 'sin(x+π/3)', 'sin(x+2π/3)'], []],
        ['nonzero', 'π/3', ['sin(x)', 'sin(x+π/3)'], ['sin(x)', 'sin(x+π/3)']],
        ['nonzero', 'π', ['cos(x)', 'sin(x)-√(1-cos(x)²)'], ['sin(x)-√(1-cos(x)²)']],
        ['nonzero', '2π', ['sin(x)-√(1-cos(x)²)'], []],
        ['nonzero', 'π', ['cos(x-π/18)'], []],
        ['unit', 'π', ['2sin(x)'], []],
        // Bei u > 0 kommt es auf das Vorzeichen an.
        ['positive', 'π', ['sin(x)'], ['sin(x)']],
        ['positive', 'π', ['sin(x)', '-sin(x)'], []],
        ['positive', 'π/2', ['sin(x)', 'cos(x)'], ['sin(x)', 'cos(x)']],
        ['nonnegative', '2π', ['sin(x)', 'cos(x)', 'x-1'], ['x-1']],
    ])('u %s wiederholt sich nach %s für %j bis auf %j', (kind, period, sources, expected) => {
        expect(beyond(kind, sources, period)).toEqual(expected);
    });

    it.each([
        ['π/2', 'tan(x)-1', 'π'],
        ['2π', 'sin(x)', '2·π'],
        ['π/2', '|tan(x)|-1', 'π'],
        ['π', 'x', null],
    ])('verlängert die Periode %s wegen %s ≠ 0 auf %s', (period, source, expected) => {
        const found = commonPeriod(constant(period), [{ kind: 'nonzero', term: term(source) }]);
        expect(found === null ? null : formatTerm(found)).toBe(expected);
    });
});
