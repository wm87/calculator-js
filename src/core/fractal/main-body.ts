import { bitLength, FRACTION_BITS, toDouble } from './fixed.ts';
import type { FixedPoint } from './reference.ts';

/** Hauptkardioide und größter Kreis der Mandelbrot-Menge lassen sich ohne Iteration erkennen. */
export function periodInMainBody(cx: number, cy: number): number {
    const yy = cy * cy;
    const q = (cx - 0.25) ** 2 + yy;
    if (q * (q + cx - 0.25) <= 0.25 * yy) return 1;
    return (cx + 1) ** 2 + yy <= 0.0625 ? 2 : 0;
}

/**
 * Dieselben Ungleichungen, entwickelt um einen Punkt mit voller Tiefe: Dicht am Rand hebt sich fast
 * alles auf, deshalb steht der Wert am Punkt exakt bereit, und nur die Abweichung wird gerechnet.
 */
export interface NearMainBody {
    /** Abstand zur Spitze 1/4 in Einheiten von `scale` */
    readonly u: number;
    readonly v: number;
    /** Längeneinheit; an der Spitze unterschritten die Potenzen sonst den Gleitkommabereich. */
    readonly scale: number;
    /** Linke Seite minus rechte Seite am Punkt, bei der Kardioide geteilt durch scale² */
    readonly cardioid: number;
    readonly disc: number;
}

const ONE = 1n << BigInt(FRACTION_BITS);
/** Schranken für die Steigung der beiden Ausdrücke im Bereich |c| ≤ 4 */
const STEEPEST = 1000;

/** Liefert `null`, wenn kein Punkt im Abstand `reach` in Kardioide oder Kreis liegen kann. */
export function nearMainBody({ re, im }: FixedPoint, reach: number): NearMainBody | null {
    const [x, yy] = [re - ONE / 4n, im * im];
    const q = x * x + yy;
    const cardioid = q * (q + x * ONE) - (yy * ONE * ONE) / 4n;
    const disc = (re + ONE) ** 2n + yy - (ONE * ONE) / 16n;
    const isFar =
        toDouble(cardioid, 4 * FRACTION_BITS) > STEEPEST * reach &&
        toDouble(disc, 2 * FRACTION_BITS) > STEEPEST * reach;
    if (isFar) return null;
    const extent = Math.max(bitLength(x < 0n ? -x : x), bitLength(im < 0n ? -im : im));
    const exponent = Math.max(extent - FRACTION_BITS, Math.ceil(Math.log2(reach)));
    return {
        u: toDouble(x, FRACTION_BITS + exponent),
        v: toDouble(im, FRACTION_BITS + exponent),
        scale: 2 ** exponent,
        cardioid: toDouble(cardioid, 4 * FRACTION_BITS + 2 * exponent),
        disc: toDouble(disc, 2 * FRACTION_BITS),
    };
}

/** Periode im Abstand (dx, dy) vom Punkt der Entwicklung, 0 außerhalb beider Flächen */
export function periodNear(body: NearMainBody, dx: number, dy: number): number {
    const { u, v, scale, cardioid, disc } = body;
    const [a, b] = [dx / scale, dy / scale];
    const change = 2 * (u * a + v * b) + a * a + b * b;
    const q = u * u + v * v;
    const quartic = scale * scale * change * (2 * q + change);
    const cubic = scale * (u * change + a * (q + change));
    if (cardioid + quartic + cubic - (2 * v * b + b * b) / 4 <= 0) return 1;
    // (c + 1)² + y² mit c + 1 = u·scale + 5/4
    const shift = 2 * ((u * scale + 1.25) * dx + v * scale * dy) + dx * dx + dy * dy;
    return disc + shift <= 0 ? 2 : 0;
}
