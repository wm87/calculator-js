import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalculatorError } from '../../src/core/errors.ts';
import { Session } from '../../src/views/session.ts';
import { installBrowser } from './fractal-harness.ts';
import { click, mountApp, openTab, query, type, unmountApp } from './harness.ts';

// Der Graph braucht ein echtes Canvas; hier zählt nur, was nach dem Einschalten übrig ist.
vi.mock('../../src/plot/chart.ts', () => import('./plot-double.ts'));

interface Mode {
    readonly tab: string;
    readonly view: string;
    readonly field: string;
    readonly source: string;
}
const MODES: readonly Mode[] = [
    { tab: 'STD', view: '.std-shell', field: '#display', source: '1/3+1/4' },
    { tab: 'MAT', view: '#view1', field: '[data-matrix-expression]', source: '2A' },
    { tab: 'BIN', view: '#view2', field: '#display', source: '0xF0 OR 5' },
    { tab: 'PLOT', view: '#view3', field: '[data-plot-expr]', source: 'x²' },
    { tab: 'ANA', view: '#view7', field: '[data-calculus-expression]', source: 'x²' },
    { tab: 'TRIG', view: '#view4', field: '[data-trig-input]', source: 'sin(30)' },
    { tab: 'CONV', view: '#view5', field: '[data-conv-input]', source: '5 km' },
    { tab: 'FRAC', view: '#view6', field: '[data-fractal-target-zoom]', source: '4' },
];

const open = async ({ tab }: Mode): Promise<void> => {
    // FRAC braucht Zeichenfläche und Worker, die jsdom nicht hat.
    if (tab === 'FRAC') installBrowser();
    openTab(tab);
    await vi.waitFor(() => query('#submenu:not([hidden])'), { timeout: 20_000 });
};
const compute = ({ field, source }: Mode): void => {
    query(field).focus();
    type(source, field);
    click('#execute');
};
const restart = (): void => {
    click('#power');
    click('#power');
};

beforeEach(() => {
    mountApp('#std');
});
afterEach(unmountApp);

describe('OFF und ON stellen den Anfang wieder her', () => {
    it.each(MODES)('$tab: erster Reiter und leeres Eingabefeld', async (mode) => {
        await open(mode);
        const selected = (): string => query(`${mode.view} [role="tab"][aria-selected="true"]`).id;
        const [initial, start] = [selected(), query<HTMLInputElement>(mode.field).value];
        compute(mode);
        [...document.querySelectorAll<HTMLElement>(`${mode.view} [role="tab"]`)].at(-1)?.click();
        expect(selected()).not.toBe(initial);
        restart();
        await open(mode);
        expect(selected()).toBe(initial);
        expect(query<HTMLInputElement>(mode.field).value).toBe(start);
    });

    it.each(MODES.filter(({ tab }) => ['MAT', 'BIN', 'ANA', 'TRIG', 'CONV'].includes(tab)))(
        '$tab: ein leerer Verlauf, der wieder zugeklappt beginnt',
        async (mode) => {
            const history = (): HTMLDetailsElement | undefined =>
                [...document.querySelectorAll<HTMLDetailsElement>(`${mode.view} details`)].find(
                    (details) => details.textContent.startsWith('Verlauf'),
                );
            await open(mode);
            compute(mode);
            query(`${mode.view} details > summary`).click();
            expect(history()?.open).toBe(true);
            // Der Browser meldet das Aufklappen erst nach dem Klick.
            await vi.advanceTimersByTimeAsync(1);
            restart();
            await open(mode);
            expect(history()?.isConnected ?? false).toBe(false);
            compute(mode);
            expect(history()?.querySelector('summary')?.textContent).toBe('Verlauf (1)');
            expect(history()?.open).toBe(false);
        },
    );

    it('vergisst, dass es schon Ergebnisse gab', () => {
        const session = new Session();
        const error = new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');
        const fresh = session.explain(error);
        session.ans = null;
        expect(session.explain(error)).toBe('Das letzte Ergebnis ist keine einzelne Zahl.');
        session.reset();
        expect(session.explain(error)).toBe(fresh);
    });
});

it('gibt das Aussehen des Untermenüs nicht an den nächsten Modus weiter', async () => {
    const [, matrix, , , calculus] = MODES;
    if (matrix === undefined || calculus === undefined) throw new Error('Modus fehlt');
    await open(calculus);
    expect(query('#submenu').className).toBe('is-stacked');
    await open(matrix);
    expect(query('#submenu').className).toBe('matrix-submenu');
});
