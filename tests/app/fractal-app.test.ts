import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWorker, installBrowser, removeBrowser, settle, until } from './fractal-harness.ts';
import {
    click,
    mountApp,
    openTab,
    pressKeys,
    query,
    text,
    type,
    unmountApp,
    visit,
} from './harness.ts';

/** Startet die ganze App mit dieser Adresse, ohne auf den Modus zu warten. */
function launch(address: string): void {
    mountApp(address);
    vi.useRealTimers();
    installBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}
/** Startet die App und wartet auf das erste Bild. */
async function start(address: string): Promise<void> {
    launch(address);
    await until(() => document.querySelector('#fractal-canvas') !== null);
    await finish();
}
const finish = async (): Promise<void> => {
    await until(() => query('#fractal-canvas').getAttribute('aria-busy') === 'false');
};
/** Lässt so viel Zeit vergehen, dass jede Bewegung zu Ende ist. */
const rest = async (): Promise<void> => {
    await finish();
    vi.advanceTimersByTime(2000);
};
/** Beendet die Seite und lädt sie mit der Adresse neu, die gerade dasteht. */
const reload = async (): Promise<void> => {
    const { hash } = location;
    unmountApp();
    await start(hash);
};
const choose = (name: string, value: string): void => {
    const select = query<HTMLSelectElement>(`[data-fractal-${name}]`);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
};
const readout = (): string => text('[data-fractal-readout]');
const seedField = (): HTMLInputElement => query('[data-fractal-seed-re]');

// Das erste Laden dauert unter Last länger, als `until` Runden zählt.
beforeAll(async () => {
    await import('../../src/fractal/fractal-view.ts');
});
beforeEach(() => start('#frac'));
afterEach(() => {
    unmountApp();
    removeBrowser();
});

describe('Tastenfeld in FRAC', () => {
    const keys = (): HTMLButtonElement[] => [
        ...document.querySelectorAll<HTMLButtonElement>('.btn[data-value]'),
    ];
    const valuesOf = (isLocked: boolean): string[] =>
        keys()
            .filter(({ disabled }) => disabled === isLocked)
            .map(({ dataset }) => dataset['value'] ?? '')
            .sort();
    const UNREADABLE = ['(', ')', '÷', '√(', '^', '×', 'log(', 'ln(', 'π', 'Ans', 'x', '%'].sort();

    it('sperrt genau, was in kein Feld der Ansicht gehört', () => {
        // Die Mandelbrot-Menge hat nichts einzutippen.
        expect(valuesOf(false)).toEqual([]);
        choose('kind', 'julia');
        expect(valuesOf(true)).toEqual(UNREADABLE);
        choose('kind', 'mandelbrot');
        expect(valuesOf(false)).toEqual([]);
        click('#fractal-tab-data');
        expect(valuesOf(true)).toEqual(UNREADABLE);
        click('#fractal-tab-image');
        expect(valuesOf(false)).toEqual([]);
        visit('#frac?f=julia&re=0&im=0&d=3&cre=-1&cim=0');
        expect(valuesOf(true)).toEqual(UNREADABLE);
    });

    it('liest jede freie Taste und keine gesperrte', () => {
        choose('kind', 'julia');
        const completions: Readonly<Record<string, string>> = { '+': '+1', '−': '−1', e: '2e0' };
        for (const { dataset, disabled } of keys()) {
            const value = dataset['value'] ?? '';
            type(completions[value] ?? `1${value}1`, '[data-fractal-seed-re]');
            expect(seedField().hasAttribute('aria-invalid'), value).toBe(disabled);
        }
    });

    it('tippt nach der Wahl einer Julia-Menge deren Konstante', () => {
        choose('kind', 'julia');
        type('', '[data-fractal-seed-re]');
        pressKeys('−', '0', '.', '4');
        expect(seedField().value).toBe('−0.4');
        expect(seedField().hasAttribute('aria-invalid')).toBe(false);
    });
});

describe('Adresse in FRAC', () => {
    const LINK = '#frac?f=julia&re=0&im=0&d=1.01563&cre=-0.8&cim=0.156&p=neon&s=smooth';

    it('behält einen geteilten Ausschnitt über das Neuladen hinweg', async () => {
        unmountApp();
        await start(LINK);
        vi.advanceTimersByTime(0);
        expect(location.hash).toBe(LINK);
        await reload();
        expect(query<HTMLSelectElement>('[data-fractal-kind]').value).toBe('julia');
        expect(query<HTMLSelectElement>('[data-fractal-palette]').value).toBe('neon');
        expect(readout()).toContain('0 + 0i · 3.25×');
    });

    it('behält ihn auch, solange der Modus lädt, und wenn das Laden scheitert', async () => {
        unmountApp();
        vi.doMock('../../src/fractal/fractal-view.ts', () => ({
            createFractalView: () => {
                throw new Error('offline');
            },
        }));
        const status = (): string => text('#view6 > [role="status"]');
        try {
            launch(LINK);
            expect(status()).toContain('wird geladen');
            expect(location.hash).toBe(LINK);
            await until(() => status().includes('konnte nicht geladen werden'));
            // Dazu rät die Meldung zuerst.
            openTab('FRAC');
            await until(() => status().includes('konnte nicht geladen werden'));
            expect(location.hash).toBe(LINK);
        } finally {
            vi.doUnmock('../../src/fractal/fractal-view.ts');
        }
        await reload();
        expect(query<HTMLSelectElement>('[data-fractal-kind]').value).toBe('julia');
    });

    it('folgt jeder abgeschlossenen Änderung und nicht jedem Einzelbild', async () => {
        await rest();
        expect(location.hash).toBe('#frac');
        const write = vi.spyOn(history, 'replaceState');
        for (let step = 0; step < 5; step += 1) click('[data-fractal-zoom-in]');
        await rest();
        expect(write).toHaveBeenCalledTimes(1);
        expect(location.hash).toBe(
            '#frac?f=mandelbrot&re=-0.65&im=0&d=0.2670288085937499&p=ocean&s=smooth',
        );
        choose('palette', 'fire');
        await rest();
        expect(location.hash).toContain('p=fire');
        const seen = readout();
        await reload();
        expect(readout()).toBe(seen);
        // Der voreingestellte Anblick braucht keine Angaben.
        click('#power');
        click('#power');
        openTab('FRAC');
        await rest();
        expect(location.hash).toBe('#frac');
    });

    it('ergibt nach dem Neuladen dasselbe Bild, auch nach Schritten neben die Mitte', async () => {
        const wheel = (clientX: number, clientY: number): void => {
            const options = { deltaY: -370, clientX, clientY, cancelable: true };
            query('#fractal-canvas').dispatchEvent(new WheelEvent('wheel', options));
        };
        /** Woraus das letzte Bild entstanden ist, samt seiner Iterationsgrenze */
        const picture = (): unknown => {
            const request = FakeWorker.log.findLast(({ type }) => type === 'tile');
            if (request?.type !== 'tile') throw new Error('Kein Bild');
            const { scene, limit } = request.input;
            return { scene, limit };
        };
        for (const [x, y] of [
            [31, 7],
            [13, 21],
            [40, 11],
        ] as const) {
            wheel(x, y);
            await rest();
            const before = picture();
            await reload();
            expect(picture()).toEqual(before);
        }
    });

    it('gehört zum offenen Modus', async () => {
        click('[data-fractal-zoom-in]');
        await rest();
        openTab('BIN');
        expect(location.hash).toBe('#bin');
        openTab('FRAC');
        openTab('STD');
        await settle();
        vi.advanceTimersByTime(2000);
        expect(location.hash).toBe('');
        openTab('FRAC');
        await rest();
        expect(location.hash).toContain('#frac?f=mandelbrot');
        // Eine unbekannte Adresse ändert nichts am Bild und verschwindet wieder.
        const { hash } = location;
        visit('#gibtsnicht');
        expect(location.hash).toBe(hash);
    });

    it('verliert einen ungültigen Ausschnitt und zeigt weiter das Bild', async () => {
        click('[data-fractal-zoom-in]');
        await rest();
        const { hash } = location;
        visit('#frac?f=mandelbrot&re=abc');
        expect(text('.fractal-message')).toBe('Der Link enthält keinen gültigen Bildausschnitt.');
        expect(location.hash).toBe('#frac');
        await rest();
        expect(location.hash).toBe(hash);
        await reload();
        expect(text('.fractal-message')).toBe('');
    });

    it('öffnet denselben Link nach einer Bewegung noch einmal', async () => {
        visit(LINK);
        await rest();
        click('[data-fractal-zoom-out]');
        await rest();
        expect(location.hash).not.toBe(LINK);
        visit(LINK);
        expect(readout()).toContain('3.25×');
        expect(FakeWorker.alive.length).toBeGreaterThan(0);
    });
});
