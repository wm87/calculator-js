const RESULT_DIGITS = 12;

/** Zehnerexponent der ersten geltenden Ziffer */
export const placeOf = (value: number): number => Number(value.toExponential().replace(/^.*e/, ''));

/**
 * 10^exponent, richtig gerundet. In älteren Browsern liegt `10 ** -5` um eine letzte Stelle daneben,
 * und aufgerundet auf Vielfache davon würde aus 0,0001 schon 0,00011.
 */
export const powerOfTen = (exponent: number): number =>
    // „1eInfinity“ ist keine Zahl.
    Number.isFinite(exponent) ? Number(`1e${exponent}`) : 10 ** exponent;

/**
 * Formatiert mit begrenzter Stellenzahl. Der Exponent wird als großes `E` geschrieben, damit er
 * beim Weiterrechnen nicht mit der Eulerschen Zahl `e` verwechselt wird.
 */
export function formatNumber(value: number, digits = RESULT_DIGITS): string {
    const rounded = Number(value.toPrecision(digits));
    return String(rounded === 0 ? 0 : rounded).replace('e', 'E');
}
