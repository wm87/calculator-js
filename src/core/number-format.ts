const RESULT_DIGITS = 12;
const DECIMAL_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/**
 * Formatiert mit begrenzter Stellenzahl. Der Exponent wird als großes `E` geschrieben, damit er
 * beim Weiterrechnen nicht mit der Eulerschen Zahl `e` verwechselt wird.
 */
export function formatNumber(value: number, digits = RESULT_DIGITS): string {
    const rounded = Number(value.toPrecision(digits));
    return String(rounded === 0 ? 0 : rounded).replace('e', 'E');
}

/** Liest eine einzelne Dezimalzahl; akzeptiert Komma und das typografische Minus des Tastenfelds. */
export function parseDecimal(raw: string): number | null {
    const normalized = raw.trim().replaceAll('−', '-').replace(',', '.');
    if (!DECIMAL_PATTERN.test(normalized)) return null;
    const value = Number(normalized);
    return Number.isFinite(value) ? value : null;
}
