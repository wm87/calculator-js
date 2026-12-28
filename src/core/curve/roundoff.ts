import type { Condition } from '../calculus/parse.ts';
import { Ci, Ei, erf, erfi, fresnelC, fresnelS, Si } from '../calculus/special-functions.ts';
import {
    constantValue,
    isExponential,
    isNumber,
    type FunctionName,
    type NumberTerm,
    type Term,
} from '../calculus/term.ts';
import { fromNumber, SMALLEST_NORMAL, toNumber } from '../exact/rational.ts';
import type { RealFunction } from './compile.ts';
import type { Extent } from './curve.ts';

/**
 * Grenzen für alle Werte auf [from, to]. An einer einzelnen Stelle liegen zwischen ihnen der wahre
 * Wert und der, den die Gleitkommarechnung liefert; so zeigt jede Stelle selbst, ob ihr Wert stimmt.
 * Neben einer Lücke wie der von (x − sin x)/(x − tan x) bei 0 hilft kein Schluss von einer auf andere.
 *
 * Das braucht kaum mehr Zeit als der Wert selbst. Eng sind die Grenzen aber nur auf sehr kurzen
 * Abschnitten; für breite gibt es `encloseValues`. Vorausgesetzt ist nur, dass die Grundfunktionen auf
 * wenige Einheiten der letzten Stelle genau sind.
 */
export type Bounds = (from: number, to: number) => Extent;

/** Rechnet die Grenzen eines Terms aus denen seiner Teile, die schon feststehen. */
type Measure = () => Extent;

/** Hier hat der Term sicher keinen Wert. Mit `NaN` bleibt jedes weitere Ergebnis ohne Wert. */
const NOWHERE: Extent = { low: NaN, high: NaN };
/** Hier sagt die Gleitkommarechnung nichts, etwa wenn ein Nenner null sein könnte. */
const OPEN: Extent = { low: -Infinity, high: Infinity };

const ULP = 2 ** -52;
/** Zuschlag für Grundfunktionen, in Einheiten der letzten Stelle */
const FUNCTION_ULPS = 8;
/** Reihen und Kettenbrüche haben einen größeren Fehler. */
const SERIES_ULPS = 2 ** 14;
/** So genau sind Ei und Ci neben ihrer Nullstelle, wo sich ihre Summanden aufheben. */
const SERIES_REST = 1e-14;

/** Größter Wert, den der Rundungsfehler zulässt; −∞ steht dabei für eine Zahl unter jeder anderen. */
function raised(value: number, ulps: number, rest: number): number {
    if (value === Infinity) return Infinity;
    return value === -Infinity ? -Number.MAX_VALUE : value + Math.abs(value) * (ulps * ULP) + rest;
}

/** Weitet die Grenzen um den Rundungsfehler. */
const widen = (low: number, high: number, ulps: number, rest = Number.MIN_VALUE): Extent => ({
    low: -raised(-low, ulps, rest),
    high: raised(high, ulps, rest),
});

const isPoint = ({ low, high }: Extent): boolean => low === high;
const isUnknown = ({ low, high }: Extent): boolean => low === -Infinity && high === Infinity;
const meetsZero = ({ low, high }: Extent): boolean => low <= 0 && high >= 0;

const magnitudeOf = ({ low, high }: Extent): Extent => {
    if (low >= 0) return { low, high };
    return high <= 0 ? { low: -high, high: -low } : { low: 0, high: Math.max(-low, high) };
};

// --- Grundrechenarten ----------------------------------------------------------------------------

function add(parts: readonly Extent[]): Measure {
    return () => {
        let [low, high, passed] = [0, 0, 0];
        for (const range of parts) {
            // Zu große Werte beider Vorzeichen heben sich sonst zu NaN auf.
            low = Math.min(low + range.low, Number.MAX_VALUE);
            high = Math.max(high + range.high, -Number.MAX_VALUE);
            // Jede Zwischensumme wird für sich gerundet.
            passed += Math.abs(low) + Math.abs(high);
        }
        // Der größte Fehler zählt auch dann, wenn sich am Ende fast alles aufhebt; mehr als zweimal
        // die größte Zahl trägt kein Summand dazu bei.
        const reach = Math.min(passed * ULP, parts.length * (2 * ULP * Number.MAX_VALUE));
        return widen(low - reach, high + reach, 0);
    };
}

/**
 * Produkt zweier Grenzen; `side` sagt, ob daraus eine untere (−1) oder obere (1) wird. Unendliche
 * Grenzen sind selbst keine Werte, deshalb ist 0·∞ hier null.
 */
function times(a: number, b: number, side: -1 | 1): number {
    const isRest = (a === 0 && Math.abs(b) === Infinity) || (b === 0 && Math.abs(a) === Infinity);
    const value = isRest ? 0 : a * b;
    const isRounded = Math.abs(value) < SMALLEST_NORMAL && a !== 0 && b !== 0;
    return isRounded ? value + side * Number.MIN_VALUE : value;
}

function product(a: Extent, b: Extent): Extent {
    // Hat |x| in x/|x| bei 0 keinen Kehrwert, gibt es auch das Produkt mit 0 nicht.
    const isNowhere = Number.isNaN(a.low) || Number.isNaN(b.low);
    if (isUnknown(a) || isUnknown(b)) return isNowhere ? NOWHERE : OPEN;
    const boundOf = (side: -1 | 1, choose: (...values: number[]) => number): number =>
        choose(
            times(a.low, b.low, side),
            times(a.low, b.high, side),
            times(a.high, b.low, side),
            times(a.high, b.high, side),
        );
    return { low: boundOf(-1, Math.min), high: boundOf(1, Math.max) };
}

/**
 * Die zweite Ableitung von 30 Faktoren besteht aus Hunderten von Produkten. Faktoren mit festem
 * Vorzeichen zählen deshalb nur mit ihrem Betrag; nur wo einer null sein kann, braucht es mehr.
 */
function multiply(parts: readonly Extent[]): Measure {
    return () => {
        let small = 1;
        let large = 1;
        let isNegative = false;
        let rest: Extent | null = null;
        for (const range of parts) {
            if (range.low > 0) {
                small *= range.low;
                large *= range.high;
            } else if (range.high < 0) {
                small *= -range.high;
                large *= -range.low;
                isNegative = !isNegative;
            } else rest = rest === null ? range : product(rest, range);
            // e^(−700)·2^(−1000) ist zu klein für eine Zahl; der nächste Faktor kann das ausgleichen.
            if (small < SMALLEST_NORMAL) small = Math.max(0, small - Number.MIN_VALUE);
            else if (small === Infinity) small = Number.MAX_VALUE;
            if (large < SMALLEST_NORMAL) large += Number.MIN_VALUE;
        }
        const size = isNegative ? { low: -large, high: -small } : { low: small, high: large };
        const { low, high } = rest === null ? size : product(rest, size);
        return widen(low, high, parts.length);
    };
}

// --- Funktionen ----------------------------------------------------------------------------------

/** Gemeinsamer Teil mit einem Bereich, außerhalb dessen es keine Werte gibt */
function within(range: Extent, low: number, high: number): Extent {
    if (range.high < low || range.low > high) return NOWHERE;
    return { low: Math.max(low, range.low), high: Math.min(high, range.high) };
}

const rising =
    (f: RealFunction, ulps = FUNCTION_ULPS) =>
    (range: Extent): Extent => {
        const low = f(range.low);
        return widen(low, isPoint(range) ? low : f(range.high), ulps);
    };

const falling =
    (f: RealFunction, ulps = FUNCTION_ULPS) =>
    ({ low, high }: Extent): Extent =>
        widen(f(high), f(low), ulps);

/** Funktion mit Werten zwischen ±`limit`, die sich nirgends schneller ändert als ihr Argument */
const gentle =
    (f: RealFunction, limit: number, ulps = FUNCTION_ULPS) =>
    ({ low, high }: Extent): Extent => {
        if (Number.isNaN(low)) return NOWHERE;
        if (!(high - low < limit)) return { low: -limit, high: limit };
        const value = f(low);
        return within(widen(value, value, ulps, high - low + Number.MIN_VALUE), -limit, limit);
    };

const exponential = rising(Math.exp);
const naturalLogarithm = rising(Math.log);

function logarithm(range: Extent): Extent {
    if (range.high <= 0) return NOWHERE;
    return range.low <= 0 ? OPEN : naturalLogarithm(range);
}

const steepening = rising(Math.tan);

function tangent(range: Extent): Extent {
    const values = steepening(range);
    // Über einen Pol hinweg fällt der Tangens; sonst steigt er.
    const hasPole = range.high - range.low >= 1 || values.low > values.high;
    return hasPole ? OPEN : values;
}

function exponentialIntegral(range: Extent): Extent {
    if (meetsZero(range)) return OPEN;
    const { low, high } = (range.low > 0 ? rising : falling)(Ei, SERIES_ULPS)(range);
    return widen(low, high, 0, SERIES_REST);
}

function cosineIntegral(range: Extent): Extent {
    if (range.high <= 0) return NOWHERE;
    if (range.low <= 0) return OPEN;
    const value = Ci(range.low);
    // Die Steigung cos(u)/u ist höchstens 1/u.
    return widen(value, value, SERIES_ULPS, (range.high - range.low) / range.low + SERIES_REST);
}

const RULES: Readonly<Record<FunctionName, (range: Extent) => Extent>> = {
    C: gentle(fresnelC, 0.78, SERIES_ULPS),
    Ci: cosineIntegral,
    Ei: exponentialIntegral,
    S: gentle(fresnelS, 0.78, SERIES_ULPS),
    Si: gentle(Si, 1.86, SERIES_ULPS),
    abs: magnitudeOf,
    acos: (range) => falling(Math.acos)(within(range, -1, 1)),
    asin: (range) => rising(Math.asin)(within(range, -1, 1)),
    atan: rising(Math.atan),
    cos: gentle(Math.cos, 1),
    cosh: (range) => rising(Math.cosh)(magnitudeOf(range)),
    erf: rising(erf, SERIES_ULPS),
    erfi: rising(erfi, SERIES_ULPS),
    ln: logarithm,
    sin: gentle(Math.sin, 1),
    sinh: rising(Math.sinh),
    tan: tangent,
    tanh: rising(Math.tanh),
};

// --- Potenzen ------------------------------------------------------------------------------------

/** Ob sich die Zahl ohne Rundung als Gleitkommazahl schreiben lässt */
function isExact({ value }: NumberTerm): boolean {
    const rounded = toNumber(value);
    if (!Number.isFinite(rounded)) return false;
    const { n, d } = fromNumber(rounded);
    return n === value.n && d === value.d;
}

/** |ln u| ist für keine Gleitkommazahl u größer. */
const LARGEST_LOGARITHM = 745;

/** uʳ für einen festen Exponenten */
function powerWith(exponent: NumberTerm): (range: Extent) => Extent {
    const value = toNumber(exponent.value);
    const isWhole = exponent.value.d === 1n;
    // Ab 2^53 ist jede Gleitkommazahl gerade; 200! ist gar keine mehr.
    const isOdd = isWhole && exponent.value.n % 2n !== 0n;
    const raiseTo = (u: number): number => {
        // 1^∞ ist in JavaScript NaN.
        const size = Math.abs(u) === 1 ? 1 : Math.abs(u) ** value;
        return isOdd && u < 0 ? -size : size;
    };
    // Ein gerundeter Exponent verschiebt die Potenz um |r·ln u| Einheiten. Mehr als für r = 1 sind es
    // nie, solange sie im Zahlenbereich bleibt.
    const shift = isExact(exponent) ? 0 : LARGEST_LOGARITHM * Math.min(1, Math.abs(value));
    const isFalling = exponent.value.n < 0n;
    const apply = (isFalling ? falling : rising)(raiseTo, FUNCTION_ULPS + shift);
    return (range) => {
        if (!isWhole && range.high < 0) return NOWHERE;
        // 10^−400 ist als Exponent zu 0 geworden, und 0⁰ wäre 1.
        if ((isFalling || value === 0) && meetsZero(range)) return OPEN;
        if (isWhole) return apply(isOdd ? range : magnitudeOf(range));
        return apply(within(range, 0, Infinity));
    };
}

function raise(base: Extent, exponent: Term, power: Extent): Measure {
    if (isNumber(exponent)) {
        const apply = powerWith(exponent);
        return () => apply(base);
    }
    // uᵛ = e^(v·ln u) gibt es nur für positive u; allein 0^π hat noch einen Wert.
    return () => {
        if (meetsZero(base)) return OPEN;
        const { low, high } = product(power, logarithm(base));
        return exponential(widen(low, high, 1));
    };
}

// --- Ganze Terme ---------------------------------------------------------------------------------

function compile(
    term: Exclude<Term, { type: 'variable' }>,
    visit: (part: Term) => Extent,
): Measure {
    switch (term.type) {
        case 'number': {
            const value = toNumber(term.value);
            // 10^−400 wird zur 0, ist aber keine.
            const range = isExact(term) ? { low: value, high: value } : widen(value, value, 1);
            return () => range;
        }
        case 'constant': {
            const value = constantValue(term);
            const range = widen(value, value, 1);
            return () => range;
        }
        case 'sum':
            return add(term.terms.map(visit));
        case 'product':
            return multiply(term.factors.map(visit));
        case 'power': {
            const exponent = visit(term.exponent);
            if (isExponential(term)) return () => exponential(exponent);
            return raise(visit(term.base), term.exponent, exponent);
        }
        case 'function': {
            const [rule, argument] = [RULES[term.name], visit(term.argument)];
            return () => rule(argument);
        }
    }
}

/** Grenzen eines Teils auf dem Abschnitt, der gerade gefragt ist; vorher sind sie offen. */
class Cell {
    low = NaN;
    high = NaN;

    take({ low, high }: Extent): void {
        this.low = low;
        this.high = high;
    }
}

/**
 * Jeder Teil steht nur einmal in der Liste und erst nach allen, aus denen er besteht. So kostet ein
 * Teil, der hundertmal vorkommt, nicht mehr als einmal; Konstanten stehen gleich zu Beginn fest.
 */
export function boundsOf(term: Term): Bounds {
    const cells = new Map<string, Cell>();
    const steps: { readonly cell: Cell; readonly measure: Measure }[] = [];
    const place = new Cell();
    const visit = (part: Term): Extent => {
        if (part.type === 'variable') return place;
        const known = cells.get(part.key);
        if (known !== undefined) return known;
        const measure = compile(part, visit);
        const cell = new Cell();
        cells.set(part.key, cell);
        if (part.isConstant) cell.take(measure());
        else steps.push({ cell, measure });
        return cell;
    };
    const result = visit(term);
    return (from, to) => {
        place.take({ low: from, high: to });
        for (const { cell, measure } of steps) cell.take(measure());
        return { low: result.low, high: result.high };
    };
}

/** Ob die Bedingung an der Stelle sicher gilt, sicher nicht gilt oder an der Rundung hängt */
function judge(kind: Condition['kind'], { low, high }: Extent): boolean | null {
    switch (kind) {
        case 'nonzero':
            return low > 0 || high < 0 ? true : low === 0 && high === 0 ? false : null;
        case 'positive':
            return low > 0 ? true : high <= 0 ? false : null;
        // Am Rand schadet ein Rundungsrest nicht: Der Wert ist auf beiden Seiten fast derselbe.
        case 'nonnegative':
            return high >= 0;
        case 'unit':
            return low <= 1 && high >= -1;
    }
}

/** Grenzen des Terms, soweit die Bedingungen der eingegebenen Funktion gelten */
export function boundsWithin(term: Term, conditions: readonly Condition[]): Bounds {
    const bounds = boundsOf(term);
    const checks = conditions.map(({ kind, term: part }) => ({ kind, range: boundsOf(part) }));
    return (from, to) => {
        let isOpen = false;
        for (const { kind, range } of checks) {
            const verdict = judge(kind, range(from, to));
            if (verdict === false) return NOWHERE;
            isOpen ||= verdict === null;
        }
        return isOpen ? OPEN : bounds(from, to);
    };
}
