import { toRational, type Value } from '../core/calculus/value.ts';
import { displayRational, isExactWith } from '../core/exact/decimal.ts';
import { fromNumber } from '../core/exact/rational.ts';
import type { AngleUnit } from '../core/expression/evaluator.ts';
import { toRadians } from '../core/expression/math-functions.ts';
import type { Side, Triangle } from '../core/trigonometry/triangle.ts';
import { svg } from '../ui/svg.ts';
import {
    HEIGHT,
    layoutTriangle,
    towards,
    WIDTH,
    type Label,
    type Point,
} from './triangle-layout.ts';

/** Vier Ziffern genügen in der Zeichnung; alle zwölf stehen daneben. */
const LABEL_DIGITS = 4;
/** Das Quadrat des rechten Winkels ist kleiner als ein Bogen am selben Platz. */
const SQUARE_SHARE = 0.6;

const write = ({ x, y }: Point): string => `${x.toFixed(1)} ${y.toFixed(1)}`;

function labelOf(name: Side, side: Value): string {
    const exact = toRational(side);
    const relation = exact !== null && isExactWith(exact, LABEL_DIGITS) ? '=' : '≈';
    return `${name} ${relation} ${displayRational(exact ?? fromNumber(side.value), LABEL_DIGITS)}`;
}

/** Bogen am Eckpunkt, beim rechten Winkel wie üblich mit einem Quadrat */
function angleMark(
    vertex: Point,
    [first, second]: readonly [Point, Point],
    radius: number,
    isRight: boolean,
): SVGPathElement {
    const size = isRight ? radius * SQUARE_SHARE : radius;
    const [a, b] = [towards(vertex, first, size), towards(vertex, second, size)];
    if (isRight) {
        const corner = { x: a.x + b.x - vertex.x, y: a.y + b.y - vertex.y };
        return svg('path', {
            class: 'triangle-angle',
            d: `M${write(a)}L${write(corner)}L${write(b)}`,
        });
    }
    const turn = (a.x - vertex.x) * (b.y - vertex.y) - (a.y - vertex.y) * (b.x - vertex.x);
    const arc = `${size.toFixed(1)} ${size.toFixed(1)} 0 0 ${turn > 0 ? 1 : 0}`;
    return svg('path', { class: 'triangle-angle', d: `M${write(a)}A${arc} ${write(b)}` });
}

const writeLabel = (className: string, { content, x, y, anchor }: Label): SVGTextElement =>
    svg('text', { class: className, x, y, 'text-anchor': anchor }, content);

/** Maßstäbliche Zeichnung: c liegt unten, C oben. */
export function drawTriangle(
    { sides, angles, rightAngle }: Triangle,
    unit: AngleUnit,
): SVGSVGElement {
    const contents = {
        a: labelOf('a', sides.a),
        b: labelOf('b', sides.b),
        c: labelOf('c', sides.c),
    };
    const { corners, vertices, measures, arcs } = layoutTriangle(
        { a: sides.a.value, b: sides.b.value, c: sides.c.value },
        toRadians(angles.α.value, unit),
        contents,
    );
    const { A, B, C } = corners;
    return svg(
        'svg',
        {
            class: 'triangle-figure',
            viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
            role: 'img',
            'aria-label': `Dreieck mit ${contents.a}, ${contents.b}, ${contents.c}`,
        },
        svg('path', { class: 'triangle-shape', d: `M${write(A)}L${write(B)}L${write(C)}Z` }),
        angleMark(A, [B, C], arcs.A, rightAngle === 'α'),
        angleMark(B, [C, A], arcs.B, rightAngle === 'β'),
        angleMark(C, [A, B], arcs.C, rightAngle === 'γ'),
        ...vertices.map((label) => writeLabel('triangle-vertex', label)),
        ...measures.map((label) => writeLabel('triangle-side', label)),
    );
}
