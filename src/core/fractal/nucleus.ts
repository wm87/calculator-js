import { Gauge } from './gauge.ts';
import { degreeOf, type Complex, type Family } from './kinds.ts';
import { bitsFor, computeOrbit, findNucleus, truePeriod, type FixedPoint } from './reference.ts';

/** Hyperbolische Komponente, angegeben durch ihr Zentrum */
export interface Component {
    readonly nucleus: FixedPoint;
    readonly period: number;
    /** Größe und Drehung gegenüber dem Hauptkörper der Menge; er selbst hat die Größe 1. */
    readonly size: Complex;
    /** Freie Kopie der Menge; sonst hängt sie als Knospe an einer größeren Komponente. */
    readonly isPrimitive: boolean;
}

const ORIGIN: FixedPoint = { re: 0n, im: 0n };

/** Größe und Form einer Komponente, gemessen an der Bahn ihres Zentrums */
function measure(
    family: Family,
    nucleus: FixedPoint,
    period: number,
    bits: number,
): Pick<Component, 'isPrimitive' | 'size'> {
    const orbit = computeOrbit(family, ORIGIN, nucleus, period, bits);
    const along = (unit: number): Gauge => {
        const gauge = new Gauge(orbit, degreeOf(family), unit);
        gauge.goTo(period);
        return gauge;
    };
    // Erst die passende Einheit macht auch die zweite Ableitung in großer Tiefe darstellbar.
    const { slopeX, slopeY } = along(1);
    const { size, isPrimitive } = along(1 / Math.hypot(slopeX, slopeY));
    return { size, isPrimitive };
}

/**
 * Komponente der Periode `period` mit Zentrum im Abstand `reach`. Ist die Periode in Wahrheit
 * kleiner, gilt die kleinere. Mindestens `fewestBits` Nachkommabits von `guess` zählen: In einem
 * winzigen Minibrot führt ein gerundeter Startpunkt zu einem fremden Zentrum.
 */
export function componentAt(
    family: Family,
    guess: FixedPoint,
    period: number,
    reach: number,
    fewestBits = 0,
): Component | null {
    let bits = Math.max(fewestBits, bitsFor(reach * 1e-4));
    let nucleus = findNucleus(family, guess, period, reach, bits);
    if (nucleus === null) return null;
    const exact = truePeriod(family, nucleus, period, bits);
    let shape = measure(family, nucleus, exact, bits);
    // Ist die Komponente viel kleiner als ein Bildpunkt, braucht ihr Zentrum mehr Stellen.
    const finest = magnitude(shape) * 1e-6;
    if (Number.isFinite(finest) && bitsFor(finest) > bits) {
        bits = bitsFor(finest);
        nucleus = findNucleus(family, nucleus, exact, reach, bits) ?? nucleus;
        shape = measure(family, nucleus, exact, bits);
    }
    return { nucleus, period: exact, ...shape };
}

export const magnitude = ({ size }: Pick<Component, 'size'>): number =>
    Math.hypot(size.re, size.im);
