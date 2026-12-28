import type { Complex } from './kinds.ts';
import type { Orbit } from './reference.ts';

/**
 * Größter Formwert einer freien Kopie, je nach Grad. Bei der ganzen Menge ist er 0, bei allen
 * freien Kopien bis Periode 6 höchstens 0.2, 0.6 und 1.1, bei Knospen mindestens 0.9, 1.4 und 1.5.
 */
const largestFree = (degree: number): number => (degree === 2 ? 0.5 : degree === 3 ? 1 : 1.3);

/** Ist |z| größer, entkommt die Bahn; ein Zentrum kann in der Nähe dann nicht mehr liegen. */
export const MAX_HEIGHT = 4;

/** Vorzeitige Halte: auch immer dann, wenn |z| höchstens |dz/dc|·unit ist */
export interface Halts {
    /** |z| liegt darunter. */
    readonly below: number;
    /** |dz/dc|·unit liegt darüber. */
    readonly above: number;
}

/**
 * Folgt der Bahn von 0 für eine Konstante c nahe der einer Referenz und misst dabei eine Komponente
 * der Periode n. Nahe 0 ist f^n fast die Abbildung z ↦ L·z^d + z_n(c). Aus L und den Ableitungen
 * von z_n nach c folgen Größe und Form.
 *
 * Nach dem Anlegen steht das Messgerät bei z₁.
 */
export class Gauge {
    readonly #orbit: Orbit;
    readonly #degree: number;
    readonly #unit: number;
    /** Abstand der Konstante von der der Referenz */
    readonly #cx: number;
    readonly #cy: number;
    #step = 1;
    /** Stelle in der Referenz und Abweichung von ihr */
    #index = 1;
    #offsetX: number;
    #offsetY: number;
    #x: number;
    #y: number;
    /** dz/dc in Einheiten von `unit`, damit auch in großer Tiefe nichts überläuft */
    #dx: number;
    #dy = 0;
    /** d²z/dc² */
    #ex = 0;
    #ey = 0;
    /** L, die Ableitung nach z₁ */
    #lx = 1;
    #ly = 0;
    /** 1 + 1/L₂ + 1/L₃ + … */
    #bx = 1;
    #by = 0;
    /** Logarithmische Ableitung von L nach c */
    #tx = 0;
    #ty = 0;

    constructor(orbit: Orbit, degree: number, unit = 1, cx = 0, cy = 0) {
        this.#orbit = orbit;
        this.#degree = degree;
        this.#unit = unit;
        this.#cx = cx;
        this.#cy = cy;
        this.#offsetX = cx;
        this.#offsetY = cy;
        this.#x = (orbit.points[2] ?? 0) + cx;
        this.#y = (orbit.points[3] ?? 0) + cy;
        this.#dx = unit;
    }

    /** Das Messgerät steht bei z_step. */
    get step(): number {
        return this.#step;
    }

    get x(): number {
        return this.#x;
    }

    get y(): number {
        return this.#y;
    }

    /** Realteil von dz/dc · unit */
    get slopeX(): number {
        return this.#dx;
    }

    /** Imaginärteil von dz/dc · unit */
    get slopeY(): number {
        return this.#dy;
    }

    /** |d²z/dc²| · unit² */
    get curvature(): number {
        return Math.hypot(this.#ex, this.#ey);
    }

    /**
     * Geht mindestens einen Schritt weiter und höchstens bis z_end. `false`, wenn die Bahn schon
     * vorher endet: Sie ist zu weit draußen, oder die Referenz reicht nicht weiter.
     *
     * Hier steckt fast die ganze Rechenzeit der Suche. Deshalb steht alles in einer Schleife und in
     * lokalen Variablen; über Methoden je Schritt dauert es viermal so lang.
     */
    advance(end: number, halts: Halts | null = null): boolean {
        const { points, last, cycle, isEscaped, isStopped } = this.#orbit;
        const degree = this.#degree;
        const unit = this.#unit;
        const [cx, cy] = [this.#cx, this.#cy];
        const closest = halts === null ? 0 : 1;
        const lowest = halts === null ? 0 : halts.below ** 2;
        const steepest = halts === null ? Infinity : halts.above ** 2;
        const farthest = MAX_HEIGHT ** 2;
        const bend = degree * (degree - 1);
        let [step, index] = [this.#step, this.#index];
        let [offsetX, offsetY] = [this.#offsetX, this.#offsetY];
        let [x, y] = [this.#x, this.#y];
        let [dx, dy] = [this.#dx, this.#dy];
        let [ex, ey] = [this.#ex, this.#ey];
        let [lx, ly] = [this.#lx, this.#ly];
        let [bx, by] = [this.#bx, this.#by];
        let [tx, ty] = [this.#tx, this.#ty];
        let radius = x * x + y * y;
        let isKnown = radius <= farthest;
        while (isKnown) {
            const isCloser = radius < offsetX * offsetX + offsetY * offsetY;
            if (isCloser || index === last) {
                if (!isCloser && cycle !== null) index -= cycle.period;
                else if (!isCloser && !isEscaped && !isStopped) {
                    isKnown = false;
                    break;
                } else {
                    index = 0;
                    offsetX = x;
                    offsetY = y;
                }
            }
            // z^(d−2)
            let qx = 1;
            let qy = 0;
            if (degree === 3) {
                qx = x;
                qy = y;
            } else if (degree === 4) {
                qx = x * x - y * y;
                qy = 2 * x * y;
            }
            // f′(z) = d·z^(d−1)
            const fx = degree * (qx * x - qy * y);
            const fy = degree * (qx * y + qy * x);
            const share = (degree - 1) / radius;
            tx += (dx * x + dy * y) * share;
            ty += (dy * x - dx * y) * share;
            // f″(z)·(z′)² + f′(z)·z″
            const sx = dx * dx - dy * dy;
            const sy = 2 * dx * dy;
            const nextEx = bend * (qx * sx - qy * sy) + fx * ex - fy * ey;
            ey = bend * (qx * sy + qy * sx) + fx * ey + fy * ex;
            ex = nextEx;
            const nextDx = fx * dx - fy * dy + unit;
            dy = fx * dy + fy * dx;
            dx = nextDx;
            const nextLx = fx * lx - fy * ly;
            ly = fx * ly + fy * lx;
            lx = nextLx;
            const inverse = 1 / (lx * lx + ly * ly);
            bx += lx * inverse;
            by -= ly * inverse;
            // (f(z₀ + δ) − f(z₀)) / δ für den Punkt z₀ der Referenz
            const zx = points[2 * index] ?? 0;
            const zy = points[2 * index + 1] ?? 0;
            let gx = 2 * zx + offsetX;
            let gy = 2 * zy + offsetY;
            if (degree === 3) {
                gx = 3 * (zx * x - zy * y) + offsetX * offsetX - offsetY * offsetY;
                gy = 3 * (zx * y + zy * x) + 2 * offsetX * offsetY;
            } else if (degree === 4) {
                const rx = qx + zx * zx - zy * zy;
                const ry = qy + 2 * zx * zy;
                const nextGx = gx * rx - gy * ry;
                gy = gx * ry + gy * rx;
                gx = nextGx;
            }
            const nextOffset = gx * offsetX - gy * offsetY + cx;
            offsetY = gx * offsetY + gy * offsetX + cy;
            offsetX = nextOffset;
            index += 1;
            step += 1;
            x = (points[2 * index] ?? 0) + offsetX;
            y = (points[2 * index + 1] ?? 0) + offsetY;
            radius = x * x + y * y;
            const slope = dx * dx + dy * dy;
            if (
                step >= end ||
                radius <= closest * slope ||
                radius < lowest ||
                slope > steepest ||
                radius > farthest
            ) {
                break;
            }
        }
        [this.#step, this.#index] = [step, index];
        [this.#offsetX, this.#offsetY] = [offsetX, offsetY];
        [this.#x, this.#y] = [x, y];
        [this.#dx, this.#dy] = [dx, dy];
        [this.#ex, this.#ey] = [ex, ey];
        [this.#lx, this.#ly] = [lx, ly];
        [this.#bx, this.#by] = [bx, by];
        [this.#tx, this.#ty] = [tx, ty];
        return isKnown;
    }

    /** Geht bis z_end. `false`, wenn die Bahn vorher endet. */
    goTo(end: number): boolean {
        while (this.#step < end) if (!this.advance(end)) return false;
        return true;
    }

    /** Größe und Drehung gegenüber der ganzen Menge; die Hauptkardioide hat die Größe 1. */
    get size(): Complex {
        const degree = this.#degree;
        const [lx, ly, bx, by] = [this.#lx, this.#ly, this.#bx, this.#by];
        if (degree > 2) {
            const re = 1 / (Math.hypot(bx, by) * Math.hypot(lx, ly) ** (degree / (degree - 1)));
            return { re, im: 0 };
        }
        // 1/(β·L²), der Reihe nach geteilt, damit nichts überläuft
        const [ux, uy] = divide(1, 0, lx, ly);
        const [vx, vy] = divide(ux, uy, lx, ly);
        const [re, im] = divide(vx, vy, bx, by);
        return { re, im };
    }

    /**
     * Eine freie Kopie hat die Form der ganzen Menge: z_n hängt linear von c ab, und L ist
     * konstant. Knospen, die an einer größeren Komponente hängen, weichen davon stark ab.
     */
    get isPrimitive(): boolean {
        const [dx, dy] = [this.#dx, this.#dy];
        const [ratioX, ratioY] = divide(this.#ex, this.#ey, dx, dy);
        const half = (this.#degree - 1) / 2;
        const change = Math.hypot(half * ratioX + this.#tx, half * ratioY + this.#ty);
        const scale = Math.hypot(this.#lx, this.#ly) ** (1 / (this.#degree - 1));
        return change < largestFree(this.#degree) * scale * Math.hypot(dx, dy);
    }
}

function divide(ax: number, ay: number, bx: number, by: number): readonly [number, number] {
    const size = Math.hypot(bx, by);
    const [ux, uy] = [bx / size, by / size];
    return [(ax * ux + ay * uy) / size, (ay * ux - ax * uy) / size];
}
