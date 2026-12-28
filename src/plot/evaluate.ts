import { limitOf, type Side } from '../core/calculus/asymptotics.ts';
import { encloseValues, type Range } from '../core/calculus/enclosure.ts';
import type { Condition } from '../core/calculus/parse.ts';
import {
    certainSign,
    certainSignAt,
    isUndefined,
    preciseValue,
    valueAt,
    type Effort,
} from '../core/calculus/precise.ts';
import { holdsAt, withoutGapAt } from '../core/calculus/probe.ts';
import { simplify } from '../core/calculus/simplify.ts';
import {
    fraction,
    isNegative,
    isNumber,
    isZero,
    number,
    ONE,
    product,
    subtermsOf,
    subtract,
    sum,
    type Term,
} from '../core/calculus/term.ts';
import { fromTerm, provenSignAt, toRational, type Value } from '../core/calculus/value.ts';
import { insertFilled } from '../core/curve/height.ts';
import { approximateAt, decimalAt, insertInto, substitute } from '../core/curve/insertion.ts';
import type { PlotFunction } from '../core/curve/plot-function.ts';
import { boundsOf } from '../core/curve/roundoff.ts';
import { fromDecimal, toNumber, type Rational } from '../core/exact/rational.ts';

/** Funktionswert und Ableitungen, je mit dem Namen ihres Terms */
const TERMS = { value: 'term', slope: 'first', curvature: 'second' } as const;
export type Part = keyof typeof TERMS;

/** Genau bekannte Stelle */
interface Place extends Value {
    readonly exact: Term;
}
const isPlace = (x: Value): x is Place => x.exact !== null;

/** Dezimalzahl, wie sie im Feld steht: 0.6 ist genau 3/5 und nicht die nächste Gleitkommazahl. */
export const positionAt = (x: number): Value => fromTerm(number(fromDecimal(x)));

/** Wert eines konstanten Terms mit mäßig vielen Stellen; was sich weitgehend aufhebt, gilt als 0. */
const quickValue = (constant: Term): number | null => valueAt(constant, 0, 'quick');

/**
 * Wert an einem Bruch, ohne ihn einzusetzen: Bei (1 + 1/x)^x hätte das Ergebnis oft Tausende von
 * Stellen. Neben einem Vielfachen von π könnte dagegen ein Pol liegen; dort entscheidet nur der
 * eingesetzte Term.
 */
const shortcutAt = (term: Term, { exact }: Place, effort: Effort): Rational | null =>
    effort === 'quick' && isNumber(exact) ? decimalAt(term, exact) : null;

function isViolatedBy(kind: Condition['kind'], value: number): boolean {
    switch (kind) {
        case 'nonzero':
            return value === 0;
        case 'positive':
            return value <= 0;
        case 'nonnegative':
            return value < 0;
        case 'unit':
            return Math.abs(value) > 1;
    }
}

/** Ob die Bedingung an der Stelle x verletzt ist; mit `full` möglichst bewiesen */
function isViolated(condition: Condition, x: Place, effort: Effort): boolean {
    const { kind, term } = condition;
    const isRejected = (value: number | null): boolean =>
        value !== null && (Number.isNaN(value) || isViolatedBy(kind, value));
    const decimal = shortcutAt(term, x, effort);
    if (decimal !== null) {
        return isViolatedBy(
            kind,
            kind === 'unit' ? toNumber(decimal) : Math.sign(Number(decimal.n)),
        );
    }
    const value = substitute(term, x.exact);
    if (value === null) return holdsAt(condition, x) !== true;
    if (value === 'open') {
        const sign = kind === 'unit' ? null : certainSignAt(term, x.value);
        return isRejected(sign ?? approximateAt(term, x, effort));
    }
    if (effort === 'full') {
        if (kind === 'unit') {
            return certainSign(subtract(ONE, value)) === -1 || certainSign(sum(ONE, value)) === -1;
        }
        const sign = certainSign(value) ?? signAfterSimplifying(term, x);
        if (sign !== null) return isViolatedBy(kind, sign);
    }
    return isRejected(quickValue(value));
}

/** Dass sin² + cos² − 1 null ist, zeigt erst das Vereinfachen. */
function signAfterSimplifying(term: Term, x: Place): -1 | 0 | 1 | null {
    const inserted = insertInto(term, x.exact);
    return inserted === null || inserted === 'open' ? null : certainSign(inserted);
}

/** Unsicherheit, die in zwölf angezeigten Ziffern nicht auffällt */
const NEGLIGIBLE = 2e-13;

/** Ob die Bedingung für alle Werte in `range` gilt */
function isClearlyMet(kind: Condition['kind'], { low, high }: Range): boolean {
    switch (kind) {
        case 'nonzero':
            return low > 0 || high < 0;
        case 'positive':
            return low > 0;
        case 'nonnegative':
            return low >= 0;
        case 'unit':
            return low >= -1 && high <= 1;
    }
}

/**
 * So weit liegt die Stelle höchstens neben ihrer Gleitkommazahl. Unter 10⁻³⁰⁸ liegen diese Zahlen
 * gleich weit auseinander, und 5·10⁻³²⁴ weicht von seiner schon um ein Prozent ab.
 */
const roundingOf = ({ value, exact }: Place): number =>
    isZero(exact) ? 0 : Math.max(Math.abs(value) * Number.EPSILON, Number.MIN_VALUE);

/** Ob die Gleitkommarechnung nahe x sicher stimmt; das erspart langen Tabellen genaue Rechnung. */
function isReliable(term: Term, conditions: readonly Condition[], x: Place): boolean {
    const margin = roundingOf(x);
    const around = (part: Term): Range | null =>
        encloseValues(part, x.value - margin, x.value + margin);
    const range = around(term);
    if (range === null) return false;
    const size = Math.max(Math.abs(range.low), Math.abs(range.high));
    if (range.high - range.low > NEGLIGIBLE * size) return false;
    return conditions.every((condition) => {
        const values = around(condition.term);
        return values !== null && isClearlyMet(condition.kind, values);
    });
}

/** Darunter und darüber gehen Gleitkommazahlen bald in 0 und ±∞ über. */
const [TINY, HUGE] = [1e-300, 1e308];

/**
 * Gleitkommawert, wo auch die genaue Rechnung überläuft: `NaN`, wenn er nicht feststeht. An der Stelle
 * 10¹⁶ ist (1 + 1/x)^(x²)/eˣ in Gleitkomma 0, tatsächlich aber 0,6065…
 */
function settledEstimate(term: Term, x: Place, estimate: number): number {
    const margin = roundingOf(x);
    const { low, high } = boundsOf(term)(x.value - margin, x.value + margin);
    const size = Math.max(Math.abs(low), Math.abs(high));
    // Bei einem zu großen Wert genügt es, dass sein Vorzeichen feststeht.
    const isTooLarge = low > HUGE || high < -HUGE;
    const isSettled = size < Infinity && high - low <= NEGLIGIBLE * size;
    return isTooLarge || isSettled || size < TINY ? estimate : NaN;
}

/** Wert des Terms an der genauen Stelle x: tan(x) hat bei π/2 keinen, sin(x) ist bei π genau 0. */
function evaluateExact(term: Term, x: Place, estimate: number, effort: Effort): number {
    const decimal = shortcutAt(term, x, effort);
    if (decimal !== null) return toNumber(decimal);
    const raw = substitute(term, x.exact);
    if (raw === null) return NaN;
    const fallback = (): number => settledEstimate(term, x, estimate);
    if (raw === 'open') return approximateAt(term, x, effort) ?? fallback();
    if (effort === 'quick') return quickValue(raw) ?? fallback();
    const { value } = preciseValue(raw);
    if (!Number.isNaN(value)) return value;
    if (isUndefined(raw)) return NaN;
    // Verdeckt Auslöschung den Wert, hilft oft das Vereinfachen.
    const simplified = insertInto(term, x.exact);
    const isKnown = simplified !== null && simplified !== 'open';
    const second = isKnown ? preciseValue(simplified).value : NaN;
    return Number.isNaN(second) ? (quickValue(raw) ?? fallback()) : second;
}

/**
 * Ob f auch dicht neben x denselben Wert hat. An einer Stufe von floor entscheidet sonst der
 * Rundungsfehler, auf welcher Seite x liegt.
 */
function isSteady({ value }: PlotFunction, x: number): boolean {
    const y = value(x);
    const step = 8 * Number.EPSILON * Math.abs(x) + Number.MIN_VALUE;
    return [-step, step].every((shift) => Math.abs(value(x + shift) - y) <= 1e-12 * Math.abs(y));
}

/** Eine nur gerundet bekannte Nullstelle liegt um einen Rundungsrest daneben, der Wert auch. */
function isResidue(y: number, plot: PlotFunction, x: number): boolean {
    return Math.abs(y) <= 4 * Number.EPSILON * Math.abs(x * plot.slope(x));
}

/** Seiten einer Stelle mit einem Nachbarpunkt darauf, im Verhältnis zu ihrer Größe */
const SIDES: readonly (readonly [side: Side, distance: number])[] = [
    ['below', -1e-9],
    ['above', 1e-9],
];

/**
 * Einseitige Grenzwerte einer Ableitung, wo f auf der Seite erklärt ist. Nach dem Mittelwertsatz sind
 * das auch die einseitigen Steigungen.
 */
const limitsBeside = (derivative: Term, { isAllowed }: PlotFunction, { value, exact }: Place) =>
    SIDES.filter(([, distance]) => isAllowed(value + distance * Math.max(Math.abs(value), 1))).map(
        ([side]) => limitOf(derivative, { type: 'point', point: exact, side }),
    );

/** Ob sich die Ableitung der Stelle von zwei Seiten verschieden oder ins Unendliche nähert */
function isBroken(derivative: Term, plot: PlotFunction, x: Place): boolean {
    const [first, second] = limitsBeside(derivative, plot, x);
    if (first?.type === 'infinite' || second?.type === 'infinite') return true;
    if (first?.type !== 'finite' || second?.type !== 'finite') return false;
    return Math.abs(certainSign(subtract(first.value, second.value)) ?? 0) === 1;
}

/** Ob sie von beiden Seiten bewiesen denselben Wert erreicht */
function isJoined(derivative: Term, plot: PlotFunction, x: Place): boolean {
    const [first, second] = limitsBeside(derivative, plot, x);
    if (first?.type !== 'finite' || second?.type !== 'finite') return false;
    return certainSign(subtract(first.value, second.value)) === 0;
}

/** Ob ein Nenner in der Ableitung an der Stelle bewiesen null ist */
const hasPole = (derivative: Term, x: Term): boolean =>
    subtermsOf(derivative).some(
        (part) =>
            part.type === 'power' &&
            !part.base.isConstant &&
            isNegative(part.exponent) &&
            provenSignAt(part.base, x) === 0,
    );

/**
 * Wert von f, f′ oder f″ an der Stelle x: `NaN`, wo es keinen gibt, ±Infinity, wo er zu groß ist.
 * Für lange Tabellen genügt `quick`: Es rechnet ebenso an der genauen Stelle, sucht aber nicht nach
 * einem Beweis für Nullen.
 */
export function evaluateAt(
    plot: PlotFunction,
    part: Part,
    x: Value,
    effort: Effort = 'full',
): number {
    const estimate = plot[part](x.value);
    if (!isPlace(x)) {
        if (part !== 'value') return estimate;
        // Eine gerundete Stelle stammt aus der Diskussion einer anderen Funktion oder ist noch von
        // der vorigen Zeichnung gewählt.
        if (plot.exact !== null) return plot.valueAt(x).value;
        return isResidue(estimate, plot, x.value) ? 0 : estimate;
    }
    if (plot.exact === null) {
        const isSettled = part !== 'value' || (effort === 'quick' && isSteady(plot, x.value));
        return isSettled ? estimate : plot.valueAt(x).value;
    }
    const { conditions, [TERMS[part]]: term } = plot.exact;
    // An einem Knick hat auch die zweite Ableitung keinen Wert, selbst wenn ihr Term einen hat.
    if (part === 'curvature' && Number.isNaN(evaluateAt(plot, 'slope', x, effort))) return NaN;
    if (isReliable(term, conditions, x)) return estimate;
    if (conditions.some((condition) => isViolated(condition, x, effort))) return NaN;
    // Ist u = x² − (1 + √2)² nur verdeckt null, kürzt sich u/|u| beim Einsetzen zu 1 und verbirgt den
    // Knick. Bei u/√|u| schadet das Kürzen nicht.
    if (part !== 'value' && hasPole(term, x.exact) && !isJoined(term, plot, x)) return NaN;
    const isGap = part === 'value' && substitute(term, x.exact) === null;
    const filled = isGap ? withoutGapAt(term, conditions, x.exact) : term;
    return evaluateExact(filled, x, estimate, effort);
}

/**
 * Genauer Wert von f, f′ oder f″ an einer Stelle, an der es einen gibt; `null`, wenn er kein Bruch
 * ist oder sich nicht beweisen lässt
 */
export function exactlyAt(plot: PlotFunction, part: Part, x: Value): Rational | null {
    if (!isPlace(x)) return null;
    if (plot.exact === null) return part === 'value' ? toRational(plot.valueAt(x)) : null;
    const inserted =
        part === 'value'
            ? insertFilled(plot.exact, x.exact)
            : insertInto(plot.exact[TERMS[part]], x.exact);
    if (inserted === null || inserted === 'open') return null;
    return isNumber(inserted) ? inserted.value : null;
}

/** Ob es f, f′ oder f″ an der Stelle bewiesen nicht gibt; sonst bleibt es offen. */
export function isMissingAt(plot: PlotFunction, part: Part, x: Value): boolean {
    if (plot.lacksValueAt(x)) return true;
    if (plot.exact === null || part === 'value' || !isPlace(x)) return false;
    const { first, second } = plot.exact;
    return isBroken(first, plot, x) || (part === 'curvature' && isBroken(second, plot, x));
}

/** Stellen einer Wertetabelle mit `count` gleich großen Schritten, möglichst exakt wie 3π/10 */
export const gridOf = (from: Term, to: Term, count: number): Value[] =>
    Array.from({ length: count + 1 }, (_, index) =>
        fromTerm(simplify(sum(from, product(subtract(to, from), fraction(index, count))))),
    );
