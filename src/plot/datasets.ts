import type { Chart, ChartDataset, LegendItem } from 'chart.js';
import type { Intersection } from '../core/curve/discussion.ts';
import type { SamplePoint, Viewport } from '../core/curve/sampling.ts';
import type { ChartColors } from '../ui/chart-colors.ts';
import { linesOf, type PlotLine, type PlotScene } from './scene.ts';
import { SOLID } from './strokes.ts';
import { nameOf } from './study.ts';

export type Dataset = ChartDataset<'line' | 'scatter', SamplePoint[]>;
export type BaseChart = Chart<'line' | 'scatter', SamplePoint[]>;

type LineRole = PlotLine['role'];

/** Datensatz mit der Angabe, was er zeigt */
export interface Layer {
    readonly dataset: Dataset;
    readonly role: LineRole | 'marker';
    /** Nummer der Funktion; Punkte gehören zu allen. */
    readonly index: number;
    readonly label: string;
    /** Zeichen in der Legende */
    readonly symbol: Omit<LegendItem, 'text'>;
}

interface Point {
    readonly x: number;
    readonly y: number;
}

const MARKERS = {
    N: { color: 'zero', pointStyle: 'circle', pointRadius: 5.5, rotation: 0 },
    H: { color: 'high', pointStyle: 'triangle', pointRadius: 7, rotation: 0 },
    T: { color: 'low', pointStyle: 'triangle', pointRadius: 7, rotation: 180 },
    W: { color: 'turn', pointStyle: 'rectRot', pointRadius: 6, rotation: 0 },
    Q: { color: 'text', pointStyle: 'rect', pointRadius: 5, rotation: 0 },
} as const;

const LINE_STYLES: Readonly<
    Record<LineRole, { readonly borderWidth: number; readonly borderDash: readonly number[] }>
> = {
    asymptote: { borderWidth: 1.2, borderDash: [4, 4] },
    curve: { borderWidth: 2.4, borderDash: SOLID },
    first: { borderWidth: 1.6, borderDash: [7, 4] },
    second: { borderWidth: 1.6, borderDash: [2, 3] },
    tangent: { borderWidth: 1.2, borderDash: SOLID },
};

function markers(
    label: keyof typeof MARKERS,
    points: readonly Point[],
    colors: ChartColors,
): Layer[] {
    if (points.length === 0) return [];
    const { color, ...shape } = MARKERS[label];
    const [fillStyle, strokeStyle, lineWidth] = [colors[color], colors.paper, 1.5];
    const dataset: Dataset = {
        type: 'scatter',
        label,
        data: points.map(({ x, y }) => ({ x, y })),
        backgroundColor: fillStyle,
        borderColor: strokeStyle,
        borderWidth: lineWidth,
        ...shape,
    };
    const { pointStyle, rotation } = shape;
    const symbol = { fillStyle, strokeStyle, lineWidth, pointStyle, rotation };
    return [{ dataset, role: 'marker', index: 0, label, symbol }];
}

function specialPoints({ discussions, intersections }: PlotScene, colors: ChartColors): Layer[] {
    const all = discussions ?? [];
    const place = ({ x, y }: Intersection): Point => ({ x: x.value, y: y.value });
    const extrema = all.flatMap((discussion) => discussion.extrema);
    const zeros = all.flatMap((discussion) => discussion.zeros);
    const inflections = all.flatMap((discussion) => discussion.inflections);
    const highs = extrema.filter(({ kind }) => kind === 'maximum');
    const lows = extrema.filter(({ kind }) => kind === 'minimum');
    return [
        ...markers('Q', intersections.map(place), colors),
        ...markers(
            'N',
            zeros.map(({ x }) => ({ x: x.value, y: 0 })),
            colors,
        ),
        ...markers('H', highs.map(place), colors),
        ...markers('T', lows.map(place), colors),
        ...markers('W', inflections.map(place), colors),
    ];
}

function labelOf({ role, index }: PlotLine, { functions }: PlotScene): string {
    const name = nameOf(index, functions.length);
    switch (role) {
        case 'curve':
            return `${name}(x) = ${functions[index]?.source ?? ''}`;
        case 'first':
            return `${name}′`;
        case 'second':
            return `${name}″`;
        case 'tangent':
            return `Tangente ${name}`;
        case 'asymptote':
            return 'Asymptote';
    }
}

function colorOf({ role, index }: PlotLine, { axis, series, text }: ChartColors): string {
    if (role === 'asymptote') return axis;
    return role === 'tangent' ? text : (series[index % series.length] ?? text);
}

function lineLayer(line: PlotLine, scene: PlotScene, colors: ChartColors): Layer {
    const { role, index, points } = line;
    const { borderWidth, borderDash } = LINE_STYLES[role];
    const [label, color] = [labelOf(line, scene), colorOf(line, colors)];
    const dataset: Dataset = {
        type: 'line',
        label,
        data: [...points],
        borderColor: color,
        // Füllt den Punkt unter dem Zeiger und das Kästchen in der Sprechblase.
        backgroundColor: color,
        borderWidth,
        borderDash: [...borderDash],
        // Spitze Ecken ragten bei schnellen Schwingungen weit über die Kurve hinaus.
        borderJoinStyle: 'round',
        pointRadius: 0,
        pointStyle: 'line',
        parsing: false,
    };
    const symbol: Layer['symbol'] = {
        strokeStyle: color,
        lineWidth: borderWidth,
        lineDash: [...borderDash],
        pointStyle: 'line',
    };
    return { dataset, role, index, label, symbol };
}

/** Alles, was im Ausschnitt zu sehen ist; Marker zuerst: Chart.js zeichnet frühere über spätere. */
export const layersOf = (
    scene: PlotScene,
    view: Viewport,
    isMoving: boolean,
    colors: ChartColors,
): Layer[] => [
    ...specialPoints(scene, colors),
    ...linesOf(scene, view, isMoving).map((line) => lineLayer(line, scene, colors)),
];
