import { afterEach, describe, expect, it, vi } from 'vitest';
import { installBrowser } from './fractal-harness.ts';
import { mountApp, press, query, text, type, unmountApp } from './harness.ts';

// Der Graph braucht ein echtes Canvas; hier zählt nur, ob PLOT rechnet.
vi.mock('../../src/plot/chart.ts', () => import('./plot-double.ts'));

afterEach(unmountApp);

/** Ausdruck je Modus und woran zu sehen ist, dass gerechnet wurde */
const MODES: readonly (readonly [
    address: string,
    field: string,
    source: string,
    outcome: () => string | null | undefined,
])[] = [
    ['#std', '#display', '2+3', () => document.querySelector('.std-tape')?.textContent],
    ['#bin', '#display', '2+3', () => document.querySelector('#view2 details')?.textContent],
    ['#mat', '[data-matrix-expression]', '2A', () => query('#matrix-panel-result').textContent],
    ['#plot', '[data-plot-expr]', 'x', () => query('#plot-panel-discussion').textContent],
    [
        '#ana',
        '[data-calculus-expression]',
        'x²',
        () => document.querySelector('.calculus-result')?.textContent,
    ],
    ['#trig', '[data-trig-input]', 'sin(30)', () => query('#view4').textContent],
    ['#conv', '[data-conv-input]', '5 km', () => query('#view5').textContent],
    ['#frac', '[data-fractal-target-zoom]', '4', () => text('[data-fractal-readout]')],
];

describe('Eingabemethoden', () => {
    it.each(MODES)('rechnet in %s nicht, solange Enter zur Komposition gehört', async (...mode) => {
        const [address, selector, source, outcome] = mode;
        mountApp(address);
        // FRAC braucht Zeichenfläche und Worker, die jsdom nicht hat.
        if (address === '#frac') installBrowser();
        await vi.waitFor(() => query(`#submenu:not([hidden])`), { timeout: 20_000 });
        await vi.waitFor(() => query(selector), { timeout: 20_000 });
        type(source, selector);
        vi.advanceTimersByTime(1000);
        const before = outcome();
        press(query(selector), 'Enter', { isComposing: true });
        vi.advanceTimersByTime(1000);
        expect(outcome()).toBe(before);
        press(query(selector), 'Enter');
        vi.advanceTimersByTime(1000);
        expect(outcome()).not.toBe(before);
    });
});
