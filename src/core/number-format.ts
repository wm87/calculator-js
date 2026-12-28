const RESULT_DIGITS = 12;

/**
 * Formatiert mit begrenzter Stellenzahl. Der Exponent wird als großes `E` geschrieben, damit er
 * beim Weiterrechnen nicht mit der Eulerschen Zahl `e` verwechselt wird.
 */
export function formatNumber(value: number, digits = RESULT_DIGITS): string {
    const rounded = Number(value.toPrecision(digits));
    return String(rounded === 0 ? 0 : rounded).replace('e', 'E');
}
