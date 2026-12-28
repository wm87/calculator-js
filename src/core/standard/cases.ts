import { affordable, withBudget } from '../budget.ts';
import { coefficientsOf, linearCoefficients } from '../calculus/polynomials.ts';
import { certainSign } from '../calculus/precise.ts';
import { simplify } from '../calculus/simplify.ts';
import {
    isInteger,
    isNonNegative,
    isNumber,
    isPositive,
    negate,
    power,
    quotient,
    replace,
    subtract,
    X,
    type Term,
} from '../calculus/term.ts';
import type { Condition } from '../calculus/parse.ts';
import { partsOf, variablesOf, type Expression } from '../expression/parser.ts';
import type { OpenPowerRule } from './domain.ts';
import type { Equation } from './equation.ts';
import type { Environment } from './exact.ts';
import { isImpossible } from './families.ts';
import { translatorOf, type Raise } from './translate.ts';

/**
 * Potenzen uᵛ mit der Unbekannten im Exponenten. Die Computeralgebra kennt sie nur als e^(v·ln u),
 * also für u > 0. Einen Wert haben sie aber auch für u = 0, wenn v > 0 ist, und für u < 0, wenn v
 * ganz ist: x^x = 1/4 hat die Lösung −2.
 *
 * Für u < 0 ist uᵛ = ±|u|ᵛ, je nachdem, ob v gerade oder ungerade ist. Jede Verteilung der Vorzeichen
 * ist also eine gewöhnliche Gleichung. In (x^x)^x hängt das Vorzeichen der äußeren Basis davon ab,
 * was für die innere gilt; deshalb werden die Potenzen von innen nach außen aufgeteilt.
 */

/** Vorzeichen der Basis und, wo sie negativ ist, die Parität des Exponenten */
export type State = 'even' | 'odd' | 'positive';

export interface OpenPower {
    /** Alle Stellen der Eingabe, an denen diese Potenz steht */
    readonly parts: readonly Expression[];
    /** Basis und Exponent, wie sie in diesem Fall lauten */
    readonly base: Term;
    readonly exponent: Term;
    readonly state: State;
}

/** Eine Annahme für jede Potenz, deren Basis nicht immer positiv ist, die innersten zuerst */
export type Case = readonly OpenPower[];

/** Eine Basis, die auch null sein kann, und was dabei für die Potenzen in ihr gilt */
export interface OpenBase {
    readonly base: Term;
    readonly inner: Case;
}

export interface CaseList {
    /** Alle Basen positiv steht zuerst, wenn es diesen Fall gibt. */
    readonly cases: readonly Case[];
    readonly bases: readonly OpenBase[];
    /** Es sind alle Fälle, die es geben kann. */
    readonly isExhaustive: boolean;
}

/** So viele Verteilungen der Vorzeichen werden durchgerechnet. */
const MAX_CASES = 16;
/** Schritte für die Frage, ob sich Annahmen widersprechen, und ihr Anteil am Rest */
const CONFLICT_BUDGET = 20_000;
const CONFLICT_SHARE = 0.05;

/** Potenzen, deren Basis in diesem Fall negativ ist */
export const negativesOf = (each: Case): Case => each.filter(({ state }) => state !== 'positive');

export const isPositiveCase = (each: Case): boolean => negativesOf(each).length === 0;

export const parityOf = (whole: bigint): State => (whole % 2n === 0n ? 'even' : 'odd');

const isNegative = (base: Term): boolean =>
    base.isConstant ? certainSign(base) === -1 : isPositive(negate(base));

/** Annahme zu einer Stelle der Eingabe */
const stateAt = (each: Case, part: Expression): State =>
    each.find(({ parts }) => parts.includes(part))?.state ?? 'positive';

/** Schreibt die Potenzen so um, wie es zum Fall passt. */
export const raiseIn =
    (each: Case): Raise =>
    (part, base, exponent) => {
        const state = stateAt(each, part);
        if (state === 'positive') return power(base, exponent);
        const size = power(negate(base), exponent);
        return state === 'odd' ? negate(size) : size;
    };

const signCondition = (base: Term, state: State): Condition => ({
    kind: 'positive',
    term: state === 'positive' ? base : negate(base),
});

/** Statt u > 0 gilt −u > 0, wo die Basis im angenommenen Fall negativ ist. */
export const requireSigns =
    (each: Case): OpenPowerRule =>
    (part, base) => [signCondition(base, stateAt(each, part))];

/**
 * Parität eines Exponenten, wenn ein anderer ganz ist und die Parität `state` hat: Zu 2x gehört
 * immer „gerade“, zu x² die von x. `null`, wenn sie nicht daran hängt, und `never`, wenn dann nicht
 * beide ganz sein können wie x und x + ½.
 */
function impliedState(exponent: Term, other: Term, state: State): State | 'never' | null {
    const known = linearCoefficients(other);
    if (known === null) return null;
    const inverse = quotient(subtract(X, known.offset), known.slope);
    const [offset, ...others] = coefficientsOf(simplify(replace(exponent, X, inverse))) ?? [];
    if (offset === undefined || !others.every(isInteger) || !isNumber(offset)) return null;
    if (!isInteger(offset)) return 'never';
    const odd = others.reduce((total, { value }) => total + value.n, offset.value.n);
    return parityOf(state === 'odd' ? odd : offset.value.n);
}

/** Annahmen für eine weitere Potenz, die zu den schon getroffenen passen */
function statesOf(base: Term, exponent: Term, known: Case): readonly State[] {
    const twin = known.find((other) => other.base.key === base.key)?.state;
    if (twin === 'positive' || isNonNegative(base)) return ['positive'];
    // Ist x gerade, kann 2x nicht ungerade sein, und umgekehrt sagt 2x über x nichts.
    const possible = (['even', 'odd'] as const).filter((state) =>
        negativesOf(known).every((other) => {
            const forward = impliedState(exponent, other.exponent, other.state) ?? state;
            const backward = impliedState(other.exponent, exponent, state) ?? other.state;
            return forward === state && backward === other.state;
        }),
    );
    return twin === undefined && !isNegative(base) ? ['positive', ...possible] : possible;
}

const isContradictory = (each: Case): boolean =>
    withBudget(
        affordable(CONFLICT_BUDGET, CONFLICT_SHARE),
        () => isImpossible(each.map(({ base, state }) => signCondition(base, state))),
        () => false,
    );

/** Alle Fälle einer Gleichung; ohne Potenzen mit der Unbekannten im Exponenten nur einer */
export function casesOf({ unknown, left, right }: Equation, environment: Environment): CaseList {
    const bases = new Map<string, OpenBase>();
    const extend = (known: Case, part: Extract<Expression, { type: 'binary' }>): Case[] => {
        const { translate } = translatorOf(unknown, environment, raiseIn(known));
        const [base, exponent] = [translate(part.left), translate(part.right)];
        if (exponent.isConstant || isPositive(base)) return [known];
        const same = known.find(
            (other) => other.base.key === base.key && other.exponent.key === exponent.key,
        );
        if (same !== undefined) {
            const joined = { ...same, parts: [...same.parts, part] };
            return [known.map((other) => (other === same ? joined : other))];
        }
        if (!base.isConstant) {
            const within = new Set(partsOf(part.left));
            const inner = known.filter(({ parts }) => parts.some((own) => within.has(own)));
            const states = inner.map((own) => `${own.state} ${own.base.key} ${own.exponent.key}`);
            bases.set([base.key, ...states].join('|'), { base, inner });
        }
        return statesOf(base, exponent, known)
            .map((state) => [...known, { parts: [part], base, exponent, state }])
            .filter((each) => !isContradictory(each));
    };
    let cases: Case[] = [[]];
    let isExhaustive = true;
    // Von innen nach außen: Teile eines Ausdrucks stehen hinter ihm.
    for (const part of [left, right].flatMap(partsOf).toReversed()) {
        if (part.type !== 'binary' || part.operator !== '^') continue;
        if (!variablesOf(part.right).includes(unknown)) continue;
        cases = cases.flatMap((known) => extend(known, part));
        isExhaustive &&= cases.length <= MAX_CASES;
        cases = cases.slice(0, MAX_CASES);
    }
    return { cases, bases: [...bases.values()], isExhaustive };
}
