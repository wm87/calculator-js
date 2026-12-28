import { toSuperscript } from '../exact/decimal.ts';

/**
 * Exponenten der sieben SI-Basisgrößen und der Datenmenge. Winkel sind im SI dimensionslos.
 * Die Reihenfolge bestimmt auch, wie Einheiten geschrieben werden: kg·m²·s⁻².
 */
const BASE_QUANTITIES = [
    { symbol: 'M', unit: 'kg' },
    { symbol: 'L', unit: 'm' },
    { symbol: 'T', unit: 's' },
    { symbol: 'I', unit: 'A' },
    { symbol: 'Θ', unit: 'K' },
    { symbol: 'N', unit: 'mol' },
    { symbol: 'J', unit: 'cd' },
    { symbol: 'D', unit: 'bit' },
] as const;

export type Dimension = readonly number[];

/** Plätze von Zeit und Lichtstärke in der Dimension */
export const TIME = 2;
export const LIGHT = 6;

export const DIMENSIONLESS: Dimension = BASE_QUANTITIES.map(() => 0);

/** Baut eine Dimension aus Exponenten in der Reihenfolge M, L, T, I, Θ, N, J, D. */
export function dimension(...exponents: readonly number[]): Dimension {
    return BASE_QUANTITIES.map((_, index) => exponents[index] ?? 0);
}

/** a · bⁿ */
export function combine(a: Dimension, b: Dimension, exponent = 1): Dimension {
    return a.map((value, index) => value + (b[index] ?? 0) * exponent);
}

export function isSameDimension(a: Dimension, b: Dimension): boolean {
    return a.every((value, index) => value === b[index]);
}

/** Sind die Größen Kehrwerte voneinander, wie Verbrauch und Reichweite? */
export function isReciprocal(a: Dimension, b: Dimension): boolean {
    return !isSameDimension(a, b) && a.every((value, index) => value + (b[index] ?? 0) === 0);
}

/** Nur eine Potenz der Zeit, wie bei Drehzahl, Frequenz und Winkelgeschwindigkeit */
export function isPureTime(exponents: Dimension): boolean {
    return exponents.every((exponent, index) => (index === TIME) === (exponent !== 0));
}

function write(exponents: Dimension, key: 'symbol' | 'unit'): string {
    const factors = BASE_QUANTITIES.flatMap((quantity, index) => {
        const exponent = exponents[index] ?? 0;
        if (exponent === 0) return [];
        return [`${quantity[key]}${exponent === 1 ? '' : toSuperscript(exponent)}`];
    });
    return factors.length === 0 ? '1' : factors.join('·');
}

/** Dimension in der üblichen Schreibweise: M·L²·T⁻² */
export function writeDimension(exponents: Dimension): string {
    return write(exponents, 'symbol');
}

/** Dieselbe Größe in Basiseinheiten: kg·m²·s⁻² */
export function writeBaseUnits(exponents: Dimension): string {
    return write(exponents, 'unit');
}
