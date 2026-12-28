import {
    call,
    expand,
    factorsOf,
    fraction,
    HALF,
    integer,
    isInteger,
    isNonNegative,
    isNumber,
    isZero,
    MINUS_ONE,
    ONE,
    power,
    product,
    quotient,
    replace,
    splitConstant,
    squareRoot,
    subtract,
    sum,
    termsOf,
    TWO,
    variable,
    X,
    ZERO,
    type Term,
} from '../calculus/term.ts';
import { variablesOf, type Expression } from '../expression/parser.ts';
import type { FunctionName } from '../expression/tokenizer.ts';
import { applyBinary, isHiddenZero, revealWhole, toTerm, type Environment } from './exact.ts';

/**
 * Übersetzt die Seiten einer Gleichung in Terme von x. Funktionen, für die es in der Computeralgebra
 * keinen Namen gibt, werden dabei durch gleichwertige ersetzt.
 */

type Rewrite = (u: Term, base: Term) => Term;

const rootOfSquare = (u: Term, offset: Term): Term => power(sum(power(u, TWO), offset), HALF);
/** 1/(∛u)², auch für negative u */
const inverseSquareOfRoot = (u: Term): Term => power(call('abs', u), fraction(-2, 3));
const logarithmTo = (u: Term, base: Term): Term => quotient(call('ln', u), call('ln', base));

/**
 * Funktionen der Unbekannten, für die es in der Computeralgebra keinen eigenen Namen gibt oder deren
 * Wert der exakte Kern zuerst bestimmen will. Mit konstantem Argument bleibt alles beim Alten, wenn
 * er einen kennt.
 */
const REWRITES: Partial<Readonly<Record<FunctionName, Rewrite>>> = {
    // u/|u|·|u|^(1/3) ist auch für negative u erklärt.
    '∛': (u) => (isNonNegative(u) ? power(u, fraction(1, 3)) : product(u, inverseSquareOfRoot(u))),
    '√': squareRoot,
    log: logarithmTo,
    asinh: (u) => call('ln', sum(u, rootOfSquare(u, ONE))),
    acosh: (u) => call('ln', sum(u, rootOfSquare(u, MINUS_ONE))),
    atanh: (u) => product(HALF, call('ln', quotient(sum(ONE, u), subtract(ONE, u)))),
};
const DECIMAL_BASE = integer(10);
/** Diese Werte schreibt der exakte Kern nie um: ln(2 + √5) wäre als Ergebnis von arsinh 2 kein Gewinn. */
const NEVER_EXACT: ReadonlySet<FunctionName> = new Set(['asinh', 'acosh', 'atanh']);

/**
 * Wurzel, die für w = 0 selbst null ist, obwohl ihre Ersatzform dort nicht erklärt ist: aus ∛w wird
 * w·|w|^(−2/3), aus √(w²·v) wird |w|·√v, auch wo v < 0 ist.
 */
export interface HiddenRoot {
    readonly vanishing: Term;
    /** Faktor der Ersatzform, der dort für die ganze Wurzel verschwindet: |w|^(−2/3) oder |w| */
    readonly factor: Term;
}

export interface Translator {
    readonly translate: (part: Expression) => Term;
    /** Die Wurzeln aller bisher übersetzten Ausdrücke */
    readonly hiddenRoots: () => readonly HiddenRoot[];
}

/** Lücken einer Potenz mit gebrochenem Exponenten; eine Basis, die nie negativ wird, hat keine. */
function hiddenPowersOf(base: Term, exponent: Term): readonly HiddenRoot[] {
    if (!isNumber(exponent) || isInteger(exponent) || exponent.value.n < 0n) return [];
    if (isNonNegative(base)) return [];
    return factorsOf(base)
        .filter((factor) => !factor.isConstant && isNonNegative(factor))
        .map((factor) => ({ vanishing: factor, factor: power(factor, exponent) }));
}

/** Lücken einer Wurzel */
function hiddenRootsOf(name: FunctionName, radicand: Term): readonly HiddenRoot[] {
    if (name === '√') return hiddenPowersOf(radicand, HALF);
    if (name !== '∛' || isNonNegative(radicand)) return [];
    return [{ vanishing: radicand, factor: inverseSquareOfRoot(radicand) }];
}

/** Was aus einer Potenz mit der Unbekannten im Exponenten wird */
export type Raise = (part: Expression, base: Term, exponent: Term) => Term;

/** Fasst zusammen, was denselben Teil mit der Unbekannten hat; verborgene Nullen fallen dabei weg. */
function withoutHiddenZeros(term: Term): Term {
    if (term.isConstant) return isHiddenZero(term) ? ZERO : term;
    const groups = new Map<string, { readonly rest: Term; readonly factors: Term[] }>();
    for (const part of termsOf(term)) {
        const [factor, rest] = part.isConstant ? [part, ONE] : splitConstant(part);
        const group = groups.get(rest.key) ?? { rest, factors: [] };
        group.factors.push(factor);
        groups.set(rest.key, group);
    }
    return sum(
        ...[...groups.values()].flatMap(({ rest, factors }) => {
            const factor = sum(...factors);
            return isHiddenZero(factor) ? [] : factors.map((part) => product(part, rest));
        }),
    );
}

/**
 * Lässt weg, was mit einer verborgenen Null malgenommen wird: x·(arctan ½ + arctan ⅓) − π/4·x ist
 * überall null. Bliebe es stehen, stünde nicht einmal der Grad der Gleichung fest.
 */
export function dropHiddenZeros(term: Term): Term {
    const own = withoutHiddenZeros(term);
    return isZero(own) || isZero(withoutHiddenZeros(expand(own))) ? ZERO : own;
}

/** Übersetzt Ausdrücke mit der Unbekannten in Terme von x. */
export function translatorOf(
    unknown: string,
    environment: Environment,
    raise: Raise = (_, base, exponent) => power(base, exponent),
): Translator {
    const hiddenRoots = new Map<string, HiddenRoot>();
    // Als Platzhalter dient ein Name, den keine Eingabe enthalten kann.
    const placeholder = variable('?');
    const restore = (term: Term): Term => replace(term, placeholder, X);
    const restoreIn = (term: Term): Term => replace(term, X, placeholder);
    const variables = new Map(environment.variables);
    variables.set(unknown, { value: NaN, exact: placeholder });
    const symbolic = { ...environment, variables };
    const note = (roots: readonly HiddenRoot[]): void => {
        for (const { vanishing, factor } of roots) {
            const root = { vanishing: restore(vanishing), factor: restore(factor) };
            hiddenRoots.set(`${root.vanishing.key} ${root.factor.key}`, root);
        }
    };
    const translate = (expression: Expression): Term =>
        toTerm(expression, symbolic, (part) => {
            if (part.type === 'binary' && part.operator === '^') {
                if (!variablesOf(part).includes(unknown)) return undefined;
                const [base, exponent] = [translate(part.left), translate(part.right)];
                if (!exponent.isConstant) {
                    return restoreIn(raise(part, restore(base), restore(exponent)));
                }
                note(hiddenPowersOf(base, exponent));
                return applyBinary('^', base, exponent);
            }
            const rewrite = part.type === 'call' ? REWRITES[part.name] : undefined;
            if (part.type !== 'call' || rewrite === undefined) return undefined;
            const isNeeded = NEVER_EXACT.has(part.name);
            if (!isNeeded && !variablesOf(part).includes(unknown)) return undefined;
            const [value, base = DECIMAL_BASE] = part.values.map(translate);
            if (value === undefined) return undefined;
            // x − x enthält die Unbekannte nur dem Namen nach.
            const isFixed = value.isConstant && base.isConstant;
            if (isFixed && !isNeeded) return undefined;
            const rewritten = rewrite(isFixed ? revealWhole(value) : value, base);
            note(hiddenRootsOf(part.name, value));
            return rewritten;
        });
    return {
        translate: (part) => restore(translate(part)),
        hiddenRoots: () => [...hiddenRoots.values()],
    };
}
