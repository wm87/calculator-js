import type { AngleUnit } from '../core/expression/evaluator.ts';
import { toRadians } from '../core/expression/math-functions.ts';
import { formatNumber } from '../core/number-format.ts';
import type { Triangle } from '../core/trigonometry/triangle.ts';
import { svg } from '../ui/svg.ts';

const WIDTH = 360;
const HEIGHT = 164;
/** Rand für die Beschriftung; seitlich stehen ganze Maße wie „b = 9.928“. */
const PADDING = { x: 72, y: 27 } as const;
const ARC_RADIUS = 20;
const RIGHT_ANGLE = Math.PI / 2;

interface Point {
    readonly x: number;
    readonly y: number;
}

const towards = (from: Point, to: Point, distance: number): Point => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return {
        x: from.x + ((to.x - from.x) / length) * distance,
        y: from.y + ((to.y - from.y) / length) * distance,
    };
};
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const write = ({ x, y }: Point): string => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** Bogen am Eckpunkt, beim rechten Winkel wie üblich mit einem Quadrat */
function angleMark(vertex: Point, first: Point, second: Point, angle: number): SVGPathElement {
    const [a, b] = [towards(vertex, first, ARC_RADIUS), towards(vertex, second, ARC_RADIUS)];
    if (Math.abs(angle - RIGHT_ANGLE) < 1e-9) {
        const [p, q] = [towards(vertex, first, 12), towards(vertex, second, 12)];
        const corner = { x: p.x + q.x - vertex.x, y: p.y + q.y - vertex.y };
        return svg('path', {
            class: 'triangle-angle',
            d: `M${write(p)}L${write(corner)}L${write(q)}`,
        });
    }
    const turn = (a.x - vertex.x) * (b.y - vertex.y) - (a.y - vertex.y) * (b.x - vertex.x);
    return svg('path', {
        class: 'triangle-angle',
        d: `M${write(a)}A${ARC_RADIUS} ${ARC_RADIUS} 0 0 ${turn > 0 ? 1 : 0} ${write(b)}`,
    });
}

/** Maßstäbliche Zeichnung: c liegt unten, C oben. */
export function drawTriangle({ sides, angles }: Triangle, unit: AngleUnit): SVGSVGElement {
    const [alpha, beta, gamma] = [angles.α, angles.β, angles.γ].map(({ value }) =>
        toRadians(value, unit),
    );
    const [b, c] = [sides.b.value, sides.c.value];
    const raw: Readonly<Record<'A' | 'B' | 'C', Point>> = {
        A: { x: 0, y: 0 },
        B: { x: c, y: 0 },
        C: { x: b * Math.cos(alpha ?? 0), y: -b * Math.sin(alpha ?? 0) },
    };
    const left = Math.min(0, raw.C.x);
    const [spanX, spanY] = [Math.max(c, raw.C.x) - left, -raw.C.y];
    const scale = Math.min((WIDTH - 2 * PADDING.x) / spanX, (HEIGHT - 2 * PADDING.y) / spanY);
    const offset = {
        x: (WIDTH - spanX * scale) / 2 - left * scale,
        y: (HEIGHT + spanY * scale) / 2,
    };
    const place = ({ x, y }: Point): Point => ({
        x: offset.x + x * scale,
        y: offset.y + y * scale,
    });
    const [A, B, C] = [place(raw.A), place(raw.B), place(raw.C)];
    const center = { x: (A.x + B.x + C.x) / 3, y: (A.y + B.y + C.y) / 3 };

    const outward = (point: Point, distance: number): Point => towards(point, center, -distance);
    const vertex = (point: Point, name: string): SVGTextElement => {
        const { x, y } = outward(point, 14);
        return svg(
            'text',
            { class: 'triangle-vertex', x, y: y + 4, 'text-anchor': 'middle' },
            name,
        );
    };
    /** Maß neben der Seite, auf der dem Dreieck abgewandten Seite */
    const measure = (from: Point, to: Point, content: string): SVGTextElement => {
        const { x, y } = middle(from, to);
        const length = Math.hypot(to.x - from.x, to.y - from.y);
        const normal = { x: (to.y - from.y) / length, y: (from.x - to.x) / length };
        const isInward = normal.x * (center.x - x) + normal.y * (center.y - y) > 0;
        const [dx, dy] = isInward ? [-normal.x, -normal.y] : [normal.x, normal.y];
        const anchor = dx > 0.3 ? 'start' : dx < -0.3 ? 'end' : 'middle';
        return svg(
            'text',
            { class: 'triangle-side', x: x + dx * 8, y: y + dy * 14 + 4, 'text-anchor': anchor },
            content,
        );
    };
    const format = (value: number): string => formatNumber(value, 4);
    const description = `Dreieck mit a = ${format(sides.a.value)}, b = ${format(b)}, c = ${format(c)}`;
    return svg(
        'svg',
        {
            class: 'triangle-figure',
            viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
            role: 'img',
            'aria-label': description,
        },
        svg('path', { class: 'triangle-shape', d: `M${write(A)}L${write(B)}L${write(C)}Z` }),
        angleMark(A, B, C, alpha ?? 0),
        angleMark(B, C, A, beta ?? 0),
        angleMark(C, A, B, gamma ?? 0),
        vertex(A, 'A'),
        vertex(B, 'B'),
        vertex(C, 'C'),
        measure(B, C, `a = ${format(sides.a.value)}`),
        measure(A, C, `b = ${format(b)}`),
        measure(A, B, `c = ${format(c)}`),
    );
}
