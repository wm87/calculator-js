import { isProvablyZero } from '../calculus/identity.ts';
import type { Condition } from '../calculus/parse.ts';
import { certainSign, certainSignAt, valueAt } from '../calculus/precise.ts';
import { holdsAt } from '../calculus/probe.ts';
import { RangeProgram } from '../calculus/range.ts';
import {
    call,
    factorsOf,
    isExponential,
    isFunction,
    isInteger,
    isPositiveConstant,
    numberAt,
    ONE,
    power,
    subtract,
    TWO,
    type Term,
} from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { insertInto } from './insertion.ts';

/**
 * Bewiesene Vorzeichen eines Terms an einzelnen Stellen. Mit Gleitkommazahlen allein wäre
 * e^(−x²)·x schon bei x = 28 null und die Funktion dort scheinbar konstant.
 */

export type Sign = -1 | 0 | 1;

const signOf = (value: number): Sign => (value > 0 ? 1 : value < 0 ? -1 : 0);

/** Funktionen, die dasselbe Vorzeichen haben wie ihr Argument */
const SIGN_KEEPING = ['C', 'S', 'Si', 'asin', 'atan', 'erf', 'erfi', 'sinh', 'tanh'] as const;

/** Vorzeichen aus denen der Teile, soweit sich das ohne Rechnung sagen lässt */
type Rule = (x: number) => Sign | null;

/** Eine nicht ganze Potenz ist nur für u ≥ 0 erklärt und dann selbst nicht negativ. */
function rulesOfPower(base: Term, exponent: Term): Rule {
    if (isPositiveConstant(base)) return () => 1;
    if (!exponent.isConstant) return () => 1;
    const inner = new SignProbe(base);
    const isOdd = isInteger(exponent) && exponent.value.n % 2n !== 0n;
    return (x) => {
        const sign = inner.at(x);
        return sign === null || isOdd ? sign : sign === 0 ? 0 : 1;
    };
}

function ruleOf(term: Term): Rule | null {
    if (term.isConstant) return () => certainSign(term);
    if (isExponential(term) || isFunction(term, 'cosh')) return () => 1;
    if (term.type === 'power') return rulesOfPower(term.base, term.exponent);
    if (term.type === 'product') {
        const factors = factorsOf(term).map((factor) => new SignProbe(factor));
        return (x) =>
            factors.reduce<Sign | null>((sign, factor) => {
                if (sign === null || sign === 0) return sign;
                const own = factor.at(x);
                return own === null ? null : signOf(sign * own);
            }, 1);
    }
    if (isFunction(term, 'abs')) return rulesOfPower(term.argument, TWO);
    if (isFunction(term, 'ln')) {
        const difference = new SignProbe(subtract(term.argument, ONE));
        return (x) => difference.at(x);
    }
    if (isFunction(term, ...SIGN_KEEPING)) {
        const argument = new SignProbe(term.argument);
        return (x) => argument.at(x);
    }
    if (isFunction(term, 'tan')) {
        const [sine, cosine] = (['sin', 'cos'] as const).map(
            (name) => new SignProbe(call(name, term.argument)),
        );
        return (x) => {
            const [s, c] = [sine?.at(x) ?? null, cosine?.at(x) ?? null];
            return s === null || c === null ? null : signOf(s * c);
        };
    }
    return null;
}

export class SignProbe {
    readonly #term: Term;
    readonly #rule: Rule | null;
    #program: RangeProgram | null = null;

    constructor(term: Term) {
        this.#term = term;
        this.#rule = ruleOf(term);
    }

    /** Vorzeichen an der Stelle x; `null`, wo es sich nicht beweisen lässt oder es keines gibt */
    at(x: number): Sign | null {
        if (this.#rule !== null) return this.#rule(x);
        this.#program ??= new RangeProgram(this.#term);
        const [range] = this.#program.evaluate({ low: x, high: x }, 0) ?? [];
        if (range === undefined) return null;
        if (range.low > 0) return 1;
        if (range.high < 0) return -1;
        const quick = valueAt(this.#term, x, 'quick');
        if (quick !== null && quick !== 0 && !Number.isNaN(quick)) return signOf(quick);
        // Meist ist der Wert nur zu klein für eine Gleitkommazahl; einsetzen ist bei x^400 viel teurer.
        const sign = quick === 0 ? certainSignAt(this.#term, x) : null;
        if (sign !== null) return sign;
        const inserted = insertInto(this.#term, numberAt(x));
        if (inserted === 'open') return certainSignAt(this.#term, x);
        return inserted?.isConstant === true ? certainSign(inserted) : null;
    }
}

/** Definitionsbereich der eingegebenen Funktion */
export class Domain {
    readonly #conditions: readonly Condition[];
    readonly #limits: readonly { readonly kind: Condition['kind']; readonly probe: SignProbe }[];

    constructor(conditions: readonly Condition[]) {
        this.#conditions = conditions;
        this.#limits = conditions.map(({ kind, term }) =>
            kind === 'unit'
                ? {
                      kind: 'nonnegative',
                      probe: new SignProbe(subtract(ONE, power(term, TWO))),
                  }
                : { kind, probe: new SignProbe(term) },
        );
    }

    /** Ob eine Bedingung bewiesen für kein x gilt, etwa sin²(x) + cos²(x) − 1 ≠ 0 */
    get isEmpty(): boolean {
        return this.#conditions.some(
            ({ kind, term }) => (kind === 'nonzero' || kind === 'positive') && isProvablyZero(term),
        );
    }

    /** Ob f an der Stelle x einen Wert hat; `null`, wenn es sich nicht entscheiden lässt */
    has(x: number): boolean | null {
        let isUnsure = false;
        for (const { kind, probe } of this.#limits) {
            const sign = probe.at(x);
            if (sign === null) isUnsure = true;
            else if (!allows(kind, sign)) return false;
        }
        return isUnsure ? null : true;
    }

    /**
     * Ob eine berechnete Stelle dazugehört. Lässt sich eine Bedingung an einer nur gerundet
     * bekannten Stelle nicht entscheiden, liegt dort ihr Rand: √u gehört dazu, ln u nicht.
     */
    includes({ value, exact }: Value): boolean {
        return this.#conditions.every((condition) => {
            const isClosed = condition.kind === 'nonnegative' || condition.kind === 'unit';
            return holdsAt(condition, { value, exact }) ?? isClosed;
        });
    }
}

function allows(kind: Condition['kind'], sign: Sign): boolean {
    switch (kind) {
        case 'nonzero':
            return sign !== 0;
        case 'positive':
            return sign === 1;
        case 'nonnegative':
        case 'unit':
            return sign !== -1;
    }
}
