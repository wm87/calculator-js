import type { RealFunction } from './numeric.ts';

/**
 * Doppelt exponentielle Quadratur für uneigentliche Integrale. Die Substitution lässt den
 * Integranden an den Rändern so schnell abfallen, dass integrierbare Singularitäten nicht stören.
 * Der Fehler ist aus der Verfeinerung geschätzt, nicht bewiesen.
 */
export interface Estimate {
    readonly value: number;
    readonly error: number;
}

const MAX_LEVEL = 8;
const LIMIT = 4.6;
const TOLERANCE = 1e-14;

/** Trapezsumme über u ∈ [−LIMIT, LIMIT] mit halbierter Schrittweite je Stufe */
function refine(weighted: RealFunction): Estimate {
    const sample = (u: number): number => {
        const value = weighted(u);
        return Number.isFinite(value) ? value : 0;
    };
    let step = 1;
    let sum = sample(0);
    for (let u = step; u <= LIMIT; u += step) sum += sample(u) + sample(-u);
    let value = sum * step;
    let error = Infinity;
    for (let level = 1; level <= MAX_LEVEL; level += 1) {
        for (let u = step / 2; u <= LIMIT; u += step) sum += sample(u) + sample(-u);
        step /= 2;
        const next = sum * step;
        error = Math.abs(next - value);
        value = next;
        if (level > 3 && error <= TOLERANCE * Math.abs(value)) break;
    }
    return { value, error: Math.max(error, 4 * Number.EPSILON * Math.abs(value)) };
}

/** Größte Abweichung im Anstieg, die ein Logarithmus erklären kann */
const MAX_RATIO = 3;

/**
 * Fehler durch Auslöschung nahe der Singularität. Folgt g dort dem Potenzgesetz, das weiter außen
 * gilt, wurde bis zuletzt genau gerechnet. Andernfalls fehlt der Beitrag der letzten Stellen.
 */
function cancellationError(g: RealFunction, scale: number): number {
    const steepness = (t: number): number => Math.abs(g(t * 1e-3) / g(t));
    const [near, far] = [steepness(1e-20 * scale), steepness(1e-4 * scale)];
    const isAccurate = near < MAX_RATIO * far && far < MAX_RATIO * near;
    if (isAccurate) return 0;
    const edge = 1e-15 * scale;
    const value = g(edge);
    return Number.isNaN(value) ? 0 : 8 * Math.abs(value) * edge;
}

/** ∫₀ᴸ g(t) dt; g darf bei 0 eine integrierbare Singularität haben, `position` ist ihre Lage. */
export function integrateFromZero(g: RealFunction, length: number, position: number): Estimate {
    const { value, error } = refine((u) => {
        const x = Math.PI * Math.sinh(u);
        // Beide Abstände zu den Rändern bleiben auch dann genau, wenn sie winzig sind.
        const near = 1 / (1 + Math.exp(-x));
        const far = 1 / (1 + Math.exp(x));
        return g(length * near) * length * Math.PI * Math.cosh(u) * near * far;
    });
    return { value, error: error + cancellationError(g, Math.max(Math.abs(position), length)) };
}

/** ∫₀^∞ g(t) dt */
export function integrateToInfinity(g: RealFunction): Estimate {
    return refine((u) => {
        const t = Math.exp((Math.PI / 2) * Math.sinh(u));
        return g(t) * t * (Math.PI / 2) * Math.cosh(u);
    });
}

export function addEstimates(...estimates: readonly Estimate[]): Estimate {
    return {
        value: estimates.reduce((total, { value }) => total + value, 0),
        error: estimates.reduce((total, { error }) => total + error, 0),
    };
}
