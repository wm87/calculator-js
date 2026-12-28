import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, mountApp, openTab, query, type, unmountApp } from './harness.ts';

beforeEach(() => {
    mountApp('#std');
});
afterEach(unmountApp);

const openMode = async (tab: string): Promise<void> => {
    openTab(tab);
    await vi.waitFor(() => query('#submenu:not([hidden])'), { timeout: 20_000 });
};

describe('Verlauf', () => {
    it.each([
        ['MAT', '#view1', '[data-matrix-expression]', ['1+1', '2+', '2+2']],
        ['BIN', '#view2', '#display', ['1+1', '2+', '2+2']],
        ['TRIG', '#view4', '[data-trig-input]', ['30', 'sin(', '60']],
        ['CONV', '#view5', '[data-conv-input]', ['1 km → m', '2 km → ', '2 km → m']],
    ])(
        'bleibt in %s auf- oder zugeklappt, was auch gerechnet wird',
        async (tab, root, field, sources) => {
            const history = (): HTMLDetailsElement =>
                [...document.querySelectorAll<HTMLDetailsElement>(`${root} details`)].find(
                    (details) => details.textContent.startsWith('Verlauf'),
                ) ?? expect.fail('Kein Verlauf');
            const compute = (source: string): void => {
                query(field).focus();
                type(source, field);
                click('#execute');
            };
            const [first = '', unfinished = '', second = ''] = sources;
            await openMode(tab);
            compute(first);
            expect(history().open).toBe(false);
            history().open = true;
            compute(unfinished);
            compute(second);
            expect(history().querySelectorAll('li')).toHaveLength(2);
            expect(history().open).toBe(true);
            // Ein anderer Modus mit eigenem Verlauf ändert daran nichts.
            await openMode(tab === 'BIN' ? 'CONV' : 'BIN');
            await openMode(tab);
            compute(first);
            expect(history().open).toBe(true);
            history().open = false;
            compute(second);
            expect(history().open).toBe(false);
        },
    );
});
