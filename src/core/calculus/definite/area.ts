import { affordable, withBudget } from '../../budget.ts';
import { toFunction } from '../numeric.ts';
import { sampleAt } from '../precise.ts';
import type { Estimate } from '../quadrature.ts';
import { call, negate, type Term } from '../term.ts';
import { fromTerm } from '../value.ts';
import { TooManyZeros, zerosIn } from '../zeros.ts';
import {
    countWaves,
    estimateMagnitude,
    estimateProper,
    kinksOf,
    signChangesOf,
    UNKNOWN,
} from './estimate.ts';
import { attempt, collect, type Evaluation } from './evaluation.ts';
import { sampleInside, splitAt, type Piece, type Position } from './pieces.ts';

/** Inhalt der Fläche zwischen Graph und x-Achse */
export interface Area {
    readonly value: number;
    /** Fehlerschätzung zum Zahlenwert; sie bestimmt, wie viele Ziffern dastehen. */
    readonly error: number;
    /** `null`, wenn eine Nullstelle oder die Stammfunktion nicht exakt bekannt ist */
    readonly exact: Term | null;
}

/** Was über das Integral schon bekannt ist */
export interface AreaTask {
    /** Integrand in der Schreibweise mit den genaueren Zahlenwerten */
    readonly numeric: Term;
    /** Stücke zwischen den kritischen Stellen des Integranden */
    readonly pieces: readonly Piece[];
    /** Ob der Integrand auch an ihren Rändern einen Wert hat */
    readonly isProper: boolean;
    /** Wert über ein Teilintervall nach dem Hauptsatz */
    readonly evaluate: (from: Position, to: Position) => Evaluation | null;
}

/** Ein Abschnitt, auf dem der Integrand sein Vorzeichen behält */
interface Part extends Piece {
    readonly sign: number;
}

/** Bis zu diesem relativen Fehler stimmen elf Ziffern; mit weniger steht keine Fläche da. */
const AREA_TOLERANCE = 1e-11;
/** Trifft das Raster kaum noch jede Schwingung, wird auch die Fläche nicht genau. */
const MAX_WAVES = 4096;
/** Mehr Abschnitte ergeben selten einen Ausdruck, den jemand lesen möchte. */
const MAX_EXACT_PARTS = 24;
/** Rechenschritte der ganzen Angabe; das Ergebnis selbst soll auf sie nicht lange warten. */
const AREA_STEPS = 400_000;
/** Anteil am Ganzen, den die Angabe höchstens haben darf, und Anteil der exakten Summe daran */
const AREA_SHARE = 0.75;
const EXACT_SHARE = 0.25;
/** Abstände zum Rand als Anteile eines Abschnitts, in Schritten, die keine Schwingung nur streift */
const APPROACH = Array.from({ length: 30 }, (_, index) => 0.618 ** (index + 1));
/** Zulässiger relativer Unterschied zwischen exakter Summe und Quadratur */
const AGREEMENT = 1e-10;

/** Nullstellen des Integranden; `null`, wenn es zu viele sind, um sie einzeln zu behandeln */
function zerosWithin(
    integrand: Term,
    { numeric }: AreaTask,
    from: Position,
    to: Position,
): readonly Position[] | null {
    if (Number.isFinite(from.value) && Number.isFinite(to.value)) {
        const waves = countWaves(numeric, from.value, to.value);
        return waves > MAX_WAVES ? null : signChangesOf(integrand, from, to);
    }
    try {
        return zerosIn(integrand, { from: from.value, to: to.value });
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}

/** Abschnitte je Stück, auf denen der Integrand sein Vorzeichen behält; `null`, wenn es zu viele sind */
function partsOf(integrand: Term, task: AreaTask): readonly (readonly Part[])[] | null {
    const { pieces, numeric } = task;
    const [from, to] = [pieces[0]?.from, pieces.at(-1)?.to];
    if (from === undefined || to === undefined) return null;
    const zeros = zerosWithin(integrand, task, from, to);
    if (zeros === null) return null;
    const f = toFunction(numeric);
    return pieces.map((piece) =>
        splitAt(piece.from, piece.to, zeros).map((part) => ({
            ...part,
            sign: Math.sign(f(sampleInside(part, 0.5))),
        })),
    );
}

/**
 * Ob der Integrand an beiden Rändern eines Stücks bis zuletzt sein Vorzeichen behält. Bei sin(1/x)
 * häufen sich die Nullstellen vor 0, und das Raster hat nur die größten gefunden.
 */
function isSettledAtEdges(integrand: Term, parts: readonly Part[]): boolean {
    const f = toFunction(integrand);
    const keepsSign = (part: Part | undefined, share: number): boolean => {
        if (part === undefined) return false;
        const x = sampleInside(part, share);
        // Dicht am Rand kann auch die Auslöschung das Vorzeichen verfälschen.
        return !(f(x) * part.sign < 0 && sampleAt(integrand, x, 'quick') * part.sign < 0);
    };
    return APPROACH.every(
        (distance) => keepsSign(parts[0], distance) && keepsSign(parts.at(-1), 1 - distance),
    );
}

/** ∫ |f| dx aus einer Quadratur, die den Knicken von |f| ausweicht */
function estimateArea(
    integrand: Term,
    parts: readonly Part[],
    { numeric, pieces, isProper }: AreaTask,
): Estimate {
    const zeros = parts.slice(1).map((part) => part.from);
    if (!isProper) return estimateMagnitude(numeric, pieces, zeros);
    const [from, to] = [parts[0]?.from, parts.at(-1)?.to];
    if (from === undefined || to === undefined) return UNKNOWN;
    const kinks = [...zeros, ...kinksOf(integrand, from, to)];
    return estimateProper(call('abs', numeric), from, to, kinks);
}

/** Σ |∫ f dx| über die Abschnitte; eine übersehene Nullstelle verrät sich gegenüber der Quadratur. */
function sumExactly(parts: readonly Part[], value: number, { evaluate }: AreaTask): Term | null {
    if (parts.length > MAX_EXACT_PARTS) return null;
    const terms: Term[] = [];
    for (const { from, to, sign } of parts) {
        const found = evaluate(from, to);
        if (found === null) return null;
        terms.push(sign < 0 ? negate(found.exact) : found.exact);
    }
    return attempt(() => {
        const exact = collect(terms);
        const isConfirmed = Math.abs(fromTerm(exact).value - value) <= AGREEMENT * value;
        return isConfirmed ? exact : null;
    });
}

function findArea(integrand: Term, task: AreaTask): Area | null {
    const groups = partsOf(integrand, task);
    const parts = groups?.flat() ?? [];
    const signs = new Set(parts.map(({ sign }) => sign));
    if (groups === null || !signs.has(1) || !signs.has(-1)) return null;
    if (!task.isProper && !groups.every((own) => isSettledAtEdges(task.numeric, own))) return null;
    const { value, error } = estimateArea(integrand, parts, task);
    if (!(error <= AREA_TOLERANCE * value)) return null;
    const exact = withBudget(
        affordable(Infinity, EXACT_SHARE),
        () => sumExactly(parts, value, task),
        () => null,
    );
    return { value, error, exact };
}

/**
 * Inhalt der Fläche zwischen Graph und x-Achse; `null`, wenn der Integrand sein Vorzeichen nicht
 * wechselt oder die Rechnung nicht genau genug ist. Das Integral muss konvergieren.
 */
export const areaOf = (integrand: Term, task: AreaTask): Area | null =>
    withBudget(
        affordable(AREA_STEPS, AREA_SHARE),
        () => findArea(integrand, task),
        () => null,
    );
