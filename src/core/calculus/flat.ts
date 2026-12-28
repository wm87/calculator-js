import { affordable, withBudget } from '../budget.ts';
import { derivativeOf } from './differentiate.ts';
import { isProvablyZero } from './identity.ts';
import { linearCoefficients } from './polynomials.ts';
import { certainSignAt, valueAt } from './precise.ts';
import { revealAbsolute } from './rewrite.ts';
import { simplify } from './simplify.ts';
import {
    constantValue,
    equals,
    HALF,
    integer,
    isFunction,
    MINUS_ONE,
    negate,
    numberAt,
    ONE,
    power,
    quotient,
    replace,
    subtermsOf,
    subtract,
    TWO,
    X,
    type Term,
} from './term.ts';
import { provenSignAt } from './value.ts';
import { FLAT, incomplete, type Interval, type ZeroSearch } from './zero.ts';

/**
 * Abschnitte, auf denen f überall null ist wie |x| − x für x ≥ 0. An einzelnen Stellen fällt nur auf,
 * dass sich f nicht von null trennen lässt; ob das für den Abschnitt gilt, zeigt erst ein Beweis.
 */

/** Rechenschritte für den Beweis und sein Anteil am laufenden Budget */
const PROOF_BUDGET = 300_000;
const PROOF_SHARE = 0.2;
/** Anteile, die keine besondere Stelle treffen */
const PROBES = [0.0719, 0.2137, 0.4291, 0.6473, 0.9341] as const;

/** Auch winzige Werte wie 2^(−10⁶) sind als Gleitkommazahl 0, haben aber ein sicheres Vorzeichen. */
const seemsZeroAt = (term: Term, x: number): boolean =>
    valueAt(term, x) === 0 && !certainSignAt(term, x);

/**
 * Ob f an einer willkürlichen Stelle nicht von null zu trennen ist. Das trifft dann nicht eine
 * einzelne Nullstelle, sondern einen ganzen Abschnitt, etwa bei arcsin(sin x) − x. Nähert sich f der
 * Null nur an wie erf(x) − 1, verrät es die Ableitung.
 */
const isFlatAt = (term: Term, x: number): boolean =>
    seemsZeroAt(term, x) && seemsZeroAt(derivativeOf(term), x);

/** Weiter außen ist auch cosh(eˣ) − 1 mit keiner Rechnung mehr von null zu trennen. */
const MAX_FLAT_PLACE = 32;
/** Einfache Stellen, an denen sich f = 0 am ehesten beweisen lässt, auch mit Winkeln wie π/3 */
const SIMPLE_PLACES: readonly Term[] = [
    ONE,
    MINUS_ONE,
    power(integer(3), HALF),
    negate(power(integer(3), HALF)),
];

/**
 * Untersucht einen Abschnitt, auf dem f null scheint. Bewiesen ist das, wenn f an einer Stelle exakt
 * null ist und um sie herum f′ = 0 gilt; ein Betrag |u| ist dort u oder −u. `null`, wenn f nur weit
 * draußen verschwindet.
 */
function examineFlat(term: Term, x: number, interval: Interval): ZeroSearch | null {
    const place = withBudget(
        affordable(PROOF_BUDGET, PROOF_SHARE),
        () => findFlatPlace(term, x, interval),
        () => null,
    );
    if (place !== null) return { ...FLAT, flatOn: [{ from: place, to: place }] };
    if (Math.abs(x) > MAX_FLAT_PLACE) return null;
    return { ...incomplete([], [interval]), seemsFlat: true };
}

function findFlatPlace(term: Term, x: number, { from, to }: Interval): number | null {
    if (vanishesByRoots(term, x)) return x;
    const derivative = derivativeOf(term);
    const nearby = [Math.round(x), x].map(numberAt);
    for (const exact of [...SIMPLE_PLACES, ...nearby]) {
        const place = constantValue(exact);
        if (place <= from || place >= to) continue;
        if (!vanishesLocally(derivative, place)) continue;
        if (provenSignAt(term, exact) === 0) return place;
    }
    return null;
}

/** In √(x + 2√(x − 1)) = √(x − 1) + 1 zeigt erst t = √(x − 1), dass unter der Wurzel ein Quadrat steht. */
function vanishesByRoots(term: Term, x: number): boolean {
    const roots = subtermsOf(term).filter(
        (part) => part.type === 'power' && equals(part.exponent, HALF),
    );
    return roots.some((root) => {
        const linear = root.type === 'power' ? linearCoefficients(root.base) : null;
        if (linear === null) return false;
        const inverse = quotient(subtract(power(X, TWO), linear.offset), linear.slope);
        const value = valueAt(root, x);
        return value !== null && vanishesLocally(replace(term, X, simplify(inverse)), value);
    });
}

/** Ob der Term um eine Stelle herum bewiesen null ist; jeder Betrag |u| ist dort u oder −u. */
function vanishesLocally(term: Term, x: number): boolean {
    const outer = withoutAbsolute(simplify(term), x);
    // Erst ohne den äußeren Betrag zeigt sich in √(x² − 2|x| + 1) wieder ein Quadrat.
    const inner = outer && withoutAbsolute(simplify(revealAbsolute(simplify(outer))), x);
    return inner !== null && isProvablyZero(simplify(inner));
}

/** Derselbe Term um eine Stelle herum ohne Beträge; `null`, wenn dort eines der u null sein kann */
function withoutAbsolute(term: Term, x: number): Term | null {
    let result = term;
    for (;;) {
        const absolute = subtermsOf(result).find(
            (part) => isFunction(part, 'abs') && !part.isConstant,
        );
        if (absolute?.type !== 'function') return result;
        const sign = certainSignAt(absolute.argument, x);
        if (sign !== 1 && sign !== -1) return null;
        const inner = sign === 1 ? absolute.argument : negate(absolute.argument);
        result = replace(result, absolute, inner);
    }
}

/** Unregelmäßige Stellen des Intervalls, zuerst in der Nähe der Null */
export function probesOf({ from, to }: Interval): number[] {
    if (Number.isFinite(to - from)) return PROBES.map((share) => from + share * (to - from));
    return PROBES.flatMap((x) => [x, -31 * x, 977 * x]).filter((x) => x > from && x < to);
}

/** Der erste Abschnitt um eine dieser Stellen, auf dem f null ist oder scheint */
export function findFlat(
    term: Term,
    places: readonly number[],
    interval: Interval,
): ZeroSearch | null {
    const candidates = places
        .filter((x) => isFlatAt(term, x))
        .toSorted((a, b) => Math.abs(a) - Math.abs(b));
    const [x] = candidates;
    return x === undefined ? null : examineFlat(term, x, interval);
}
