import { describe, expect, it } from 'vitest';
import { createUnitCircle } from '../../src/trigonometry/unit-circle.ts';

const circle = createUnitCircle(() => undefined);
const { element } = circle;

const find = (selector: string): Element => {
    const found = element.querySelector(selector);
    if (found === null) throw new Error(`fehlt im Kreis: ${selector}`);
    return found;
};
const attribute = (target: Element, name: string): number => Number(target.getAttribute(name));

/** Breite eines Zeichens und Höhe über der Grundlinie, beides eher knapp geschätzt */
const [CHARACTER_WIDTH, ASCENT] = [7, 8];

interface Box {
    readonly name: string;
    readonly left: number;
    readonly right: number;
    readonly bottom: number;
}

const boxes = (): Box[] =>
    [...element.querySelectorAll('text:not(.is-hidden)')].map((label) => {
        const [x, width] = [attribute(label, 'x'), label.textContent.length * CHARACTER_WIDTH];
        const anchor = label.getAttribute('text-anchor') ?? 'start';
        const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
        return {
            name: label.textContent,
            left,
            right: left + width,
            bottom: attribute(label, 'y'),
        };
    });
const isCovering = (a: Box, b: Box): boolean =>
    a.left < b.right && b.left < a.right && Math.abs(a.bottom - b.bottom) < ASCENT;

describe('Einheitskreis', () => {
    it('zeichnet die Tangente so lang wie den Wert oder bis über den Bildrand', () => {
        const top = attribute(find('.circle-outline'), 'r');
        const edge = Number((element.getAttribute('viewBox') ?? '').split(' ')[3]) / 2;
        expect(edge).toBeGreaterThan(top);
        for (const [degrees, height] of [
            [0, 0],
            [45, -100],
            [135, 100],
            [225, -100],
            [30, -57.74],
        ] as const) {
            circle.show(degrees, '', []);
            expect(attribute(find('.circle-tan'), 'y2')).toBeCloseTo(height, 2);
        }
        for (const [degrees, side] of [
            [60, -1],
            [80, -1],
            [100, 1],
            [240, -1],
            [300, 1],
        ] as const) {
            circle.show(degrees, '', []);
            expect(side * attribute(find('.circle-tan'), 'y2'), String(degrees)).toBeGreaterThan(
                edge,
            );
            // Der verlängerte Schenkel trifft das Ende der Tangente oder läuft auf sie zu.
            const slope =
                attribute(find('.circle-secant'), 'y2') / attribute(find('.circle-secant'), 'x2');
            expect(slope).toBeCloseTo(-Math.tan((degrees * Math.PI) / 180), 1);
        }
        circle.show(90, '', []);
        expect(find('.circle-tan').classList).toContain('is-hidden');
        circle.show(0, '', []);
        expect(find('.circle-tan').classList).not.toContain('is-hidden');
    });

    it('schreibt keinen Namen über einen anderen oder über eine Zahl an der Achse', () => {
        const covered: string[] = [];
        for (let degrees = 0; degrees < 360; degrees++) {
            circle.show(degrees, '', []);
            const shown = boxes();
            for (const [index, first] of shown.entries()) {
                for (const second of shown.slice(index + 1)) {
                    if (!isCovering(first, second)) continue;
                    covered.push(`${degrees}°: ${first.name} und ${second.name}`);
                }
            }
        }
        expect(covered).toEqual([]);
    });

    it('lässt die Zahlen an der Achse stehen, wo Platz für sie ist', () => {
        const ticks = (degrees: number): string[] => {
            circle.show(degrees, '', []);
            return [...element.querySelectorAll('.circle-tick:not(.is-hidden)')].map(
                ({ textContent }) => textContent,
            );
        };
        for (const degrees of [0, 30, 45, 90, 135, 180])
            expect(ticks(degrees)).toEqual(['1', '−1']);
    });
});
