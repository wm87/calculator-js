import { SMALLEST_NORMAL, toNumber } from '../exact/rational.ts';
import { preciseValue, valueAt, type Effort } from './precise.ts';
import { toScaledFunction } from './scaled.ts';
import { Ci, Ei, erf, erfi, fresnelC, fresnelS, Si } from './special-functions.ts';
import {
    childrenOf,
    constantValue,
    isInteger,
    isNumber,
    isPositiveConstant,
    powerFunction,
    type FunctionName,
    type Term,
} from './term.ts';

export type RealFunction = (x: number) => number;

/**
 * Wie oft ein Zwischenwert den Bereich der Gleitkommazahlen verlassen hat: 10³⁰⁸/10³⁰⁹ wäre 0 statt
 * 0,1, und dem Ergebnis sieht man das nicht an. Solche Stellen rechnet `scaled.ts` nach.
 */
let losses = 0;

const FUNCTIONS: Readonly<Record<FunctionName, RealFunction>> = {
    C: fresnelC,
    Ci,
    Ei,
    S: fresnelS,
    Si,
    abs: Math.abs,
    acos: Math.acos,
    asin: Math.asin,
    atan: Math.atan,
    cos: Math.cos,
    cosh: Math.cosh,
    erf,
    erfi,
    // An einem Pol gibt es keinen Wert; ±Infinity steht nur für Überlauf.
    ln: (x) => (x > 0 ? Math.log(x) : NaN),
    sin: Math.sin,
    sinh: Math.sinh,
    tan: Math.tan,
    tanh: Math.tanh,
};

const isTiny = (value: number): boolean => value < SMALLEST_NORMAL && value > -SMALLEST_NORMAL;
/** Wurzel, Kehrwert und Logarithmus einer zu großen oder zu kleinen Zahl sind oft gewöhnliche Zahlen. */
function moderating(value: number): number {
    if (value === Infinity || isTiny(value)) losses += 1;
    return value;
}

function compilePower(base: RealFunction, exponent: Term): RealFunction {
    if (!isNumber(exponent)) {
        const power = compile(exponent);
        // 0^π ist 0; mit x im Exponenten muss die Basis dagegen positiv sein.
        const isZeroAllowed = isPositiveConstant(exponent);
        return (x) => {
            const value = moderating(base(x));
            return value > 0 || (isZeroAllowed && value === 0) ? value ** power(x) : NaN;
        };
    }
    const power = toNumber(exponent.value);
    const isWhole = isInteger(exponent);
    if (power === 0.5) return (x) => Math.sqrt(moderating(base(x)));
    const raise = powerFunction(exponent.value);
    if (isWhole && power > 0) return (x) => raise(base(x));
    return (x) => {
        const value = moderating(base(x));
        const isPole = value === 0 && power < 0;
        if (isPole || (value < 0 && !isWhole)) return NaN;
        return power === -0.5 ? 1 / Math.sqrt(value) : raise(value);
    };
}

/** `visit` übersetzt die Teile. */
function compile(term: Term, visit: (part: Term) => RealFunction = compile): RealFunction {
    switch (term.type) {
        case 'number':
        case 'constant': {
            const value = constantValue(term);
            return () => value;
        }
        case 'variable':
            return (x) => x;
        case 'sum': {
            const parts = term.terms.map((part) => visit(part));
            return (x) => {
                let total = 0;
                for (const part of parts) total += part(x);
                return total;
            };
        }
        case 'product': {
            const parts = term.factors.map((part) => visit(part));
            return (x) => {
                let [result, large, small] = [1, 1, 1];
                for (const part of parts) {
                    const value = part(x);
                    result *= value;
                    if (value > 1 || value < -1) large *= value;
                    else small *= value;
                }
                // Hinter 0 steht vielleicht 10⁻⁴⁰⁰ und hinter ∞ 10⁴⁰⁰, und dann zählt der andere Faktor.
                if (isTiny(small) || !Number.isFinite(large)) losses += 1;
                return result;
            };
        }
        case 'power': {
            if (term.base.type === 'constant' && term.base.name === 'e') {
                const exponent = visit(term.exponent);
                return (x) => Math.exp(exponent(x));
            }
            return compilePower(visit(term.base), term.exponent);
        }
        case 'function': {
            if (term.isConstant) {
                // sin(566949,2) hätte mit gerundetem Argument nur elf richtige Ziffern.
                const { value, isCertain } = preciseValue(term);
                if (isCertain) return () => value;
            }
            const apply = FUNCTIONS[term.name];
            const argument = visit(term.argument);
            return term.name === 'ln'
                ? (x) => apply(moderating(argument(x)))
                : (x) => apply(argument(x));
        }
    }
}

/** Alle Teile, die mehr als einmal vorkommen, an ihren Schlüsseln */
function repeatedParts(term: Term): ReadonlySet<string> {
    const [seen, repeated] = [new Set<string>(), new Set<string>()];
    const visit = (part: Term): void => {
        const children = childrenOf(part);
        if (children.length === 0) return;
        if (seen.has(part.key)) repeated.add(part.key);
        else {
            seen.add(part.key);
            children.forEach(visit);
        }
    };
    visit(term);
    return repeated;
}

/**
 * Rechnet je Stelle jeden Teil nur einmal: Die zweite Ableitung von 30 Faktoren besteht aus
 * Hunderten von Produkten derselben Faktoren.
 */
function compileShared(term: Term): RealFunction {
    const repeated = repeatedParts(term);
    const shared = new Map<string, RealFunction>();
    const visit = (part: Term): RealFunction => {
        const known = shared.get(part.key);
        if (known !== undefined) return known;
        const evaluate = compile(part, visit);
        if (!repeated.has(part.key)) return evaluate;
        let [last, value, isLossy] = [NaN, NaN, false];
        const remembering: RealFunction = (x) => {
            if (x !== last) {
                const before = losses;
                [last, value] = [x, evaluate(x)];
                isLossy = losses !== before;
            } else if (isLossy) losses += 1;
            return value;
        };
        shared.set(part.key, remembering);
        return remembering;
    };
    return visit(term);
}

/** Werte mit eigenem Exponenten; übersetzt wird erst, wenn die gewöhnlichen einmal nicht reichen. */
function toCarefulFunction(term: Term): (x: number) => number | null {
    let evaluate: ((x: number) => number | null) | null = null;
    return (x) => {
        evaluate ??= toScaledFunction(term);
        return evaluate(x);
    };
}

/**
 * Übersetzt einen Term in eine schnelle Funktion; `NaN` außerhalb des Definitionsbereichs und wo
 * Werte zu groß für eine Gleitkommazahl oder mit Gleitkommazahlen nicht zu bekommen sind. Millionen
 * von Stellen müssen damit bezahlbar bleiben, deshalb rechnet hier nie die genaue Rechnung nach.
 */
export function toFunction(term: Term): RealFunction {
    const evaluate = compileShared(term);
    const evaluateCarefully = toCarefulFunction(term);
    return (x) => {
        const before = losses;
        const quick = evaluate(x);
        if (losses === before && Number.isFinite(quick)) return quick;
        const value = Number.isFinite(x) ? evaluateCarefully(x) : quick;
        return value !== null && Number.isFinite(value) ? value : NaN;
    };
}

/**
 * Wie `toFunction`, trennt aber Überlauf von Definitionslücken: ±Infinity steht für einen zu großen
 * Wert, `NaN` für „nicht definiert“. Was sich mit Gleitkommazahlen nicht klären lässt, wird mit mehr
 * Stellen nachgerechnet.
 */
export function toExtendedFunction(term: Term, effort?: Effort): RealFunction {
    const evaluate = compileShared(term);
    const evaluateCarefully = toCarefulFunction(term);
    return (x) => {
        const before = losses;
        const quick = evaluate(x);
        const isCertain = Number.isFinite(quick) && losses === before;
        if (isCertain || !Number.isFinite(x)) return quick;
        const value = evaluateCarefully(x);
        return value === null || Number.isNaN(value) ? (valueAt(term, x, effort) ?? quick) : value;
    };
}

/**
 * Schneller Gleitkommawert eines konstanten Terms für innere Rechnungen. Für alles, was angezeigt
 * wird, gibt es `preciseValue`: Hier kann Auslöschung Ziffern kosten.
 */
export function valueOf(term: Term): number {
    const before = losses;
    const value = compile(term)(NaN);
    if (losses === before) return value;
    const precise = preciseValue(term).value;
    // Neben 1 zählt sin(e^1000)/e^1000 nicht, auch wenn diesen Sinus niemand kennt.
    return Number.isNaN(precise) ? (toScaledFunction(term)(NaN) ?? NaN) : precise;
}
