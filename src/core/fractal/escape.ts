import { ESCAPE_RADIUS_SQUARED, OPEN, smoothEscape } from './codes.ts';
import type { Family } from './kinds.ts';
import { periodInMainBody } from './main-body.ts';

/** Nächster Punkt der Bahn: z ↦ f(z) + c */
export function advance(
    family: Family,
    x: number,
    y: number,
    cx: number,
    cy: number,
): readonly [x: number, y: number] {
    switch (family) {
        case 'quadratic':
            return [x * x - y * y + cx, 2 * x * y + cy];
        case 'tricorn':
            return [x * x - y * y + cx, cy - 2 * x * y];
        case 'burningShip':
            // Das Vorzeichen stellt das „Schiff“ aufrecht dar.
            return [x * x - y * y + cx, cy - 2 * Math.abs(x * y)];
        case 'cubic':
            return [x * (x * x - 3 * y * y) + cx, y * (3 * x * x - y * y) + cy];
        case 'quartic': {
            const [u, v] = [x * x - y * y, 2 * x * y];
            return [u * u - v * v + cx, 2 * u * v + cy];
        }
    }
}

/** Höchster Abstand, in dem zwei Stellen nahe 0 noch derselbe Zykluspunkt sind */
const SAME_POINT = 1e-6;

/**
 * Kleinste Periode eines Zyklus, dessen Wiederkehr nach `multiple` Schritten schon feststeht.
 *
 * Verglichen wird, wo der Zyklus 0 am nächsten kommt. In einer Kopie der Größe s der Menge zu
 * z^d + c liegen verschiedene Zykluspunkte dort rund s^(1/d) auseinander, einen Schritt später nur
 * noch rund s, bei winzigen Kopien also ununterscheidbar nah. Der Rundungsfehler eines Umlaufs ist
 * dort aber auch am größten, rund 10⁻¹⁶/s^(1 − 1/d). `SAME_POINT` liegt für alle Kopien, die ohne
 * Störungsrechnung groß zu sehen sind, zwischen beiden. Kurz nach einer Verzweigung kommen sich
 * Punkte zwar beliebig nah, solche Bahnen schließen sich aber erst lange nach der höchsten Grenze.
 */
function smallestPeriod(
    family: Family,
    x: number,
    y: number,
    cx: number,
    cy: number,
    multiple: number,
): number {
    let [u, v] = [x, y];
    let [nearX, nearY] = [x, y];
    let nearest = x * x + y * y;
    for (let step = 1; step < multiple; step += 1) {
        [u, v] = advance(family, u, v, cx, cy);
        const square = u * u + v * v;
        if (square < nearest) [nearX, nearY, nearest] = [u, v, square];
    }
    [u, v] = [nearX, nearY];
    for (let period = 1; period < multiple; period += 1) {
        [u, v] = advance(family, u, v, cx, cy);
        if (multiple % period !== 0) continue;
        if (Math.hypot(u - nearX, v - nearY) < SAME_POINT) return period;
    }
    return multiple;
}

/**
 * Bildpunkt zum Startwert (x, y) und der Konstante c, gerechnet mit 64-Bit-Gleitkommazahlen.
 * Eine wiederkehrende Bahn entkommt nie; das erspart im Inneren fast alle Iterationen.
 */
export function escapeTime(
    family: Family,
    x: number,
    y: number,
    cx: number,
    cy: number,
    limit: number,
): number {
    if (family === 'cubic' || family === 'quartic') return escapePower(family, x, y, cx, cy, limit);
    if (family === 'quadratic' && x === 0 && y === 0) {
        const period = periodInMainBody(cx, cy);
        if (period > 0) return -period;
    }
    // Vorzeichen des Produkts: +2xy, −2xy oder −2|xy|. Die Schleife bleibt damit frei von Text.
    const factor = family === 'quadratic' ? 2 : -2;
    const isFolded = family === 'burningShip';
    let referenceX = x;
    let referenceY = y;
    let checkedAt = 0;
    let checkAt = 8;
    for (let iteration = 0; iteration < limit; iteration += 1) {
        const xx = x * x;
        const yy = y * y;
        if (xx + yy > ESCAPE_RADIUS_SQUARED) return smoothEscape(iteration, xx + yy, 2);
        const product = x * y;
        y = factor * (isFolded ? Math.abs(product) : product) + cy;
        x = xx - yy + cx;
        if (x === referenceX && y === referenceY) {
            return -smallestPeriod(family, x, y, cx, cy, iteration + 1 - checkedAt);
        }
        if (iteration === checkAt) {
            checkAt *= 2;
            checkedAt = iteration + 1;
            referenceX = x;
            referenceY = y;
        }
    }
    return OPEN;
}

function escapePower(
    family: 'cubic' | 'quartic',
    x: number,
    y: number,
    cx: number,
    cy: number,
    limit: number,
): number {
    const isCubic = family === 'cubic';
    let referenceX = x;
    let referenceY = y;
    let checkedAt = 0;
    let checkAt = 8;
    for (let iteration = 0; iteration < limit; iteration += 1) {
        const xx = x * x;
        const yy = y * y;
        if (xx + yy > ESCAPE_RADIUS_SQUARED) {
            return smoothEscape(iteration, xx + yy, isCubic ? 3 : 4);
        }
        if (isCubic) {
            x = x * (xx - 3 * yy) + cx;
            y = y * (3 * xx - yy) + cy;
        } else {
            const u = xx - yy;
            const v = 2 * x * y;
            x = u * u - v * v + cx;
            y = 2 * u * v + cy;
        }
        if (x === referenceX && y === referenceY) {
            return -smallestPeriod(family, x, y, cx, cy, iteration + 1 - checkedAt);
        }
        if (iteration === checkAt) {
            checkAt *= 2;
            checkedAt = iteration + 1;
            referenceX = x;
            referenceY = y;
        }
    }
    return OPEN;
}
