import type { Viewport } from '../core/curve/sampling.ts';
import { formatNumber } from '../core/number-format.ts';

/** Zahl zum Lesen, mit echtem Minuszeichen wie in der Diskussion: −2.5E−7 */
export const writeNumber = (value: number, digits: number): string =>
    formatNumber(value, digits).replaceAll('-', '−');

/** Vielfache von π als Achsenbeschriftung: −3π/2, π, 2π */
export function formatAngle(twelfths: number): string {
    if (twelfths === 0) return '0';
    const sign = twelfths < 0 ? '−' : '';
    let [n, d] = [Math.abs(twelfths), 12];
    for (const divisor of [2, 2, 3]) {
        if (n % divisor === 0 && d % divisor === 0) [n, d] = [n / divisor, d / divisor];
    }
    return `${sign}${n === 1 ? '' : n}π${d === 1 ? '' : `/${d}`}`;
}

/** Schrittweiten in Zwölfteln von π, von π/12 bis zu ganzen Vielfachen */
const ANGLE_STEPS = [1, 2, 3, 4, 6, 12, 24, 48, 120, 240] as const;

/** Teilstriche bei Vielfachen von π; `null`, wenn der Ausschnitt dafür zu groß oder zu klein ist */
export function angleTicks(
    from: number,
    to: number,
    maximum: number,
): { readonly value: number; readonly label: string }[] | null {
    const unit = Math.PI / 12;
    const step = ANGLE_STEPS.find((candidate) => (to - from) / (candidate * unit) <= maximum);
    if (step === undefined || to - from < unit) return null;
    const first = Math.ceil(from / (step * unit) - 1e-9);
    const last = Math.floor(to / (step * unit) + 1e-9);
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => {
        const twelfths = (first + index) * step;
        return { value: twelfths * unit, label: formatAngle(twelfths) };
    });
}

/** Anteil der Achse, unter dem ein Teilstrich nur noch Rundungsrest ist */
const RESIDUE = 1e-9;

/**
 * Chart.js addiert die Schritte auf; vom Teilstrich bei 0 bleibt dabei manchmal ein Rest wie 2e-21.
 * Er hieße dann auch so, und die Achse durch 0 wäre nicht hervorgehoben.
 */
export const snapToZero = <Tick extends { readonly value: number }>(
    ticks: readonly Tick[],
    from: number,
    to: number,
): Tick[] =>
    ticks.map((tick) =>
        Math.abs(tick.value) < RESIDUE * (to - from) ? { ...tick, value: 0 } : tick,
    );

const MIN_DIGITS = 6;
/** Mehr Ziffern hat eine Gleitkommazahl nicht sicher. */
const MAX_DIGITS = 15;

/** So viele geltende Ziffern unterscheiden Zahlen der Größe `size` im Abstand `step`. */
export function digitsFor(size: number, step: number): number {
    const needed = Math.ceil(Math.log10(Math.abs(size) / step) - 1e-9) + 1;
    return Number.isFinite(needed)
        ? Math.min(Math.max(needed, MIN_DIGITS), MAX_DIGITS)
        : MIN_DIGITS;
}

/** Ziffern, mit denen sich benachbarte Werte einer aufsteigenden Reihe unterscheiden */
export function digitsOf(values: readonly number[]): number {
    const steps = values.slice(1).map((value, index) => value - (values[index] ?? value));
    return digitsFor(Math.max(...values.map(Math.abs)), Math.min(...steps));
}

/** Bruchteil des Ausschnitts, den man gerade noch ablesen kann */
const READABLE = 1e-3;

/** Beschriftet einen Punkt so genau, wie er im Ausschnitt zu sehen ist: (0.5 | 0.25) */
export function describePoint(x: number, y: number, view: Viewport): string {
    const write = (value: number, size: number): string =>
        writeNumber(value, digitsFor(value, READABLE * size));
    return `(${write(x, view.to - view.from)} | ${write(y, view.high - view.low)})`;
}
