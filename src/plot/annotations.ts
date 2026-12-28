import type { ChartArea, Plugin, Scale } from 'chart.js';
import type { ChartColors } from '../ui/chart-colors.ts';
import type { PlotScene } from './scene.ts';

/** Zeichenfläche mit den beiden Achsen */
interface Surface {
    readonly ctx: CanvasRenderingContext2D;
    readonly area: ChartArea;
    readonly x: Scale;
    readonly y: Scale;
}

const LINE_WIDTH = 1.2;
const POLE_DASH = [5, 4];
const GAP_RADIUS = 4.5;
const POINT_RADIUS = 3;

function drawVertical(
    { ctx, area, x }: Surface,
    value: number,
    color: string,
    dash: readonly number[],
): void {
    const pixel = x.getPixelForValue(value);
    ctx.setLineDash([...dash]);
    ctx.strokeStyle = color;
    ctx.lineWidth = LINE_WIDTH;
    ctx.beginPath();
    ctx.moveTo(pixel, area.top);
    ctx.lineTo(pixel, area.bottom);
    ctx.stroke();
}

function traceCircle(
    { ctx, x, y }: Surface,
    [atX, atY]: readonly [number, number],
    radius: number,
): void {
    ctx.beginPath();
    ctx.arc(x.getPixelForValue(atX), y.getPixelForValue(atY), radius, 0, 2 * Math.PI);
}

/** Pole als gestrichelte Linien, hebbare Lücken als leere Kreise */
function drawSingularities(
    surface: Surface,
    { discussions }: PlotScene,
    colors: ChartColors,
): void {
    const { ctx } = surface;
    for (const { singularities } of discussions ?? []) {
        for (const { x, kind, below } of singularities) {
            if (kind === 'pole') drawVertical(surface, x.value, colors.pole, POLE_DASH);
            if (kind !== 'gap' || below.type !== 'finite') continue;
            ctx.setLineDash([]);
            traceCircle(surface, [x.value, below.value.value], GAP_RADIUS);
            ctx.fillStyle = colors.paper;
            ctx.strokeStyle = colors.text;
            ctx.lineWidth = 1.6;
            ctx.fill();
            ctx.stroke();
        }
    }
}

/** Untersuchte Stelle: durchgezogene Linie und je Funktion ein Punkt */
function drawInspection(surface: Surface, { inspection }: PlotScene, colors: ChartColors): void {
    if (inspection === null) return;
    drawVertical(surface, inspection.x, colors.axis, []);
    for (const { y } of inspection.points) {
        if (!Number.isFinite(y)) continue;
        traceCircle(surface, [inspection.x, y], POINT_RADIUS);
        surface.ctx.fillStyle = colors.text;
        surface.ctx.fill();
    }
}

/** Zeichnet über die Kurven, was kein Datensatz ist. */
export const annotations = (
    scene: () => PlotScene,
    colors: ChartColors,
): Plugin<'line' | 'scatter'> => ({
    id: 'annotations',
    afterDatasetsDraw: ({ ctx, chartArea: area, scales }) => {
        const [x, y] = [scales['x'], scales['y']];
        if (x === undefined || y === undefined) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(area.left, area.top, area.right - area.left, area.bottom - area.top);
        ctx.clip();
        drawSingularities({ ctx, area, x, y }, scene(), colors);
        drawInspection({ ctx, area, x, y }, scene(), colors);
        ctx.restore();
    },
});
