import { isProvablyZero } from '../calculus/identity.ts';
import {
    areDistinct,
    certainSign,
    preciseValue,
    undecidable,
    type Formula,
} from '../calculus/precise.ts';
import { costOf } from '../calculus/simplify.ts';
import {
    call,
    HALF,
    MINUS_ONE,
    number,
    ONE,
    power,
    product,
    sum,
    type Term,
} from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { withBudget } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import { fromNumber } from '../exact/rational.ts';
import { tidy } from '../standard/exact.ts';
import { callOf, powerOf, productOf, sumOf } from '../standard/formula.ts';

/**
 * Größe, die doppelt mitgeführt wird: als ungekürzte Formel, aus der sich beliebig viele sichere
 * Ziffern ergeben, und als exakter Term, solange er sich bilden lässt. So bleiben auch sehr
 * schmale, riesige und winzige Dreiecke genau, ohne dass jede Formel gegen Auslöschung umgestellt
 * werden muss.
 */
export interface Quantity {
    readonly formula: Formula;
    readonly term: Term | null;
    /** Beruht auf einer Zahl, von der nur die ersten Ziffern bekannt sind, etwa einem ANS */
    readonly isRounded: boolean;
}

/** Ausgerechnete Größe; `term` ist hier derselbe kurze Term wie `exact`. */
export interface Measure extends Quantity, Value {}

export interface Sign {
    readonly sign: -1 | 0 | 1;
    /** Sonst ist die Null nur im Rahmen der Genauigkeit richtig. */
    readonly isProven: boolean;
    /** Ob dabei Zahlen im Spiel sind, von denen nur die ersten Ziffern bekannt sind */
    readonly isRounded: boolean;
}

/** Längere exakte Werte bremsen die folgenden Schritte und sind kaum lesbar. */
const MAX_COST = 26;
/** Schritte, um einen kurzen exakten Wert zu finden; ohne ihn bleibt die Dezimalzahl. */
const TIDY_BUDGET = 60_000;
/** So genau ist eine gerundete Angabe: Mehr als zwölf Ziffern zeigt die Anzeige nicht. */
const ROUNDING = 1e-12;

// --- Rechnen -------------------------------------------------------------------------------------

/** Exakte Teile gibt es nur, wo der Term definiert ist und sich darstellen lässt. */
function termOrNull(build: () => Term | null): Term | null {
    try {
        return build();
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

function combine(
    parts: readonly Quantity[],
    formula: (...formulas: readonly Formula[]) => Formula,
    term: (...terms: readonly Term[]) => Term,
): Quantity {
    const terms = parts.flatMap((part) => (part.term === null ? [] : [part.term]));
    return {
        formula: formula(...parts.map((part) => part.formula)),
        term: terms.length < parts.length ? null : termOrNull(() => term(...terms)),
        isRounded: parts.some(({ isRounded }) => isRounded),
    };
}

export const exactly = (term: Term): Quantity => ({ formula: term, term, isRounded: false });

/** Dieselbe Größe, wenn sie sich nur im Rahmen der Genauigkeit ergeben hat */
export const roughly = ({ formula }: Quantity): Quantity => ({
    formula,
    term: null,
    isRounded: true,
});

export function quantityOf({ value, exact }: Value): Quantity {
    if (exact !== null) return exactly(exact);
    return { formula: number(fromNumber(value)), term: null, isRounded: true };
}

export const plus = (...parts: readonly Quantity[]): Quantity => combine(parts, sumOf, sum);
export const times = (...parts: readonly Quantity[]): Quantity =>
    combine(parts, productOf, product);
export const minus = (a: Quantity, b: Quantity): Quantity => plus(a, times(exactly(MINUS_ONE), b));

const raise = (base: Quantity, exponent: Term): Quantity =>
    combine([base, exactly(exponent)], powerOf, power);
export const over = (a: Quantity, b: Quantity): Quantity => times(a, raise(b, MINUS_ONE));
export const square = (base: Quantity): Quantity => times(base, base);
export const root = (radicand: Quantity): Quantity => raise(radicand, HALF);

export const apply = (name: 'acos' | 'cos' | 'sin', argument: Quantity): Quantity =>
    combine(
        [argument],
        (formula) => callOf(name, formula),
        (term) => call(name, term),
    );

// --- Auswerten -----------------------------------------------------------------------------------

/** Kurzer exakter Wert; `unit` ist eine Zehnerpotenz, deren Nullen nicht als Länge zählen. */
function shorten(term: Term, unit: Term): Term | null {
    return withBudget(
        TIDY_BUDGET,
        () =>
            termOrNull(() => {
                const exact = tidy(term);
                const isShort = costOf(product(exact, unit)) <= MAX_COST;
                return isShort && !areDistinct(term, exact) ? exact : null;
            }),
        () => null,
    );
}

/**
 * Rechnet eine Größe aus. Über und unter dem Bereich der Gleitkommazahlen ist `value` ±Infinity oder
 * 0; dann steht der Wert allein in `exact`.
 */
export function measure({ formula, term, isRounded }: Quantity, unit: Term = ONE): Measure {
    const exact = term === null || isRounded ? null : shorten(term, unit);
    const known = exact ?? formula;
    const { value } = preciseValue(known);
    if (Number.isNaN(value)) throw undecidable();
    if (exact === null && (value === 0 || !Number.isFinite(value))) throw outOfRange();
    return { value, exact, formula: known, term: exact, isRounded };
}

export const outOfRange = (): CalculatorError =>
    new CalculatorError('overflow', 'Die Zahlen sind zu groß oder zu klein für diese Rechnung');

/** Vorzeichen; mit gerundeten Angaben steht nur fest, was größer als ihre Unschärfe ist. */
export function signOf({ formula, term, isRounded }: Quantity): Sign {
    if (!isRounded) {
        const isHiddenZero = (): boolean => term !== null && isProvablyZero(term);
        const sign = certainSign(term ?? formula) ?? (isHiddenZero() ? 0 : null);
        return { sign: sign ?? 0, isProven: sign !== null, isRounded };
    }
    const { value } = preciseValue(formula);
    // `NaN` heißt: selbst mit höchster Genauigkeit nicht von null zu trennen
    const isClear = Math.abs(value) > ROUNDING;
    return { sign: isClear ? (value > 0 ? 1 : -1) : 0, isProven: isClear, isRounded };
}

/** Vorzeichen von a − b für positive Größen */
export function compare(a: Quantity, b: Quantity): Sign {
    // Dieselbe Zahl ist sich gleich, auch wenn sie nur gerundet bekannt ist.
    const { key } = a.formula;
    if (key !== undefined && key === b.formula.key) {
        return { sign: 0, isProven: true, isRounded: a.isRounded };
    }
    return signOf(minus(over(a, b), exactly(ONE)));
}

/**
 * Vorzeichen eines Winkels im Bogenmaß. Offen bleibt es nur dicht bei null, und dort ist allein der
 * Winkel null auch im Sinus null: So steht fest, dass arctan 2 + arctan ½ genau π/2 ist.
 */
export function signOfAngle(angle: Quantity): Sign {
    const sign = signOf(angle);
    if (sign.isProven || sign.isRounded) return sign;
    const sine = signOf(apply('sin', angle));
    return sine.isProven ? sine : sign;
}

/** Vergleicht zwei positive Winkel im Bogenmaß wie `compare`, auch Summen von Arkusfunktionen. */
export function compareAngles(a: Quantity, b: Quantity): Sign {
    const comparison = compare(a, b);
    if (comparison.isProven || comparison.isRounded) return comparison;
    return signOfAngle(minus(a, b));
}
