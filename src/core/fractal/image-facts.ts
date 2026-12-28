import { formatNumber } from '../number-format.ts';
import { degreeOf, FRACTALS } from './kinds.ts';
import type { Choice } from './limit.ts';
import { pixelSize, type Size } from './region.ts';
import type { Scene } from './scene.ts';
import { estimateArea, measureImage, type ImageStatistics } from './statistics.ts';

/** Was über die Berechnung eines fertigen Bildes zu sagen ist */
export interface RunReport extends Pick<Choice, 'gain' | 'triedLimit'> {
    /** Iterationsgrenze des Bildes; `triedLimit` liegt darüber, wenn mehr sich nicht gelohnt hat. */
    readonly limit: number;
    readonly duration: number;
    readonly samples: number;
    readonly reference: { readonly bits: number; readonly length: number } | null;
}

export type Fact = readonly [label: string, value: string];

/** Auf größeren Ausschnitten ist die Fläche der Menge eine sinnvolle Angabe. */
const MIN_AREA_SPAN = 1e-3;
/** So viele Perioden werden einzeln genannt. */
const SHOWN_PERIODS = 4;

export const percent = (share: number): string => `${formatNumber(100 * share, 3)} %`;
const write = (value: number, digits: number): string =>
    formatNumber(value, digits).replaceAll('-', '−');

function describeLimit({ limit, triedLimit, gain }: RunReport): string {
    if (triedLimit <= limit) return String(limit);
    const effect = gain > 0 ? `nur ${percent(gain)} der Punkte mehr` : 'nichts';
    return `${limit}; auch ${triedLimit} Schritte entscheiden in der Vorschau ${effect}`;
}

function describePeriods(periods: ImageStatistics['periods']): string {
    const decided = periods.reduce((sum, [, count]) => sum + count, 0);
    const most = periods
        .slice(0, SHOWN_PERIODS)
        .map(([period, count]) => `${period} (${percent(count / decided)})`);
    const rest = periods.length - most.length;
    return most.join(', ') + (rest > 0 ? ` und ${rest} weitere` : '');
}

/** Gemessenes: Anteile, Fläche, Perioden, Rand und Fluchtzeiten */
function describeValues(values: Float64Array, { fractal, region }: Scene, size: Size): Fact[] {
    const { family, plane } = FRACTALS[fractal];
    const statistics = measureImage(values, size, degreeOf(family));
    const { inside, open, escaped, minimum, maximum, periods, dimension } = statistics;
    const facts: Fact[] = [
        ['Entkommen', percent(escaped)],
        ['In der Menge', percent(inside)],
    ];
    if (open > 0) facts.push(['Unentschieden', percent(open)]);
    if (plane === 'parameter' && region.span > MIN_AREA_SPAN && inside > 0) {
        const picture = size.width * size.height * pixelSize(region, size) ** 2;
        const { value, digits, isUpperBound } = estimateArea(statistics, picture);
        const sign = isUpperBound ? 'höchstens ≈' : '≈';
        facts.push(['Fläche im Bild', `${sign} ${write(value, digits)}`]);
    }
    if (periods.length > 0) facts.push(['Perioden', describePeriods(periods)]);
    if (dimension !== null) {
        // Für die Mandelbrot-Menge ist der wahre Wert bewiesen, kein Bild kommt ihm nahe.
        const limit = fractal === 'mandelbrot' ? ', in unendlicher Tiefe 2' : '';
        facts.push(['Boxdimension bei dieser Auflösung', `≈ ${write(dimension, 2)}${limit}`]);
    }
    if (minimum !== null && maximum !== null) {
        facts.push(['Fluchtzeiten', `${write(minimum, 5)} bis ${write(maximum, 5)}`]);
    }
    return facts;
}

/** Alles, was der Reiter „Daten“ über ein fertiges Bild sagt */
export function describeImage(
    values: Float64Array,
    scene: Scene,
    size: Size,
    report: RunReport,
): Fact[] {
    const { width, height } = size;
    const { reference, samples, duration } = report;
    const points = samples === 1 ? 'Messpunkt' : 'Messpunkte';
    return [
        ['Bildhöhe', write((scene.region.span * height) / Math.min(width, height), 4)],
        ...describeValues(values, scene, size),
        ['Iterationsgrenze', describeLimit(report)],
        [
            'Verfahren',
            reference === null
                ? '64-Bit-Gleitkommazahlen'
                : `Störungsrechnung um eine Bahn mit ${reference.length} Schritten in ${reference.bits} Bit`,
        ],
        [
            'Aufwand',
            `${width} × ${height} Bildpunkte, je ${samples} ${points}, ${write(duration / 1000, 2)} s`,
        ],
    ];
}
