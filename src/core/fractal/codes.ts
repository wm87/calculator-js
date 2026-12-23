/**
 * Ein Bildpunkt ist eine Zahl: ab 0 die stufenlose Fluchtzeit, bei Punkten der Menge die negative
 * Periode ihres anziehenden Zyklus. Dazwischen liegt `OPEN` für Bahnen ohne Entscheidung.
 */
export const OPEN = -0.5;

export const isEscaped = (value: number): boolean => value >= 0;
export const isInside = (value: number): boolean => value <= -1;

const ESCAPE_RADIUS_LOG2 = 8;
export const ESCAPE_RADIUS_SQUARED = 2 ** (2 * ESCAPE_RADIUS_LOG2);

/** Stufenlose Fluchtzeit, damit Farbverläufe keine Bänder bilden; `degree` ist der Grad von z^d. */
export function smoothEscape(iteration: number, radiusSquared: number, degree: number): number {
    const excess = Math.log2(Math.log2(radiusSquared) / 2 / ESCAPE_RADIUS_LOG2);
    return Math.max(0, iteration + 1 - excess / Math.log2(degree));
}
