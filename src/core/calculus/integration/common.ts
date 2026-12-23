import type { Step } from '../differentiate.ts';
import {
    operator,
    parentheses,
    row,
    symbol,
    writeAsFactor,
    writeTerm,
    type Notation,
} from '../notation.ts';
import type { Term, VariableTerm } from '../term.ts';

/** Stammfunktion ohne Integrationskonstante samt Rechenweg */
export interface Integral {
    readonly term: Term;
    readonly steps: readonly Step[];
}

/**
 * Warum es keine einfache geschlossene Form gibt. Jede Angabe ist bewiesen: durch die Sätze von
 * Liouville und Tschebyscheff oder durch die Zerlegung des Nenners.
 */
export type Obstacle = 'algebraic-roots' | 'chebyshev' | 'liouville';

export interface Context {
    readonly x: VariableTerm;
    /** Integriert einen Teil mit allen Verfahren; `null`, wenn keines passt. */
    readonly integrate: (integrand: Term) => Integral | null;
    /** Löst ein Integral in der nächsten Variablen und setzt danach `target` für sie ein. */
    readonly substitute: (
        target: Term,
        solve: (context: Context) => Integral | null,
    ) => Integral | null;
    /** Neue Variable für die nächste Substitution */
    readonly nextVariable: VariableTerm;
    readonly report: (obstacle: Obstacle) => void;
}

export type Strategy = (integrand: Term, context: Context) => Integral | null;

/** ∫ f dx */
export function writeIntegral(integrand: Term, x: Term): Notation {
    const body = integrand.type === 'sum' ? writeAsFactor(integrand) : writeTerm(integrand);
    return row({ type: 'integral' }, body, operator(' d'), writeTerm(x));
}

export function equation(left: Notation, ...right: readonly Notation[]): Notation {
    return row(left, operator(' = '), ...right);
}

/** Schritt, der ein Integral unmittelbar löst */
export function solved(rule: string, integrand: Term, x: Term, result: Term): Integral {
    return {
        term: result,
        steps: [{ rule, formula: equation(writeIntegral(integrand, x), writeTerm(result)) }],
    };
}

/** Schritt, der ein Integral auf andere zurückführt */
export function reduced(
    rule: string,
    integrand: Term,
    x: Term,
    ...right: readonly Notation[]
): Step {
    return { rule, formula: equation(writeIntegral(integrand, x), ...right) };
}

/** `u = g(x)` */
export function writeAssignment(name: Term, value: Term): Notation {
    return equation(writeTerm(name), writeTerm(value));
}

export { operator, parentheses, row, symbol, writeAsFactor, writeTerm };
export type { Notation, Step };
