import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachGestures } from '../../src/fractal/gestures.ts';

const handlers = {
    onPan: vi.fn(),
    onZoom: vi.fn(),
    onTap: vi.fn(),
    onTapDrop: vi.fn(),
    onTapUndo: vi.fn(),
};
let element: HTMLElement;

type PointerType = 'pointerdown' | 'pointermove' | 'pointerup';

function point(type: PointerType, x: number, y: number, pointerId = 1): void {
    element.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId, button: 0 }));
}
function click(x: number, y: number): void {
    point('pointerdown', x, y);
    point('pointerup', x, y);
}
const doubleClick = (x: number, y: number): boolean =>
    element.dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y }));

/** Summe aller Verschiebungen */
const panned = (): readonly number[] =>
    handlers.onPan.mock.calls.reduce<number[]>(
        ([x = 0, y = 0], [dx, dy]) => [x + Number(dx), y + Number(dy)],
        [0, 0],
    );

beforeEach(() => {
    vi.useFakeTimers();
    for (const handler of Object.values(handlers)) handler.mockClear();
    element = document.createElement('div');
    element.setPointerCapture = () => undefined;
    const { onTap, ...others } = handlers;
    attachGestures(element, {
        ...others,
        prepareTap: (x, y) => () => {
            onTap(x, y);
        },
    });
});
afterEach(() => {
    vi.useRealTimers();
});

describe('Ziehen', () => {
    it.each([1, 2, 5, 20])(
        'hält den gegriffenen Punkt unter dem Zeiger, Schritte von %i px',
        (step) => {
            point('pointerdown', 150, 60);
            for (let x = 150 + step; x <= 250; x += step) point('pointermove', x, 60);
            expect(panned()).toEqual([100, 0]);
            point('pointerup', 250, 60);
            vi.runAllTimers();
            expect(handlers.onTap).not.toHaveBeenCalled();
        },
    );

    it('verschiebt bei einem Zittern beim Tippen nichts', () => {
        point('pointerdown', 10, 10);
        point('pointermove', 12, 11);
        point('pointerup', 12, 11);
        vi.runAllTimers();
        expect(handlers.onPan).not.toHaveBeenCalled();
        expect(handlers.onTap).toHaveBeenCalledExactlyOnceWith(12, 11);
    });

    it('verliert nichts, wenn vor der Schwelle ein zweiter Finger dazukommt', () => {
        point('pointerdown', 100, 100, 1);
        point('pointermove', 104, 100, 1);
        point('pointerdown', 204, 100, 2);
        point('pointermove', 206, 100, 2);
        // Die Mitte wandert um 1, dazu kommen die 4 vom ersten Finger.
        expect(panned()).toEqual([5, 0]);
        expect(handlers.onZoom).toHaveBeenCalledExactlyOnceWith(155, 100, 51 / 50);
    });
});

describe('Tippen', () => {
    it('mit zwei Fingern untersucht keinen Punkt', () => {
        point('pointerdown', 100, 80, 11);
        point('pointerdown', 200, 100, 12);
        point('pointerup', 100, 80, 11);
        point('pointerup', 200, 100, 12);
        vi.runAllTimers();
        expect(handlers.onTap).not.toHaveBeenCalled();
        // Danach zählt ein einzelner Finger wieder.
        click(50, 50);
        vi.runAllTimers();
        expect(handlers.onTap).toHaveBeenCalledExactlyOnceWith(50, 50);
    });

    it.each([74, 214])(
        'wird durch einen schnellen Doppelklick nach %i ms nicht ausgelöst',
        (gap) => {
            click(30, 30);
            vi.advanceTimersByTime(gap);
            click(30, 30);
            doubleClick(30, 30);
            vi.runAllTimers();
            expect(handlers.onTap).not.toHaveBeenCalled();
            expect(handlers.onTapUndo).not.toHaveBeenCalled();
            expect(handlers.onTapDrop).toHaveBeenCalledOnce();
            expect(handlers.onZoom).toHaveBeenCalledExactlyOnceWith(30, 30, 2.5);
        },
    );

    it.each([304, 418, 491, 880])(
        'wird durch einen Doppelklick nach %i ms zurückgenommen',
        (gap) => {
            click(30, 30);
            vi.advanceTimersByTime(gap);
            click(30, 30);
            doubleClick(30, 30);
            vi.runAllTimers();
            expect(handlers.onTap).toHaveBeenCalledOnce();
            expect(handlers.onTapUndo).toHaveBeenCalledOnce();
        },
    );

    it('bleibt bestehen, wenn erst später ein eigener Doppelklick folgt', () => {
        click(30, 30);
        vi.advanceTimersByTime(5000);
        click(80, 80);
        vi.advanceTimersByTime(100);
        click(80, 80);
        doubleClick(80, 80);
        vi.runAllTimers();
        expect(handlers.onTap).toHaveBeenCalledExactlyOnceWith(30, 30);
        expect(handlers.onTapUndo).not.toHaveBeenCalled();
    });
});

describe('Mausrad', () => {
    const wheel = (options: WheelEventInit): boolean =>
        element.dispatchEvent(new WheelEvent('wheel', { cancelable: true, ...options }));

    it('zoomt nur senkrecht, lässt den Browser aber nie blättern', () => {
        expect(wheel({ deltaX: 120, deltaY: 0 })).toBe(false);
        expect(handlers.onZoom).not.toHaveBeenCalled();
        expect(wheel({ deltaY: -500, clientX: 7, clientY: 8 })).toBe(false);
        expect(handlers.onZoom).toHaveBeenCalledExactlyOnceWith(7, 8, Math.exp(1));
    });
});
