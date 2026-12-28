import { preciseDecimal, valueAt, type Effort } from '../calculus/precise.ts';
import type { Term } from '../calculus/term.ts';
import { insertInto, type Value } from '../calculus/value.ts';
import { toNumber, type Rational } from '../exact/rational.ts';

export { insertInto, substitute, type Inserted } from '../calculus/value.ts';

/** Eingesetzter Term, wenn er sich ausrechnen lässt; sonst `null` */
export function constantAt(term: Term, x: Term): Term | null {
    const inserted = insertInto(term, x);
    return inserted === null || inserted === 'open' || !inserted.isConstant ? null : inserted;
}

/** So viele Ziffern legen eine Gleitkommazahl fest. */
const DIGITS = 17;

/**
 * Auf 17 Ziffern genauer Wert an der Stelle x, ohne den Term dort auszurechnen; `null`, wo so viele
 * nicht zu haben sind, vor allem an Nullstellen
 */
export const decimalAt = (term: Term, x: Term): Rational | null => preciseDecimal(term, DIGITS, x);

/**
 * Zahlenwert an der genauen Stelle, ohne den Term dort auszurechnen: ±Infinity, wenn er zu groß ist,
 * `NaN`, wo es keinen gibt oder Auslöschung ihn verdeckt, `null`, wo auch diese Rechnung überläuft
 */
export function approximateAt(
    term: Term,
    { value, exact }: Value,
    effort: Effort = 'full',
): number | null {
    const decimal = exact === null ? null : decimalAt(term, exact);
    return decimal === null ? valueAt(term, value, effort) : toNumber(decimal);
}
