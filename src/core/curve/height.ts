import { valueAt } from '../calculus/precise.ts';
import { holdsAt, withoutGapAt } from '../calculus/probe.ts';
import type { Term } from '../calculus/term.ts';
import { fromTerm, type Value } from '../calculus/value.ts';
import { approximation, edgeOf, isFinite, toReadable, valueBeside } from './edges.ts';
import { approximateAt, insertInto, type Inserted } from './insertion.ts';
import type { ExactFunction } from './plot-function.ts';
import { Domain } from './signs.ts';
import { doubtAt, truePlaceOf, valueAtPlace, type Differentiable } from './true-place.ts';

const NOWHERE: Value = { value: NaN, exact: null };
/** Bis zu dieser relativen Unsicherheit stimmt jede angezeigte Ziffer. */
const NEGLIGIBLE = 1e-12;

const domains = new WeakMap<ExactFunction, Domain>();

export function domainOf(exact: ExactFunction): Domain {
    const known = domains.get(exact) ?? new Domain(exact.conditions);
    domains.set(exact, known);
    return known;
}

/**
 * Wert an einer gerundeten Stelle, die aus der Gleichung `equation` = 0 stammt, wenn es eine gibt;
 * `null`, wenn er stark von der Rundung abhängt und die wahre Stelle nicht zu finden ist
 */
function heightNear(
    exact: Differentiable,
    x: number,
    equation: Differentiable | null,
): Value | null {
    const value = valueAt(exact.term, x) ?? NaN;
    // Am Rand des Definitionsbereichs hat f an der gerundeten Stelle oft keinen Wert.
    const beside = Number.isNaN(value) ? valueBeside(exact.term, x) : null;
    // Ohne Wert auch daneben bliebe offen, ob die Stelle überhaupt dazugehört.
    if (Number.isNaN(value) && beside === null) return NOWHERE;
    if (doubtAt(exact, x, value) <= NEGLIGIBLE) return approximation(value);
    // eˣ − x⁹ ändert sich in der letzten Stelle von x um mehr als 5; an |eˣ − x⁹| + 5 oder an
    // √(eˣ − x⁹) + 5 wäre der Wert deshalb nicht abzulesen.
    const place = truePlaceOf(exact.term, x, equation);
    return (place === null ? null : valueAtPlace(exact.term, place, x)) ?? beside;
}

/** Wert, den die gerundete Stelle nahelegt: Was allein aus der Rundung stammen kann, gilt als 0. */
function likelyHeightAt(exact: Differentiable, x: number): Value {
    const value = valueAt(exact.term, x) ?? NaN;
    return doubtAt(exact, x, value) >= 1 ? { value: 0, exact: null } : approximation(value);
}

/**
 * Wert an einer exakten Stelle, an der sich der eingesetzte Term nicht auswerten lässt. Am Rand des
 * Definitionsbereichs ist etwa ein Radikand null, ohne dass die Rechnung es beweisen kann. Ein Wert
 * an der gerundeten Stelle läge weit daneben: √ macht aus einem Fehler von 10⁻¹⁶ einen von 10⁻⁸.
 */
function heightAtBorder(term: Term, x: Value): Value {
    const height = valueBeside(term, x.value);
    if (height !== null) return height;
    for (const side of ['below', 'above'] as const) {
        const edge = edgeOf(term, x, side);
        if (isFinite(edge)) return edge.value;
    }
    return approximation(valueAt(term, x.value) ?? NaN);
}

/** Setzt x ein; hinterließ erst das Umformen dort eine Lücke, zählt der Wert der Eingabe. */
export const insertFilled = ({ term, conditions }: ExactFunction, x: Term): Inserted =>
    insertInto(term, x) ?? insertInto(withoutGapAt(term, conditions, x), x);

/**
 * Wert von f an der Stelle x, möglichst exakt; `NaN` außerhalb des Definitionsbereichs und `null`, wo
 * er sich an einer gerundeten Stelle nicht sicher angeben lässt. `equation` ist der Term, dessen
 * Nullstelle x ist, etwa f′ bei einem Extremum.
 */
function certainHeightOf(
    exact: ExactFunction,
    x: Value,
    equation: Differentiable | null,
): Value | null {
    if (!domainOf(exact).includes(x)) return NOWHERE;
    if (x.exact === null) return heightNear(exact, x.value, equation);
    const inserted = insertFilled(exact, x.exact);
    if (inserted === 'open') return approximation(approximateAt(exact.term, x) ?? NaN);
    if (inserted?.isConstant !== true) return NOWHERE;
    const height = fromTerm(inserted);
    return Number.isNaN(height.value) ? heightAtBorder(exact.term, x) : height;
}

/** Wie `certainHeightOf`, notfalls mit dem Wert, den die gerundete Stelle nahelegt */
export const preciseHeightOf = (
    exact: ExactFunction,
    x: Value,
    equation: Differentiable | null = null,
): Value => certainHeightOf(exact, x, equation) ?? likelyHeightAt(exact, x.value);

/**
 * Ob f an der Stelle bewiesen keinen Wert hat; an einer nur gerundeten bleibt das offen. Nur eine
 * verletzte Bedingung zählt: Eine Lücke im Term kann auch erst beim Umformen entstanden sein.
 */
export const lacksValueAt = ({ conditions }: ExactFunction, x: Value): boolean =>
    x.exact !== null && conditions.some((condition) => holdsAt(condition, x) === false);

/** Ob der Wert wie 0,9^10000 nur gerundet null ist */
const isLost = ({ term }: ExactFunction, x: Value, { value, exact }: Value): boolean =>
    value === 0 && exact === null && x.exact !== null && insertInto(term, x.exact) === 'open';

const toShown = (exact: ExactFunction, x: Value, height: Value): Value =>
    isLost(exact, x, height) ? NOWHERE : toReadable(height);

/** Derselbe Wert zum Anzeigen; ein zu langer exakter wird zur Dezimalzahl. */
export const heightOf = (
    exact: ExactFunction,
    x: Value,
    equation: Differentiable | null = null,
): Value => toShown(exact, x, preciseHeightOf(exact, x, equation));

/** Wert zum Anzeigen an einer Lösung der Gleichung; `null`, wenn er nicht feststeht */
export function heightAtSolution(
    exact: ExactFunction,
    x: Value,
    equation: Differentiable,
): Value | null {
    const height = certainHeightOf(exact, x, equation);
    return height === null || Number.isNaN(height.value) ? null : toShown(exact, x, height);
}
