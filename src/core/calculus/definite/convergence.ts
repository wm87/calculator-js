import { CalculatorError } from '../../errors.ts';
import { convergenceAt, limitOf, type Location } from '../asymptotics.ts';
import { preciseValue } from '../precise.ts';
import { replace, X, type Term } from '../term.ts';
import { toSampled } from './estimate.ts';
import { convergenceOfWaves } from './oscillation.ts';
import { isRegularAt, locationOf, sampleInside, type Piece, type Position } from './pieces.ts';
import { signAtPole } from './poles.ts';

/** Pol ohne exakten Ausdruck, etwa die Nullstelle von x³ + x − 1 */
export interface NumericPole {
    readonly type: 'numeric';
    readonly value: number;
}

/** Kritische Stelle eines uneigentlichen Integrals */
export interface ImproperPoint {
    readonly location: Location | NumericPole;
    /** Führende Ordnung des Integranden, aus der die Konvergenz folgt */
    readonly leading: Term | null;
}

/** Rand eines Teilintervalls, an dem das Grenzwertkriterium nichts entscheidet */
export interface OpenEnd {
    readonly position: Position;
    readonly side: 'above' | 'below';
}

export type Verdict =
    | { readonly type: 'converges'; readonly points: readonly ImproperPoint[] }
    | {
          readonly type: 'diverges';
          readonly point: ImproperPoint;
          /** Gemeinsames Vorzeichen aller Ränder, an denen das Integral divergiert */
          readonly sign: -1 | 1 | null;
          readonly poles: readonly Position[];
          /** Ränder, deren Verhalten offen ist; `null`, wenn nicht alle untersucht wurden */
          readonly open: readonly OpenEnd[] | null;
      }
    | { readonly type: 'undefined'; readonly at: number }
    | { readonly type: 'unknown'; readonly points: readonly ImproperPoint[] };

/** Bei mehr Polen steht das Urteil fest, sobald beide Vorzeichen vorkommen. */
const MAX_POLES = 6;

/**
 * Ob der Integrand an der Stelle einen Wert hat. Alle Grundfunktionen sind stetig, wo sie definiert
 * sind; dann ist er in der Nähe beschränkt, und die Reihenentwicklung erübrigt sich.
 */
function isDefinedAt(integrand: Term, { exact }: Position): boolean {
    if (exact === null) return false;
    try {
        return Number.isFinite(preciseValue(replace(integrand, X, exact)).value);
    } catch (error) {
        if (error instanceof CalculatorError) return false;
        throw error;
    }
}

/** Ob der Integrand an der Stelle selbst endlich ist, das Integral dort also eigentlich */
function isBoundedAt(integrand: Term, location: Location): boolean {
    return location.type === 'point' && limitOf(integrand, location).type === 'finite';
}

interface DivergentEnd {
    readonly point: ImproperPoint;
    readonly sign: -1 | 1;
    readonly at: Position;
}

function describeDivergence(
    [first, ...others]: readonly [DivergentEnd, ...DivergentEnd[]],
    open: readonly OpenEnd[] | null,
): Verdict {
    const ends = [first, ...others];
    const isUniform = others.every(({ sign }) => sign === first.sign);
    // Die Ordnung an einer exakten Stelle sagt mehr als eine gerundete Polstelle.
    const clearest = ends.find(({ point }) => point.leading !== null) ?? first;
    return {
        type: 'diverges',
        point: clearest.point,
        sign: isUniform ? first.sign : null,
        poles: ends.map(({ at }) => at),
        open,
    };
}

/** Untersucht beide Ränder jedes Stücks mit dem Grenzwertkriterium. */
export function examine(
    integrand: Term,
    pieces: readonly Piece[],
    singular: readonly Position[],
): Verdict {
    const f = toSampled(integrand, 'full');
    const points: ImproperPoint[] = [];
    const divergent: DivergentEnd[] = [];
    const open: OpenEnd[] = [];
    for (const piece of pieces) {
        const samples = [0.21, 0.5, 0.83].map((share) => sampleInside(piece, share));
        const missing = samples.find((x) => Number.isNaN(f(x)));
        if (missing !== undefined) return { type: 'undefined', at: missing };
        for (const [position, side] of [
            [piece.from, 'above'],
            [piece.to, 'below'],
        ] as const) {
            if (isRegularAt(position, singular) || isDefinedAt(integrand, position)) continue;
            const location = locationOf(position, side);
            if (location === null) {
                const sign = signAtPole(integrand, position.value, side);
                const pole: NumericPole = { type: 'numeric', value: position.value };
                const point = { location: pole, leading: null };
                if (sign === 0) open.push({ position, side });
                else divergent.push({ point, sign, at: position });
                continue;
            }
            const direct = convergenceAt(integrand, location);
            const verdict =
                direct.type === 'unknown' ? convergenceOfWaves(integrand, location) : direct;
            if (verdict.type === 'undefined') return { type: 'undefined', at: position.value };
            if (verdict.type === 'diverges') {
                const { leading, sign } = verdict;
                divergent.push({ point: { location, leading }, sign, at: position });
            } else if (!isBoundedAt(integrand, location)) {
                if (verdict.type === 'unknown') open.push({ position, side });
                const leading = verdict.type === 'unknown' ? null : verdict.leading;
                points.push({ location, leading });
            }
            const [first, ...others] = divergent;
            const isMixed = others.some(({ sign }) => sign !== first?.sign);
            if (first !== undefined && isMixed && pieces.length > MAX_POLES) {
                return describeDivergence([first, ...others], null);
            }
        }
    }
    const [first, ...others] = divergent;
    if (first !== undefined) return describeDivergence([first, ...others], open);
    return { type: open.length > 0 ? 'unknown' : 'converges', points };
}
