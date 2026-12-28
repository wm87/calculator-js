import { operator, row, subscript, symbol, text, type Notation } from '../calculus/notation.ts';
import { certainFloor, preciseValue } from '../calculus/precise.ts';
import { HALF, integer, quotient, subtract, sum } from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { FULL_TURN, type AngleUnit } from '../expression/evaluator.ts';
import { describeOutcome, remarksOn } from '../standard/domain.ts';
import { tidy } from '../standard/exact.ts';
import { chain, markRounded, present, splitApproximation } from '../standard/result.ts';
import type { Solution } from '../standard/solve.ts';
import type { CalculationStep } from '../standard/steps.ts';
import { FULL_TERMS, writeAngle, writeAngleWithDecimal, writeWithDecimal } from './angle.ts';

/** Lösungen einer Gleichung mit allem, was man zum Aufschreiben braucht */
export interface Answer {
    readonly solution: Solution;
    readonly unit: AngleUnit;
    /** Lösungen sind Winkel im Maß dieser Rechnung oder, etwa in arctan(x) = 45, bloße Zahlen. */
    readonly isAngle: boolean;
}

/** So viele Lösungen passen in die Ergebniszeile; alle stehen unter „Werte“. */
const MAX_HEADLINE_SOLUTIONS = 4;
/** Beträge, die sich nur um Rundungsfehler unterscheiden, gelten als gleich. */
const SAME_SIZE = 1e-9;
/** Genauer lässt sich ein Punkt nicht zeichnen. */
const PLACE_DIGITS = 6;
/** Sehr kurze Perioden füllten den Kreis nur mit Punkten. */
const MAX_PERIODS_IN_TURN = 12;
/** Weiter außen fehlen der Gleitkommazahl Ziffern, von denen der Platz auf dem Kreis abhängt. */
const MAX_TURNS = 1e6;
/** Anteil einer Umdrehung, um den ein gezeichneter Punkt danebenliegen darf: ein Zehntelgrad */
const MAX_OFFSET = 1 / 3600;

// --- Schreibweisen -------------------------------------------------------------------------------

const writeRoot = (value: Value, { isAngle, unit }: Answer): Notation =>
    isAngle ? writeAngle(value, unit) : present(value).main;

/** `x`, bei mehreren Lösungen `x₁`, `x₂` … */
export function nameOfSolution({ unknown, values }: Solution, index: number): Notation {
    if (values.length === 1) return symbol(unknown);
    return subscript(symbol(unknown), { type: 'number', text: String(index + 1) });
}

/** Alle Lösungen, jede für sich: `x₁ = 30° + k·360°` oder `x = ln(3)/2 ≈ 0.549` */
function listSolutions(answer: Answer): Notation[] {
    const { solution, unit, isAngle } = answer;
    const { values, period } = solution;
    if (values.length === 0) {
        return [describeOutcome(solution, unit, isAngle ? 'jeden Winkel' : 'jede Zahl')];
    }
    const name = (index: number): Notation => nameOfSolution(solution, index);
    if (period === null) {
        return values.map((value, index) =>
            chain(
                name(index),
                isAngle ? writeAngleWithDecimal(value, unit) : writeWithDecimal(value),
            ),
        );
    }
    const [isRounded, step] = splitApproximation(writeRoot(period, answer));
    return values.map((value, index) => {
        const root = row(
            writeRoot(value, answer),
            operator(' + '),
            symbol('k'),
            operator('·'),
            step,
        );
        return chain(name(index), isRounded ? markRounded(root) : root);
    });
}

/** Einige Lösungen für die Kopfzeile; liegen weiter außen womöglich noch andere, die innersten */
export function summarizeSolutions(answer: Answer): Notation[] {
    const solutions = listSolutions(answer);
    const rest = solutions.length - MAX_HEADLINE_SOLUTIONS;
    if (rest <= 0) return solutions;
    const { values, isComplete } = answer.solution;
    const order = [...values.entries()];
    if (!isComplete) order.sort(([, a], [, b]) => Math.abs(a.value) - Math.abs(b.value));
    const chosen = new Set(order.slice(0, MAX_HEADLINE_SOLUTIONS).map(([index]) => index));
    return [...solutions.filter((_, index) => chosen.has(index)), text(`und ${rest} weitere`)];
}

/** Alle Lösungen in einer Zeile, mit ihren Einschränkungen */
export const writeSolutions = (answer: Answer): Notation =>
    row(
        ...listSolutions(answer).flatMap((part, index) =>
            index === 0 ? [part] : [operator(', '), part],
        ),
        ...remarksOn(answer.solution, answer.unit).flatMap((remark) => [text(', '), remark]),
    );

export function explainSolution(
    answer: Answer,
    ...start: readonly CalculationStep[]
): CalculationStep[] {
    const { solution } = answer;
    const { values, period } = solution;
    const formula = writeSolutions(answer);
    if (period === null || values.length === 0) return [...start, { rule: 'Lösungen', formula }];
    return [
        ...start,
        {
            rule: 'Die Gleichung wiederholt sich mit der Periode p',
            formula: chain(symbol('p'), writeRoot(period, answer)),
        },
        {
            rule: 'Lösungen in einer Periode',
            formula: writeSolutions({ ...answer, solution: { ...solution, period: null } }),
        },
        {
            rule: `${solution.isComplete ? 'Alle' : 'Gefundene'} Lösungen, k ist eine ganze Zahl`,
            formula,
        },
    ];
}

// --- Einheitskreis -------------------------------------------------------------------------------

/**
 * Lösung, die Kreis und Werte zeigen: die erste oder, wenn die Liste offen ist, die innerste. Nur sie
 * steht dann sicher auch in der Kopfzeile. Von zwei gleich weit entfernten zählt die positive.
 */
export function shownSolution({ values, isComplete }: Solution): number {
    if (isComplete) return 0;
    return values.reduce((best, { value }, index) => {
        const nearest = values[best]?.value ?? Infinity;
        const difference = Math.abs(value) - Math.abs(nearest);
        const isSame = Math.abs(difference) <= SAME_SIZE * Math.abs(nearest);
        return (isSame ? value > nearest : difference < 0) ? index : best;
    }, 0);
}

/**
 * Eine weit außen liegende Lösung, um ganze Vielfache von `full` nach innen geholt. `null`, wenn
 * ihr Platz auf dem Kreis nicht feststeht, weil sie nur gerundet bekannt ist.
 */
function bringNear({ value, exact }: Value, full: Value, turn: number): number | null {
    if (Math.abs(value) <= MAX_TURNS * full.value) return value;
    if (exact === null || full.exact === null) {
        return Math.abs(value) * Number.EPSILON <= MAX_OFFSET * turn ? value : null;
    }
    const count = tidy(quotient(exact, full.exact));
    // Dicht an einem Vielfachen steht nur das nächste fest, in der Mitte nur das kleinere.
    const whole = certainFloor(sum(count, HALF)) ?? certainFloor(count);
    if (whole === null) return null;
    const rest = preciseValue(tidy(subtract(count, integer(whole)))).value * full.value;
    return Number.isFinite(rest) ? rest : null;
}

/**
 * Punkte im Einheitskreis, in Grad: bei Perioden bis zu einer Umdrehung alle Lösungen von null bis
 * unter eine volle Umdrehung, auch wenn die Gleichung erst weiter außen gilt. Sonst steht für jede
 * genannte Lösung die Lage ihres Schenkels da; x = 360° liegt dann bei 0°.
 */
export function solutionsInTurn({ values, period }: Solution, unit: AngleUnit): readonly number[] {
    const turn = FULL_TURN[unit];
    const step = period?.value ?? Infinity;
    if (turn / step > MAX_PERIODS_IN_TURN) return [];
    const isRare = step > turn * (1 + SAME_SIZE);
    const full = isRare || period === null ? { value: turn, exact: FULL_TERMS[unit] } : period;
    const places = values.flatMap((solution) => {
        const value = bringNear(solution, full, turn);
        if (value === null) return [];
        if (isRare) return [value - Math.floor(value / turn) * turn];
        const start = value - Math.floor(value / step + SAME_SIZE) * step;
        const count = Math.ceil((turn - start) / step - SAME_SIZE);
        return Array.from({ length: count }, (_, k) => start + k * step);
    });
    // −360°, 0° und 360° liegen aufeinander.
    const digits = places.map((place) => ((place / turn) * 360).toFixed(PLACE_DIGITS));
    return [...new Set(digits)].map(Number);
}
