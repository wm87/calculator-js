import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, mountApp, openTab, pressKeys, query, text, type, unmountApp } from './harness.ts';

beforeEach(() => {
    mountApp('#std');
});
afterEach(unmountApp);

/** Was ein Vorleseprogramm nach einer Änderung in STD von sich aus sagt */
const spoken = (): string => text('.std-shell > .sr-only[role="status"]');

describe('Ansagen in STD', () => {
    it('nennt nur das neue Ergebnis und nicht den ganzen Verlauf', () => {
        // Ein `log` sagt sonst alles an, was darin neu entsteht.
        expect(query('.std-tape').getAttribute('aria-live')).toBe('off');
        for (const [source, expected] of [
            ['1+1', '1 + 1 = 2'],
            ['1÷3', '1 ÷ 3 = 1/3'],
            ['√2', '√(2) ≈ 1.41421356237'],
            ['x² = 4', 'x^2 = 4: x_1 = −2, x_2 = 2'],
            ['sin(30)', 'sin(30) = 0.5 (DEG)'],
        ] as const) {
            type(source);
            click('#execute');
            expect(spoken()).toBe(expected);
        }
    });

    it.each([
        ['AC', ['#clear']],
        ['OFF und ON', ['#power', '#power']],
    ])('behält nach %s kein gelöschtes Ergebnis', (_, keys) => {
        type('1/3+1/7');
        click('#execute');
        expect(spoken()).toBe('1/3 + 1/7 = 10/21');
        keys.forEach(click);
        expect(spoken()).toBe('');
    });

    it('nennt das Ergebnis auch, wenn ein anderer Reiter offen ist', () => {
        click('#std-tab-details');
        type('');
        pressKeys('7', '×', '6', '=');
        expect(spoken()).toBe('7 × 6 = 42');
    });
});

describe('Ansagen in ANA', () => {
    const announced = (): string => text('#view7 > .sr-only[role="status"]');

    it.each([
        ['AC', ['#clear']],
        ['OFF und ON', ['#power', '#power']],
    ])('behält nach %s kein gelöschtes Ergebnis', async (_, keys) => {
        openTab('ANA');
        await vi.waitFor(() => query('[data-calculus-expression]'), { timeout: 20_000 });
        type('x²', '[data-calculus-expression]');
        click('[data-calculus-operation="first"]');
        expect(announced()).toBe('f′(x) = 2·x');
        keys.forEach(click);
        expect(announced()).toBe('');
    });
});
