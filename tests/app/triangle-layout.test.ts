import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Side } from '../../src/core/trigonometry/triangle.ts';
import {
    boxOf,
    HEIGHT,
    layoutTriangle,
    overlapOf,
    WIDTH,
    type Corner,
    type Label,
    type TriangleLayout,
} from '../../src/trigonometry/triangle-layout.ts';

type Lengths = Readonly<Record<Side, number>>;

const round = (value: number): string => String(Number(value.toPrecision(4)));

/** Ordnet das Dreieck wie die Ansicht an; `null`, wenn die Seiten keines ergeben. */
function layoutOf({ a, b, c }: Lengths): TriangleLayout | null {
    const cosine = (b * b + c * c - a * a) / (2 * b * c);
    if (!(Math.abs(cosine) < 1)) return null;
    const contents = { a: `a = ${round(a)}`, b: `b ≈ ${round(b)}`, c: `c = ${round(c)}` };
    return layoutTriangle({ a, b, c }, Math.acos(cosine), contents);
}

/** Beschriftungen, die aus dem Bild ragen oder eine andere überdecken */
function conflictsOf({ vertices, measures }: TriangleLayout): string[] {
    const labels = [...vertices, ...measures].map((label) => ({ label, box: boxOf(label) }));
    return labels.flatMap(({ label, box }, index) => {
        const isInside =
            Math.min(box.left, box.top) >= 0 && box.right <= WIDTH && box.bottom <= HEIGHT;
        const covered = labels.slice(index + 1).filter((other) => overlapOf(box, other.box) > 0);
        return [
            ...(isInside ? [] : [`${label.content} ragt heraus`]),
            ...covered.map((other) => `${label.content} auf ${other.label.content}`),
        ];
    });
}

const distance = (from: Corner, to: Corner, { corners }: TriangleLayout): number =>
    Math.hypot(corners[from].x - corners[to].x, corners[from].y - corners[to].y);

/** Zwei Eckennamen, die vertauscht näher an ihren Ecken stünden, liest man falsch. */
function mistakesOf({ corners, vertices }: TriangleLayout): string[] {
    const wayTo = (corner: Corner, { x, y }: Label): number =>
        Math.hypot(x - corners[corner].x, y - 4 - corners[corner].y);
    return vertices.flatMap((label, index) =>
        vertices.slice(index + 1).flatMap((other) => {
            const [own, foreign] = [label.content as Corner, other.content as Corner];
            const isSwapped =
                wayTo(own, label) + wayTo(foreign, other) >
                wayTo(own, other) + wayTo(foreign, label) + 1e-9;
            return isSwapped ? [`${own} und ${foreign} vertauscht`] : [];
        }),
    );
}

describe('Anordnung der Dreieckszeichnung', () => {
    it.each<readonly [a: number, b: number, c: number]>([
        [3, 4, 5],
        [8, 9, 2],
        [10, 10, 1],
        [100, 99, 3],
        // Dieselben schmalen Formen mit der kurzen Seite an anderer Stelle
        [1, 9.5, 10],
        [10, 1, 10],
        [0.01, 10, 10],
        // Flache Dreiecke
        [5, 5, 9.99],
        [1, 9.01, 10],
        [60, 53, 8],
        [69, 3.2, 66],
        // Zwei Namen an der kurzen Seite, die sich leicht vertauschen
        [42, 1, 42],
        // Erst wenn ein Maß seinen ersten Platz wieder räumt, passen alle Namen.
        [0.9375, 0.8626, 1.8],
        [0.27, 0.1418, 0.1283],
    ])('beschriftet %d, %d, %d eindeutig und ohne Überdeckung', (a, b, c) => {
        const layout = layoutOf({ a, b, c });
        if (layout === null) throw new Error('kein Dreieck');
        expect([...conflictsOf(layout), ...mistakesOf(layout)]).toEqual([]);
    });

    it('beschriftet jede Form lesbar und hält die Winkelbögen im Dreieck', async () => {
        const side = fc.double({ min: 0.02, max: 1, noNaN: true });
        await fc.assert(
            fc.property(side, side, side, (a, b, c) => {
                const layout = layoutOf({ a, b, c });
                fc.pre(layout !== null);
                const { A, B, C } = layout.corners;
                const twiceArea = Math.abs((B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x));
                expect([...conflictsOf(layout), ...mistakesOf(layout)]).toEqual([]);
                for (const [corner, first, second] of [
                    ['A', 'B', 'C'],
                    ['B', 'A', 'C'],
                    ['C', 'A', 'B'],
                ] as const) {
                    const [left, right, base] = [
                        distance(corner, first, layout),
                        distance(corner, second, layout),
                        distance(first, second, layout),
                    ];
                    // Liegt der Fußpunkt außerhalb der Gegenseite, ist die kürzere Seite der Abstand.
                    const isInside = Math.abs(left * left - right * right) < base * base;
                    const room = isInside ? twiceArea / base : Math.min(left, right);
                    expect(layout.arcs[corner]).toBeLessThan(room + 1e-6);
                    expect(layout.arcs[corner]).toBeLessThanOrEqual(0.4 * Math.min(left, right));
                }
            }),
            { numRuns: 300 },
        );
    });

    it('verträgt Seiten am Rand des Zahlenbereichs', () => {
        const contents = { a: 'a = 1·10³⁰⁰', b: 'b = 1·10³⁰⁰', c: 'c = 1·10³⁰⁰' };
        for (const length of [1e300, 1e-300]) {
            const layout = layoutTriangle(
                { a: length, b: length, c: length },
                Math.PI / 3,
                contents,
            );
            expect(conflictsOf(layout)).toEqual([]);
            expect(distance('A', 'B', layout)).toBeCloseTo(distance('A', 'C', layout), 6);
        }
    });
});
