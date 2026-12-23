import type { RealFunction } from './compile.ts';

export interface SamplePoint {
    readonly x: number;
    /** `null` unterbricht die Linie. */
    readonly y: number | null;
}

/** Sichtbarer Ausschnitt in Koordinaten der Funktion */
export interface Viewport {
    readonly from: number;
    readonly to: number;
    readonly low: number;
    readonly high: number;
}

const COARSE_POINTS = 300;
const MAX_REFINEMENTS = 7;
/** Erlaubte Abweichung der Linie von der Kurve, als Anteil der sichtbaren Höhe */
const FLATNESS = 0.0015;
const MIN_HEIGHT = 1e-12;

const quantile = (sorted: readonly number[], share: number): number =>
    sorted[Math.round(share * (sorted.length - 1))] ?? 0;

/**
 * Sichtbarer Wertebereich. Neben einem Pol sind einzelne Werte riesig; damit der Verlauf trotzdem
 * erkennbar bleibt, zählen nur die mittleren Werte. `marked` kommt in jedem Fall ins Bild.
 */
export function chooseHeight(
    values: readonly number[],
    marked: readonly number[] = [],
): { readonly low: number; readonly high: number } {
    const sorted = values.filter((value) => Number.isFinite(value)).toSorted((a, b) => a - b);
    const lowest = sorted[0] ?? 0;
    const highest = sorted.at(-1) ?? 0;
    const [low, high] = [quantile(sorted, 0.06), quantile(sorted, 0.94)];
    const spread = Math.max(high - low, MIN_HEIGHT, 0.05 * Math.abs(high));
    const visible = marked.filter(
        (value) =>
            Number.isFinite(value) && value > low - 20 * spread && value < high + 20 * spread,
    );
    if (lowest === highest && highest === 0) return { low: -1, high: 1 };
    // Die x-Achse gehört ins Bild, sonst ist die Lage der Kurve nicht einzuordnen.
    return {
        low: Math.min(0, Math.max(lowest, low - 1.2 * spread), ...visible),
        high: Math.max(0, Math.min(highest, high + 1.2 * spread), ...visible),
    };
}

/** Gleichmäßig verteilte Werte, um den sichtbaren Wertebereich zu bestimmen */
export function valuesOf(f: RealFunction, from: number, to: number, count = 400): number[] {
    return Array.from({ length: count + 1 }, (_, index) => f(from + ((to - from) * index) / count));
}

/**
 * Tastet eine Kurve dort dichter ab, wo sie gekrümmt ist. An `breaks` wird die Linie unterbrochen;
 * was weit außerhalb des Bilds liegt, wird an dessen Rand gekürzt.
 */
export function sampleCurve(
    f: RealFunction,
    { from, to, low, high }: Viewport,
    breaks: readonly number[] = [],
): SamplePoint[] {
    const height = Math.max(high - low, MIN_HEIGHT);
    const clamp = (value: number): number => Math.min(Math.max(value, low - height), high + height);
    const points: SamplePoint[] = [];
    const push = (x: number, y: number): void => {
        points.push({ x, y: Number.isNaN(y) ? null : clamp(y) });
    };

    const refine = (x0: number, y0: number, x1: number, y1: number, depth: number): void => {
        if (depth === 0) return;
        const x = (x0 + x1) / 2;
        const y = f(x);
        const isEdge = Number.isNaN(y0) !== Number.isNaN(y1);
        const isBent = Math.abs(clamp(y) - (clamp(y0) + clamp(y1)) / 2) > FLATNESS * height;
        // Bei einem Rand des Definitionsbereichs reicht die Linie bis dicht an ihn heran.
        if (!isEdge && !isBent) return;
        refine(x0, y0, x, y, depth - 1);
        push(x, y);
        refine(x, y, x1, y1, depth - 1);
    };

    const inner = breaks.filter((x) => x > from && x < to).toSorted((a, b) => a - b);
    const width = to - from;
    const gap = width * 1e-7;
    const nodes = [from, ...inner, to];
    nodes.slice(1).forEach((end, index) => {
        const start = nodes[index] ?? from;
        const a = start === from ? start : start + gap;
        const b = end === to ? end : end - gap;
        const count = Math.max(4, Math.ceil(((b - a) / width) * COARSE_POINTS));
        let [x0, y0] = [a, f(a)];
        push(x0, y0);
        for (let step = 1; step <= count; step += 1) {
            const x1 = a + ((b - a) * step) / count;
            const y1 = f(x1);
            refine(x0, y0, x1, y1, MAX_REFINEMENTS);
            push(x1, y1);
            [x0, y0] = [x1, y1];
        }
        if (end !== to) points.push({ x: end, y: null });
    });
    return points;
}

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
