import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { click, mountApp, query, text, type, unmountApp } from './harness.ts';

const EXPRESSION = '[data-calculus-expression]';

// Eine Funktion, an der das Integral unerwartet scheitert; alles andere rechnet wie immer.
vi.mock('../../src/core/calculus/reports.ts', async (load) => {
    const original = await load<typeof import('../../src/core/calculus/reports.ts')>();
    return {
        ...original,
        reportIntegral: ((source, ...others) => {
            if (source === 'x^3') throw new RangeError('Stapel voll');
            return original.reportIntegral(source, ...others);
        }) satisfies typeof original.reportIntegral,
    };
});

const integrate = (expression: string): void => {
    type(expression, EXPRESSION);
    click('[data-calculus-operation="integral"]');
};

let uncaught: unknown[] = [];
const collect = (event: ErrorEvent): void => {
    event.preventDefault();
    uncaught.push(event.error);
};

beforeEach(async () => {
    uncaught = [];
    window.addEventListener('error', collect);
    mountApp('#ana');
    await vi.waitFor(() => query(EXPRESSION), { timeout: 20_000 });
});
afterEach(() => {
    window.removeEventListener('error', collect);
    unmountApp();
});

it('zeigt nach einem Programmfehler kein altes Ergebnis und verschluckt ihn nicht', () => {
    integrate('6x');
    expect(text('.calculus-result')).toContain('3');
    integrate('x^3');
    expect(document.querySelector('.calculus-result')).toBeNull();
    expect(text('#calculus-panel-steps')).toBe('Noch kein Rechenweg.');
    expect(text('#view7')).toContain(
        'Diese Rechnung ist an einem unerwarteten Fehler gescheitert.',
    );
    expect(uncaught).toEqual([new RangeError('Stapel voll')]);

    integrate('6x');
    expect(text('.calculus-result')).toContain('3');
    expect(text('#view7')).not.toContain('gescheitert');
});

it('lässt bei einer erwarteten Meldung das Ergebnis stehen', () => {
    integrate('6x');
    integrate('6x+');
    expect(document.querySelector('.calculus-result')).not.toBeNull();
    expect(uncaught).toEqual([]);
});
