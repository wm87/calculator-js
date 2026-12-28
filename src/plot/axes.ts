import type { ChartOptions, Scale } from 'chart.js';
import type { Viewport } from '../core/curve/sampling.ts';
import type { ChartColors } from '../ui/chart-colors.ts';
import { angleTicks, digitsOf, snapToZero, writeNumber } from './ticks.ts';

type Axes = NonNullable<ChartOptions<'line' | 'scatter'>['scales']>;

/** Mehr beschriftete Teilstriche passen auf Telefonen nicht nebeneinander. */
const MAX_ANGLE_TICKS = 10;

type LabelTick = (
    value: number | string,
    index: number,
    ticks: readonly { readonly value: number }[],
) => string;

/** So viele Ziffern, dass benachbarte Teilstriche verschieden heißen */
const labelValue: LabelTick = (value, _, marks) =>
    writeNumber(Number(value), digitsOf(marks.map((mark) => mark.value)));

/** Aussehen beider Achsen; die Linie durch 0 ist hervorgehoben. */
function styleOf(colors: ChartColors) {
    interface Line {
        readonly tick: { readonly value: number } | undefined;
    }
    return {
        ticks: { color: colors.text, font: { size: 10, weight: 600 }, includeBounds: false },
        grid: {
            color: ({ tick }: Line) => (tick?.value === 0 ? colors.axis : colors.grid),
            lineWidth: ({ tick }: Line) => (tick?.value === 0 ? 1.4 : 1),
        },
        border: { color: colors.axis },
    } as const;
}

/**
 * Achsen für den Ausschnitt. `usesAngles` sagt vor jeder Beschriftung, ob x in Vielfachen von π
 * geteilt werden soll; Periodisches liest sich so besser.
 */
export function createAxes(start: Viewport, colors: ChartColors, usesAngles: () => boolean): Axes {
    const { ticks, grid, border } = styleOf(colors);
    /** Beschriftung in Vielfachen von π; leer bei gewöhnlicher Teilung */
    let angleLabels: ReadonlyMap<number, string> = new Map();
    const cleanTicks = (axis: Scale): void => {
        axis.ticks = snapToZero(axis.ticks, axis.min, axis.max);
    };
    const choosePositions = (axis: Scale): void => {
        const marks = usesAngles() ? angleTicks(axis.min, axis.max, MAX_ANGLE_TICKS) : null;
        angleLabels = new Map(marks?.map(({ value, label }) => [value, label]));
        if (marks === null) cleanTicks(axis);
        else axis.ticks = marks.map(({ value }) => ({ value }));
    };
    const labelPosition: LabelTick = (value, index, marks) =>
        angleLabels.get(Number(value)) ?? labelValue(value, index, marks);
    return {
        x: {
            type: 'linear',
            min: start.from,
            max: start.to,
            ticks: { ...ticks, callback: labelPosition },
            grid,
            border,
            afterBuildTicks: choosePositions,
        },
        y: {
            type: 'linear',
            min: start.low,
            max: start.high,
            ticks: { ...ticks, callback: labelValue },
            grid,
            border,
            afterBuildTicks: cleanTicks,
        },
    };
}
