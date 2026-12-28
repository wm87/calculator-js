import { CalculatorError } from '../../errors.ts';
import { limitOf, type Limit } from '../asymptotics.ts';
import { encloseConstant, type Range } from '../enclosure.ts';
import { condenseLogarithms } from '../logarithms.ts';
import { certainSign, preciseValue } from '../precise.ts';
import { simplify } from '../simplify.ts';
import { negate, replace, subtract, sum, X, ZERO, type Term } from '../term.ts';
import { fromTerm } from '../value.ts';
import { searchGaps, TooManyZeros } from '../zeros.ts';
import { comparePositions, isRegularAt, locationOf, splitAt, type Position } from './pieces.ts';

/** Exakter Wert eines bestimmten Integrals nach dem Hauptsatz */

export function limitAt(
    antiderivative: Term,
    position: Position,
    side: 'above' | 'below',
    points: readonly Position[],
): Limit {
    // An glatten Stellen ist der Grenzwert der Funktionswert.
    if (position.exact !== null && isRegularAt(position, points)) {
        return { type: 'finite', value: replace(antiderivative, X, position.exact) };
    }
    const location = locationOf(position, side);
    return location === null ? { type: 'unknown' } : limitOf(antiderivative, location);
}

export interface Evaluation {
    readonly exact: Term;
    readonly value: number;
    /** Wo der exakte Wert liegt: Von S(394/√π) stehen nur elf Ziffern fest. */
    readonly range: Range;
    readonly jumps: readonly Term[];
    /** Ob alle Sprungstellen der Stammfunktion bekannt sind; sonst braucht der Wert eine Bestätigung. */
    readonly isProven: boolean;
}

/** Liefert `null`, wo die Stammfunktion zu viele kritische Stellen hat oder nicht auswertbar ist. */
export function attempt<T>(compute: () => T | null): T | null {
    try {
        return compute();
    } catch (error) {
        if (error instanceof TooManyZeros || error instanceof CalculatorError) return null;
        throw error;
    }
}

/** Exakte Summe in ihrer kürzesten Schreibweise */
export const collect = (terms: readonly Term[]): Term =>
    simplify(condenseLogarithms(simplify(sum(...terms))));

/**
 * Hauptsatz der Differential- und Integralrechnung, auch über Sprungstellen von F hinweg: An jeder
 * kritischen Stelle s kommt F(s⁻) − F(s⁺) hinzu. An Polen von f gibt es nur den gemeinsamen
 * Grenzwert von F(s − t) − F(s + t); damit entsteht der Cauchy-Hauptwert.
 */
export function evaluate(
    antiderivative: Term,
    from: Position,
    to: Position,
    singular: readonly Position[],
    poles: readonly Position[] = [],
): Evaluation | null {
    return attempt(() => {
        const gaps = searchGaps(antiderivative, { from: from.value, to: to.value });
        if (!gaps.isComplete && !Number.isFinite(to.value - from.value)) return null;
        const points = [...singular, ...gaps.zeros];
        const upper = limitAt(antiderivative, to, 'below', points);
        const lower = limitAt(antiderivative, from, 'above', points);
        if (upper.type !== 'finite' || lower.type !== 'finite') return null;
        const terms = [upper.value, negate(lower.value)];
        const jumps: Term[] = [];
        for (const { from: point } of splitAt(from, to, points).slice(1)) {
            const isPole = poles.some((pole) => comparePositions(pole, point) === 0);
            const jump = isPole
                ? jumpAtPole(antiderivative, point)
                : jumpAt(antiderivative, point, points);
            if (jump === null) return null;
            if (certainSign(jump) === 0) continue;
            terms.push(jump);
            if (point.exact !== null) jumps.push(point.exact);
        }
        const exact = collect(terms);
        const { value } = fromTerm(exact);
        if (Number.isNaN(value)) return null;
        return { exact, value, range: rangeOf(exact, value), jumps, isProven: gaps.isComplete };
    });
}

function rangeOf(exact: Term, value: number): Range {
    const own = preciseValue(exact).isCertain ? null : encloseConstant(exact);
    return own ?? { low: value, high: value };
}

/** F(s⁻) − F(s⁺) */
function jumpAt(antiderivative: Term, point: Position, points: readonly Position[]): Term | null {
    const left = limitAt(antiderivative, point, 'below', points);
    const right = limitAt(antiderivative, point, 'above', points);
    if (left.type !== 'finite' || right.type !== 'finite') return null;
    return simplify(subtract(left.value, right.value));
}

/** Grenzwert von F(p − t) − F(p + t), falls sich die unbeschränkten Teile beider Seiten aufheben */
function jumpAtPole(antiderivative: Term, { exact }: Position): Term | null {
    if (exact === null) return null;
    const difference = subtract(
        replace(antiderivative, X, subtract(exact, X)),
        replace(antiderivative, X, sum(exact, X)),
    );
    const limit = limitOf(difference, { type: 'point', point: ZERO, side: 'above' });
    return limit.type === 'finite' ? limit.value : null;
}
