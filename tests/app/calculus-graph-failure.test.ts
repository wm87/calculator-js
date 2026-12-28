import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGraphPanel } from '../../src/calculus/graph-panel.ts';
import { reportIntegral } from '../../src/core/calculus/reports.ts';
import { click, mountApp, query, text, type, unmountApp } from './harness.ts';

vi.mock('../../src/calculus/graph.ts', () => ({
    createCalculusChart: (): never => {
        throw new Error('kein Canvas');
    },
}));

beforeEach(async () => {
    mountApp('#ana');
    await vi.waitFor(() => query('[data-calculus-expression]'), { timeout: 20_000 });
});
afterEach(unmountApp);

it('meldet in ANA, wenn sich der Graph nicht zeichnen lässt', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    type('x²', '[data-calculus-expression]');
    click('[data-calculus-operation="first"]');
    click('#calculus-tab-graph');
    await vi.waitFor(
        () => {
            expect(report).toHaveBeenCalledTimes(1);
        },
        { timeout: 20_000 },
    );
    expect(text('#calculus-panel-graph')).toBe('Der Graph konnte nicht geladen werden.');
    // Das Ergebnis ist davon nicht betroffen.
    click('#calculus-tab-result');
    expect(query('.calculus-result').textContent).not.toBe('');
});

it('zeigt keine Meldung mehr zu einer überholten Anfrage', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.resetModules();
    vi.doMock('../../src/calculus/scene.ts', () => {
        throw new Error('ohne Netz');
    });
    const panel = document.createElement('div');
    const graph = createGraphPanel(panel);
    graph.set(reportIntegral('x²', '0', '1', null));
    // Während der Graph lädt, wird der Bereich geleert.
    const outdated = graph.draw();
    graph.set(null);
    await outdated;
    expect(panel.textContent).toBe('Noch kein Graph.');
    // Der Fehler selbst bleibt sichtbar, und eine geltende Anfrage meldet ihn auch im Bereich.
    expect(report).toHaveBeenCalledTimes(1);
    graph.set(reportIntegral('x²', '0', '1', null));
    await graph.draw();
    expect(panel.textContent).toBe('Der Graph konnte nicht geladen werden.');
    vi.doUnmock('../../src/calculus/scene.ts');
});
