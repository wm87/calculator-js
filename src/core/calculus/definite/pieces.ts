import { CalculatorError } from '../../errors.ts';
import type { Location } from '../asymptotics.ts';
import type { Bound } from '../parse.ts';
import { certainSign, undecidable } from '../precise.ts';
import { subtract, type Term } from '../term.ts';
import { fromTerm } from '../value.ts';

/** Grenze oder kritische Stelle eines Integrals */
export interface Position {
    readonly value: number;
    /** `null` für ±∞ und für nur numerisch bekannte Stellen */
    readonly exact: Term | null;
}

/** Teilintervall zwischen zwei benachbarten kritischen Stellen */
export interface Piece {
    readonly from: Position;
    readonly to: Position;
}

/** So genau sind numerisch gesuchte Stellen; näher beieinander entscheiden die exakten Werte. */
const SAME_POINT = 1e-9;

export function toPosition(bound: Bound): Position {
    if (bound === '∞') return { value: Infinity, exact: null };
    if (bound === '-∞') return { value: -Infinity, exact: null };
    const position = fromTerm(bound);
    if (Number.isNaN(position.value)) throw undecidable();
    if (Math.abs(position.value) === Infinity) {
        throw new CalculatorError('overflow', 'Integrationsgrenze zu groß');
    }
    return position;
}

export function locationOf({ value, exact }: Position, side: 'above' | 'below'): Location | null {
    if (value === Infinity) return { type: 'infinity', sign: 1 };
    if (value === -Infinity) return { type: 'infinity', sign: -1 };
    return exact === null ? null : { type: 'point', point: exact, side };
}

/** Negativ, wenn `a` links von `b` liegt; null, wenn beide nicht zu unterscheiden sind. */
export function comparePositions(a: Position, b: Position): number {
    if (!Number.isFinite(a.value) || !Number.isFinite(b.value)) {
        return a.value === b.value ? 0 : Math.sign(a.value - b.value);
    }
    const difference = a.value - b.value;
    const margin = SAME_POINT * Math.max(1, Math.min(Math.abs(a.value), Math.abs(b.value)));
    if (Math.abs(difference) > margin) return Math.sign(difference);
    if (a.exact === null || b.exact === null) return 0;
    return certainSign(subtract(a.exact, b.exact)) ?? 0;
}

/** Ob eine Funktion an der Stelle glatt ist, weil dort keiner ihrer kritischen Punkte liegt */
export const isRegularAt = (position: Position, points: readonly Position[]): boolean =>
    Number.isFinite(position.value) &&
    points.every((point) => comparePositions(point, position) !== 0);

/** Zerlegt das Intervall an den inneren Stellen; mehrfach genannte zählen einmal. */
export function splitAt(from: Position, to: Position, points: readonly Position[]): Piece[] {
    const inner: Position[] = [];
    for (const point of points.toSorted((a, b) => a.value - b.value)) {
        const isBetween = comparePositions(point, from) > 0 && comparePositions(point, to) < 0;
        if (!isBetween) continue;
        const last = inner.at(-1);
        if (last === undefined || comparePositions(last, point) !== 0) inner.push(point);
        else if (last.exact === null) inner[inner.length - 1] = point;
    }
    const stops = [from, ...inner, to];
    return stops.slice(1).map((stop, index) => ({ from: stops[index] ?? from, to: stop }));
}

/** Eine Stelle im Inneren des Teilintervalls */
export function sampleInside({ from, to }: Piece, share: number): number {
    if (from.value === -Infinity) return to.value === Infinity ? share - 0.5 : to.value - 1 / share;
    if (to.value === Infinity) return from.value + 1 / share;
    return from.value + share * (to.value - from.value);
}
