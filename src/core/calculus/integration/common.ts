import { spend } from '../../budget.ts';
import { costOf } from '../../matrix/field.ts';
import type { Step } from '../differentiate.ts';
import { provenSign } from '../identity.ts';
import {
    operator,
    row,
    symbol,
    toText,
    writeAsFactor,
    writeTerm,
    type Notation,
} from '../notation.ts';
import { coefficientsOf } from '../polynomials.ts';
import {
    isNegative,
    negate,
    splitCoefficient,
    termsOf,
    ZERO,
    type Term,
    type VariableTerm,
} from '../term.ts';

/** Stammfunktion ohne Integrationskonstante samt Rechenweg */
export interface Integral {
    readonly term: Term;
    readonly steps: readonly Step[];
}

/** Ergebnis in der neuen Variablen einer Substitution */
export interface Substituted extends Integral {
    /** Name der Zeile, die wieder x einsetzt, falls dort mehr geschieht als das */
    readonly conclusion?: string;
}

/**
 * Warum es keine einfache geschlossene Form gibt. Jede Angabe ist bewiesen: durch die Sätze von
 * Liouville und Tschebyscheff oder durch den Satz von Rothstein und Trager.
 */
export type Obstacle = 'algebraic-roots' | 'chebyshev' | 'liouville';

export interface Context {
    readonly x: VariableTerm;
    /** Integriert einen Teil mit allen Verfahren; `null`, wenn keines passt. */
    readonly integrate: (integrand: Term) => Integral | null;
    /**
     * Löst das Integral in der nächsten Variablen, setzt danach `target` für sie ein und schreibt
     * diese Rücksubstitution in den Rechenweg.
     */
    readonly substitute: (
        integrand: Term,
        target: Term,
        solve: (context: Context) => Substituted | null,
    ) => Integral | null;
    /** Neue Variable für die nächste Substitution */
    readonly nextVariable: VariableTerm;
    readonly report: (obstacle: Obstacle) => void;
}

export type Strategy = (integrand: Term, context: Context) => Integral | null;

/** So oft wird der Zahlenfaktor eines Summanden auf jeder Stufe einer Reduktionsformel gekürzt. */
const REDUCTIONS = 2;

/** Zählt eine Stufe einer Reduktionsformel nach der Länge ihrer Zahlen. */
export function spendOnStage(share: Term): void {
    const numbers = termsOf(share).map((part) => costOf(splitCoefficient(part)[0]));
    spend(REDUCTIONS * numbers.reduce((total, cost) => total + cost, 0));
}

/** ∫ f dx */
export function writeIntegral(integrand: Term, x: Term): Notation {
    const body = integrand.type === 'sum' ? writeAsFactor(integrand) : writeTerm(integrand);
    return row({ type: 'integral' }, body, operator(' d'), writeTerm(x));
}

/** Summe von Integralen; Minuszeichen stehen davor. */
export function writeIntegrals(integrands: readonly Term[], x: Term): Notation {
    return row(
        ...integrands.flatMap((integrand, index): Notation[] => {
            const isMinus = isNegative(integrand);
            const integral = writeIntegral(isMinus ? negate(integrand) : integrand, x);
            if (index === 0) return isMinus ? [operator('−'), integral] : [integral];
            return [operator(isMinus ? ' − ' : ' + '), integral];
        }),
    );
}

export function equation(left: Notation, ...right: readonly Notation[]): Notation {
    return row(left, operator(' = '), ...right);
}

/**
 * Schritt, der seine Formel erst schreibt, wenn sie gebraucht wird. Die Suche verwirft die meisten
 * Schritte, und lange Zahlen lesbar zu schreiben dauert länger als das Integrieren selbst.
 */
function writeLater(rule: string, write: () => Notation): Step {
    let written: Notation | null = null;
    return {
        rule,
        get formula() {
            written ??= write();
            return written;
        },
    };
}

/** Schritt, der ein Integral unmittelbar löst */
export function solved(rule: string, integrand: Term, x: Term, result: Term): Integral {
    const write = (): Notation => equation(writeIntegral(integrand, x), writeTerm(result));
    return { term: result, steps: [writeLater(rule, write)] };
}

/**
 * Löst einen Summanden so, wie ihn `writeIntegrals` ankündigt: Dort steht ein Minus vor dem
 * Integral, also gilt auch die Lösung dem Summanden ohne Minus.
 */
export function solveSummand(
    summand: Term,
    solve: (integrand: Term, isNegated: boolean) => Integral | null,
): Integral | null {
    if (!isNegative(summand)) return solve(summand, false);
    const result = solve(negate(summand), true);
    return result === null ? null : { term: negate(result.term), steps: result.steps };
}

/** Schritt, der ein Integral auf andere zurückführt; lange Teile schreibt erst die Anzeige. */
export function reduced(
    rule: string,
    integrand: Term,
    x: Term,
    ...right: readonly (Notation | (() => Notation))[]
): Step {
    return writeLater(rule, () =>
        equation(
            writeIntegral(integrand, x),
            ...right.map((part) => (typeof part === 'function' ? part() : part)),
        ),
    );
}

/** F₁ ± ∫ r dx: Ein Teil ist gelöst, ein Integral bleibt übrig. */
export function writePartly(known: Term, remaining: Term, x: Term): Notation {
    const isMinus = isNegative(remaining);
    return row(
        writeTerm(known),
        operator(isMinus ? ' − ' : ' + '),
        writeIntegral(isMinus ? negate(remaining) : remaining, x),
    );
}

/** `u = g(x)` */
export function writeAssignment(name: Term, value: Term): Notation {
    return equation(writeTerm(name), writeTerm(value));
}

/** Ob zwei Terme im Rechenweg gleich aussehen */
export const looksLike = (a: Term, b: Term): boolean =>
    toText(writeTerm(a)) === toText(writeTerm(b));

/**
 * Koeffizienten ohne versteckte Nullen wie √2 − 1 − 1/(√2 + 1), der höchste gibt also den Grad an.
 * `null` auch dann, wenn der Grad offen bleibt: Durch den höchsten Koeffizienten wird geteilt.
 */
export function visibleCoefficients(term: Term): readonly Term[] | null {
    const signed = coefficientsOf(term)?.map((value) => ({ value, sign: provenSign(value) }));
    const degree = signed?.findLastIndex(({ sign }) => sign !== 0) ?? -1;
    if (signed === undefined || signed[degree]?.sign === null) return null;
    return signed.slice(0, degree + 1).map(({ value, sign }) => (sign === 0 ? ZERO : value));
}

export { operator, symbol, writeAsFactor, writeTerm };
export type { Notation, Step };
