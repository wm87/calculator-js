import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { createCalculusChart } from '../../src/calculus/graph.ts';
import { sceneOf } from '../../src/calculus/scene.ts';
import { reportIntegral } from '../../src/core/calculus/reports.ts';
import { createClipboard } from '../../src/ui/clipboard.ts';
import { downloadFile } from '../../src/ui/dom.ts';
import {
    click,
    display,
    environment,
    mountApp,
    openTab,
    press,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';

const drawCalculus = vi.hoisted(() => vi.fn<typeof createCalculusChart>());
vi.mock('../../src/calculus/graph.ts', () => ({ createCalculusChart: drawCalculus }));

const open = async (tab: string, ready: string): Promise<void> => {
    openTab(tab);
    await vi.waitFor(() => query(ready), { timeout: 20_000 });
};

beforeEach(() => {
    mountApp('#std');
});
afterEach(unmountApp);

describe('Einzelheiten der Modi', () => {
    it('zeichnet in ANA nur das neueste Ergebnis, und beim Drucken ohne Wartezeit', async () => {
        await open('ANA', '[data-calculus-expression]');
        const showGraphOf = (source: string): void => {
            type(source, '[data-calculus-expression]');
            click('[data-calculus-operation="first"]');
            click('#calculus-tab-graph');
        };
        showGraphOf('x²');
        showGraphOf('x³');
        // Auch ein neues Theme und ein zweiter Klick zeichnen ihn nicht noch einmal.
        click('#theme-toggle');
        click('#calculus-tab-graph');
        await vi.waitFor(
            () => {
                expect(drawCalculus).toHaveBeenCalled();
            },
            { timeout: 20_000 },
        );
        await vi.advanceTimersByTimeAsync(100);
        expect(drawCalculus).toHaveBeenCalledOnce();
        expect(query('#calculus-panel-graph canvas').getAttribute('aria-label')).toContain('3·x^2');

        // Der Browser druckt, sobald dieses Ereignis vorbei ist, und wartet auf nichts mehr.
        window.dispatchEvent(new Event('beforeprint'));
        expect(drawCalculus).toHaveBeenCalledTimes(2);
        expect(drawCalculus.mock.lastCall?.[0].isConnected).toBe(true);
    });

    it('zeigt in ANA einen einzelnen Gipfel in der Mitte, auch zwischen fernen Grenzen', () => {
        for (const [from, to] of [
            ['-∞', '∞'],
            ['-50', '200'],
        ] as const) {
            const { view } = sceneOf(reportIntegral('1/(1+(x-2)²)', from, to, null).graph) ?? {};
            expect(((view?.from ?? 0) + (view?.to ?? 0)) / 2).toBeCloseTo(2, 0);
        }
    });

    it('behält in ANA die letzten 30 Rechnungen', async () => {
        await open('ANA', '[data-calculus-expression]');
        for (let count = 1; count <= 32; count += 1) {
            type(`${count}x`, '[data-calculus-expression]');
            click('[data-calculus-operation="first"]');
        }
        expect(text('#calculus-panel-result summary')).toBe('Verlauf (30)');
        const entries = query('#calculus-panel-result details').querySelectorAll('li');
        expect([entries[0], entries[29]].map((entry) => entry?.textContent)).toEqual([
            expect.stringContaining('32x'),
            expect.stringMatching(/\b3x/),
        ]);
    });

    it('füllt den Kreis von TRIG nicht mit Lösungen sehr kurzer Perioden', async () => {
        await open('TRIG', '[data-trig-input]');
        const pointsFor = (equation: string): number => {
            type(equation, '[data-trig-input]');
            click('#execute');
            return document.querySelectorAll('.circle-solution').length;
        };
        expect(pointsFor('sin(12x) = 0')).toBe(24);
        expect(pointsFor('sin(13x) = 0')).toBe(0);
    });

    it('beschreibt in PLOT jede Funktion in der Farbe ihrer Kurve', async () => {
        await open('PLOT', '[data-plot-expr]');
        click('#plot-tab-discussion');
        expect(text('#plot-panel-discussion')).toBe('Noch keine Funktion.');
        type('x²; x', '[data-plot-expr]');
        click('#execute');
        click('#plot-tab-discussion');
        await vi.waitFor(
            () => {
                const colors = [...document.querySelectorAll<HTMLElement>('.plot-discussion h2')];
                expect(colors.map(({ style }) => style.getPropertyValue('--series'))).toEqual([
                    'var(--chart-1)',
                    'var(--chart-2)',
                ]);
            },
            { timeout: 20_000 },
        );
    });

    it('schreibt in die CSV von PLOT jede Stelle anders, auch in schmalen Intervallen', async () => {
        await open('PLOT', '[data-plot-expr]');
        type('x', '[data-plot-expr]');
        type('1000', '[data-plot-min]');
        type('1000.000001', '[data-plot-max]');
        // Der Graph braucht ein echtes Canvas; hinter einem anderen Reiter zeichnet PLOT ihn nicht.
        click('#plot-tab-values');
        click('#execute');
        click('#plot-tab-values');
        click('[data-plot-export-csv]');
        const { blob } = environment.downloads.at(-1) ?? {};
        const [, ...rows] = ((await blob?.text()) ?? '').trim().split(/\r?\n/);
        expect(rows).toHaveLength(401);
        expect(new Set(rows.map((line) => line.split(/[;,]/)[0])).size).toBe(401);
    });

    it('überlässt in den Zellen von MAT Tastenkürzel dem Browser', async () => {
        await open('MAT', '#matrix-panel-A input');
        const [first, , below] = query('#matrix-panel-A').querySelectorAll('input');
        if (first === undefined) throw new Error('Zelle fehlt');
        first.focus();
        for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) {
            expect(press(first, 'ArrowDown', { [modifier]: true }), modifier).toBe(false);
            expect(document.activeElement).toBe(first);
        }
        expect(press(first, 'ArrowDown')).toBe(true);
        expect(document.activeElement).toBe(below);
    });

    it('hebt in BIN das Vorzeichenbit nur in Wörtern mit Vorzeichen hervor', async () => {
        await open('BIN', '[data-radix-width="8"]');
        click('[data-radix-width="8"]');
        type('5');
        const isSigned = (): boolean =>
            query('.radix-bits').classList.contains('is-signed') &&
            query('.radix-byte button').dataset['bit'] === '7';
        const sign = query('#submenu .radix-format button:last-child');
        expect(isSigned()).toBe(sign.getAttribute('aria-pressed') === 'true');
        const before = isSigned();
        sign.click();
        expect(isSigned()).toBe(!before);
    });
});

describe('Kopieren und Speichern', () => {
    it('lässt eine zweite Rückmeldung so lange stehen wie die erste', async () => {
        vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.resolve() } });
        const { feedback, copy } = createClipboard();
        await copy('1');
        await vi.advanceTimersByTimeAsync(1500);
        expect(feedback.textContent).toBe('Kopiert');
        await copy('2');
        await vi.advanceTimersByTimeAsync(1500);
        expect(feedback.textContent).toBe('Kopiert');
        await vi.advanceTimersByTimeAsync(600);
        expect(feedback.textContent).toBe('');
    });

    it('gibt den Speicher einer angebotenen Datei wieder frei', () => {
        const revoke = vi.spyOn(URL, 'revokeObjectURL');
        downloadFile(new Blob(['1']), 'eins.txt');
        expect(environment.downloads.at(-1)?.name).toBe('eins.txt');
        expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test');
    });
});

it('zeichnet die Schreibmarke auch nach, wenn jemand im Feld rollt', () => {
    environment.prefersReducedMotion = true;
    display().blur();
    type('123');
    click('.btn[data-value="4"]');
    const left = (): string => display().style.getPropertyValue('--mark-left');
    expect(left()).toBe('0px');
    display().scrollLeft = 7;
    display().dispatchEvent(new Event('scroll'));
    expect(left()).toBe('-7px');
    expect(display().scrollLeft).toBe(7);
});
