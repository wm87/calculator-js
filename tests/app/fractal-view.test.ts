import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../src/views/session.ts';
import type { View } from '../../src/views/view.ts';
import { FRACTAL_NAMES } from '../../src/core/fractal/kinds.ts';
import { createRegion, magnification, spanOf } from '../../src/core/fractal/region.ts';
import { createFractalView } from '../../src/fractal/fractal-view.ts';
import { createProblemList } from '../../src/fractal/problems.ts';
import { createTargetForm } from '../../src/fractal/target-form.ts';
import { GRACE_MS } from '../../src/fractal/worker-pool.ts';
import {
    browser,
    FakeWorker,
    installBrowser,
    loadPage,
    removeBrowser,
    settle,
    until,
} from './fractal-harness.ts';

let view: View;

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- wie querySelector
function find<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (element === null) throw new Error(`Nicht gefunden: ${selector}`);
    return element;
}
const text = (selector: string): string => find(selector).textContent;
const canvas = (): HTMLCanvasElement => find<HTMLCanvasElement>('#fractal-canvas');
const message = (): string => {
    const line = find('.fractal-message');
    // Aus einem verborgenen Bereich würde Neues nicht vorgelesen.
    expect(line.hidden).toBe(false);
    return line.textContent;
};
/** Alle Fehler, die gerade zu sehen sind */
const problems = (): string[] => {
    const list = find('#fractal-problems');
    expect(list.closest('[hidden]')).toBeNull();
    return Array.from(list.children, ({ textContent }) => textContent);
};
const readout = (): string => text('[data-fractal-readout]');
const input = (name: string): HTMLInputElement => find<HTMLInputElement>(`[data-fractal-${name}]`);
/** Womit eine Vorlesehilfe das Feld erklärt */
const explanationOf = (name: string): string | null => {
    const id = input(name).getAttribute('aria-describedby');
    return id === null ? null : text(`#${id}`);
};
const marker = (): HTMLElement => find('.fractal-marker');

const openTab = (name: 'data' | 'image' | 'point'): void => {
    find(`#fractal-tab-${name}`).click();
};
const press = (key: string): void => {
    canvas().dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
};
const choose = (name: string, value: string): void => {
    const select = find<HTMLSelectElement>(`[data-fractal-${name}]`);
    select.value = value;
    select.dispatchEvent(new Event('change'));
};
const type = (name: string, value: string): void => {
    const field = input(name);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
};
const typeSeed = (re: string, im: string): void => {
    type('seed-re', re);
    type('seed-im', im);
};

const ready = (): Promise<void> => until(() => canvas().getAttribute('aria-busy') === 'false');
const factsIn = (panel: 'data' | 'point'): ReadonlyMap<string, string> => {
    const terms = [...document.querySelectorAll(`#fractal-panel-${panel} .report-facts dt`)];
    return new Map(
        terms.map((term) => [term.textContent, term.nextElementSibling?.textContent ?? '']),
    );
};
const examined = (): Promise<void> =>
    until(() => factsIn('point').size > 0 && !text('#fractal-panel-point').includes('Wird'));
/** Aufträge einer Art, die bisher an Worker gingen */
const sent = (type: string): number => FakeWorker.log.filter((entry) => entry.type === type).length;
const crash = (): void => {
    for (const worker of FakeWorker.busy) worker.crash('Referenz 6 fehlt');
};

const mount = async (): Promise<void> => {
    const { submenu, display } = loadPage();
    view = createFractalView({ submenu, display, session: new Session() });
    find('#view6').hidden = false;
    view.activate();
    await ready();
};

beforeEach(async () => {
    installBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mount();
});
afterEach(removeBrowser);

describe('Punkt und Konstante', () => {
    beforeEach(async () => {
        choose('kind', 'julia');
        typeSeed('-0,123', '0,745');
        await ready();
        press('Enter');
        await until(() => message() !== '');
        expect(message()).toBe('z₀ liegt in der ausgefüllten Julia-Menge, Periode 3');
    });

    it('untersucht den Punkt neu, wenn sich die Konstante ändert', async () => {
        openTab('point');
        await examined();
        expect(factsIn('point').get('c')).toBe('−0.123 + 0.745i');
        typeSeed('1', '0');
        // Bis das neue Ergebnis da ist, steht das alte nirgends mehr.
        expect(message()).toBe('');
        expect(text('#fractal-panel-point')).toBe('Wird untersucht …');
        await examined();
        const facts = factsIn('point');
        expect(facts.get('c')).toBe('1 + 0i');
        expect(facts.get('Ergebnis')).toBe('nicht in der ausgefüllten Julia-Menge');
        expect(message()).toContain('z₀ entkommt');
    });

    it.each([
        [
            'ein Ort',
            () => {
                choose('place', 'Dendrit');
            },
        ],
        ['ein Link', () => view.open?.('f=julia&re=0&im=0&d=2.6&cre=1&cim=0&p=ocean&s=smooth')],
    ])('vergisst den Punkt, wenn %s eine andere Konstante bringt', async (_, act) => {
        act();
        await ready();
        await settle();
        expect(message()).toBe('');
        expect(marker().hidden).toBe(true);
        openTab('point');
        expect(text('#fractal-panel-point')).toContain('Tippe im Bild auf einen Punkt');
    });

    it.each(['image', 'point', 'data'] as const)(
        'vergisst Punkt, Bericht und Meldung mit AC im Reiter „%s“',
        async (tab) => {
            openTab(tab);
            view.clear();
            await settle();
            openTab('point');
            expect(text('#fractal-panel-point')).toContain('Tippe im Bild auf einen Punkt');
            openTab('image');
            expect(marker().hidden).toBe(true);
            expect(message()).toBe('');
            expect(input('seed-re').value).toBe('−0.123');
        },
    );
});

describe('Von c zur Julia-Menge und zurück', () => {
    it.each([
        ['0.25001', '0', 'nicht in der Menge'],
        ['-0.390540870218', '-0.586787907347', undefined],
        [
            '-0.743643887037158704752191506114779778',
            '0.131825904205311970493132056385140679',
            undefined,
        ],
    ])('behält alle Stellen von %s, %s', async (re, im, outcome) => {
        choose('kind', 'julia');
        typeSeed(re, im);
        find('[data-fractal-partner]').click();
        expect(find<HTMLSelectElement>('[data-fractal-kind]').value).toBe('mandelbrot');
        openTab('point');
        await examined();
        const minus = (part: string): string => part.replace('-', '−');
        const sign = im.startsWith('-') ? '−' : '+';
        expect(factsIn('point').get('c')).toBe(`${minus(re)} ${sign} ${im.replace('-', '')}i`);
        if (outcome !== undefined) expect(factsIn('point').get('Ergebnis')).toBe(outcome);

        find('[data-fractal-partner]').click();
        expect(input('seed-re').value).toBe(minus(re));
        expect(input('seed-im').value).toBe(minus(im));
    });

    it('rechnet so genau, wie Punkt und Konstante angegeben sind', async () => {
        const pixelOfLast = (): number =>
            FakeWorker.log.reduce(
                (pixel, entry) => (entry.type === 'point' ? entry.input.pixel : pixel),
                Infinity,
            );
        // Zur Bildpunktgröße rechnet die Untersuchung noch 32 Bit dazu.
        const enough = 1.001 * 10 ** -36 * 2 ** 32;
        choose('kind', 'julia');
        typeSeed('-0.743643887037158704752191506114779778', '0.1');
        press('Enter');
        await until(() => message() !== '');
        expect(pixelOfLast()).toBeLessThan(enough);
        find('[data-fractal-partner]').click();
        await until(() => message() !== '');
        expect(pixelOfLast()).toBeLessThan(enough);
        // Für einen angetippten Punkt genügt, was das Bild zeigt.
        press('Enter');
        await until(() => message() !== '');
        expect(pixelOfLast()).toBeGreaterThan(1e-9);
    });

    it('zeigt die voreingestellte Konstante als kurze Dezimalzahl', () => {
        choose('kind', 'julia');
        expect(input('seed-re').value).toBe('−0.8');
        expect(input('seed-im').value).toBe('0.156');
    });

    it('zeigt einen Punkt mit den Stellen, mit denen er untersucht wurde', async () => {
        choose('place', 'Tiefe Spirale');
        await ready();
        press('Enter');
        await until(() => message() !== '');
        press('0');
        openTab('point');
        await examined();
        expect(factsIn('point').get('c')).toBe('−0.7436438870372 + 0.1318259042053i');
    });
});

describe('Ansagen', () => {
    it('nennt den Ausschnitt einmal nach der Bewegung und nicht bei jedem Schritt', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            await mount();
            const status = find('.fractal-captions .sr-only[role="status"]');
            expect(find('[data-fractal-readout]').getAttribute('aria-live')).toBe('off');
            const spoken: string[] = [];
            for (let step = 0; step < 5; step += 1) {
                press('+');
                await ready();
                vi.advanceTimersByTime(100);
                spoken.push(status.textContent);
            }
            expect(new Set(spoken).size).toBe(1);
            expect(spoken[0]).not.toBe(readout());
            vi.advanceTimersByTime(1000);
            expect(status.textContent).toBe(readout());
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('Minibrot-Suche', () => {
    const search = (): void => {
        find('[data-fractal-search]').click();
    };
    const SEARCHING = 'Suche nach einem Minibrot …';

    it.each([
        [
            'eine eigene Bewegung',
            () => {
                press('0');
            },
        ],
        [
            'Aus- und Einschalten',
            () => {
                view.reset();
            },
        ],
    ])('endet durch %s, ohne das Bild wegzureißen', async (_, act) => {
        choose('place', 'Dreifachspirale');
        await ready();
        FakeWorker.isAutomatic = false;
        search();
        expect(message()).toBe(SEARCHING);
        const searcher = FakeWorker.busy[0];
        expect(searcher?.task?.type).toBe('search');
        act();
        expect(message()).toBe('');
        searcher?.answer();
        FakeWorker.isAutomatic = true;
        for (const worker of FakeWorker.busy) worker.answer();
        await settle(200);
        expect(readout()).toContain('−0.65 + 0i · 1×');
        expect(message()).toBe('');
    });

    it('nennt den Fund, bis sich das Bild wieder bewegt', async () => {
        browser.prefersReducedMotion = false;
        choose('kind', 'multibrot3');
        await ready();
        const found = 'Minibrot der Periode 3, 45.6×';
        const searchAndFly = async (): Promise<void> => {
            press('0');
            await arrive();
            await ready();
            expect(message()).toBe('');
            search();
            await until(() => message() !== SEARCHING);
        };
        const arrive = async (): Promise<void> => {
            for (let step = 0; step < 12; step += 1) {
                browser.now += 500;
                browser.drawFrame();
            }
            await settle(5);
        };
        await searchAndFly();
        // Die Fahrt zum Fund gehört noch dazu, auch wenn ein anderer Reiter sie abkürzt.
        expect(message()).toBe(found);
        openTab('data');
        openTab('image');
        expect(readout()).toContain('45.6×');
        expect(message()).toBe(found);
        press('-');
        expect(message()).toBe('');

        await searchAndFly();
        await arrive();
        expect(message()).toBe(found);
        view.clear();
        expect(message()).toBe('');
    });

    it.each([
        [
            // Größter Kreis links an der Hauptkardioide, keine freie Kopie
            {
                nucleus: { re: -(1n << 1088n), im: 0n },
                period: 2,
                size: { re: 0.5, im: 0 },
                isPrimitive: false,
            },
            'Kein freies Minibrot gefunden (numerisch gesucht), Knospe der Periode 2, 1.6×',
        ],
        ['nichts', 'Keines gefunden (numerisch gesucht). Näher an den Rand gehen hilft.'],
    ])('nennt das Ergebnis eine Suche und keinen Beweis (Fall %#)', async (component, expected) => {
        if (component === 'nichts') view.open?.('f=mandelbrot&re=-0.1&im=0.1&d=0.05');
        await ready();
        FakeWorker.isAutomatic = false;
        search();
        for (const worker of FakeWorker.busy)
            worker.answer(component === 'nichts' ? undefined : component);
        await until(() => message() !== SEARCHING);
        expect(message()).toBe(expected);
        press('+');
        expect(message()).toBe('');
        expect(find('[data-fractal-search]').title).toContain('numerisch');
    });

    it('verdrängt die Untersuchung eines Punkts nicht', async () => {
        browser.size = { width: 96, height: 64 };
        FakeWorker.isAutomatic = false;
        browser.resize();
        // Der erste Durchgang ist fertig, die nächsten belegen alle drei Worker.
        await until(() => {
            const tiles = FakeWorker.log.filter(
                (request) => request.type === 'tile' && request.input.size.width === 96,
            );
            if (tiles.length >= 9 && FakeWorker.busy.length === 3) return true;
            for (const worker of FakeWorker.busy) worker.answer();
            return false;
        });
        press('Enter');
        search();
        expect([sent('point'), sent('search')]).toEqual([0, 0]);
        FakeWorker.isAutomatic = true;
        for (const worker of FakeWorker.busy) worker.answer();
        openTab('point');
        await examined();
        expect(factsIn('point').get('Ergebnis')).toBe('in der Menge');
        expect(sent('search')).toBe(1);
    });

    it('sagt es, wenn das Bild noch nicht fertig ist, und nimmt es danach zurück', async () => {
        choose('kind', 'multibrot3');
        await until(() => canvas().getAttribute('aria-busy') === 'true');
        FakeWorker.isAutomatic = false;
        await settle(3);
        search();
        expect(message()).toBe('Bitte warten, bis das Bild fertig ist.');
        FakeWorker.isAutomatic = true;
        for (const worker of FakeWorker.busy) worker.answer();
        await ready();
        expect(message()).toBe('');
    });
});

describe('Zielfelder', () => {
    it('folgen dem Bild, bis jemand hineinschreibt', async () => {
        choose('kind', 'tricorn');
        openTab('data');
        expect(input('target-re').value).toBe('−0.25');
        choose('kind', 'mandelbrot');
        choose('place', 'Dreifachspirale');
        const fields = (): string[] =>
            ['re', 'im', 'zoom'].map((name) => input(`target-${name}`).value);
        expect(fields()).toEqual(['−0.0892', '0.6553', '1120']);

        type('target-re', '-1');
        choose('place', 'Seepferdchental');
        expect(input('target-re').value).toBe('-1');
        openTab('image');
        openTab('data');
        expect(fields()).toEqual(['−0.7463', '0.1102', '560']);
        await ready();
    });

    it('erklären jedes falsche Feld für sich und nehmen den Fehler mit der Eingabe zurück', () => {
        openTab('data');
        input('target-re').focus();
        type('target-im', 'abc');
        type('target-zoom', '-1');
        find('[data-fractal-go]').click();
        const wrongPart = 'Mittelpunkt, Imaginärteil: „abc“ ist keine gültige Zahl.';
        const wrongZoom = 'Vergrößerung: „-1“ ist keine positive Zahl.';
        expect(problems()).toEqual([wrongPart, wrongZoom]);
        expect(find('#fractal-problems').getAttribute('role')).toBe('status');
        expect(document.activeElement).toBe(input('target-im'));
        expect(view.field()).toBe(input('target-im'));
        expect(input('target-im').getAttribute('aria-invalid')).toBe('true');
        expect(explanationOf('target-im')).toBe(wrongPart);
        expect(explanationOf('target-zoom')).toBe(wrongZoom);
        expect(input('target-re').hasAttribute('aria-invalid')).toBe(false);

        type('target-im', '0');
        expect(input('target-im').hasAttribute('aria-invalid')).toBe(false);
        expect(explanationOf('target-im')).toBeNull();
        expect(problems()).toEqual([wrongZoom]);
        type('target-zoom', '');
        view.execute();
        expect(problems()).toEqual(['Vergrößerung: Hier fehlt eine Zahl.']);
        type('target-zoom', '2');
        expect(problems()).toEqual([]);
        view.execute();
        expect(readout()).toContain('−0.65 + 0i · 2×');
    });

    it('nennen bei zu großen Zahlen den wahren Grund', () => {
        choose('kind', 'julia');
        type('seed-re', '−1 000e60');
        openTab('data');
        type('target-re', '1e61');
        type('target-im', '1e60');
        type('target-zoom', '-1e70');
        view.execute();
        expect(problems()).toEqual([
            'Julia-Konstante, Realteil: „−1 000e60“ ist zu groß.',
            'Mittelpunkt, Realteil: „1e61“ ist zu groß.',
            'Mittelpunkt, Imaginärteil: „1e60“ ist zu groß, höchstens 4.',
            'Vergrößerung: „-1e70“ ist keine positive Zahl.',
        ]);
    });

    it.each([
        ['re', '1 000', 'Mittelpunkt, Realteil: „1 000“ ist zu groß, höchstens 4.'],
        ['im', '−4.5', 'Mittelpunkt, Imaginärteil: „−4.5“ ist zu klein, mindestens −4.'],
        ['zoom', '0.1', 'Vergrößerung: „0.1“ ist zu klein, mindestens 0.175×.'],
        ['zoom', '1e300', 'Vergrößerung: „1e300“ ist zu groß, höchstens 2.8·10²⁵⁰×.'],
        ['zoom', '1e999', 'Vergrößerung: „1e999“ ist zu groß, höchstens 2.8·10²⁵⁰×.'],
        ['zoom', '0x10', 'Vergrößerung: „0x10“ ist keine positive Zahl.'],
        ['zoom', '0b11', 'Vergrößerung: „0b11“ ist keine positive Zahl.'],
        ['zoom', '0', 'Vergrößerung: „0“ ist keine positive Zahl.'],
    ])('fahren mit %s = %s nirgendwohin, sondern nennen die Grenze', (name, value, expected) => {
        openTab('data');
        type(`target-${name}`, value);
        view.execute();
        expect(problems()).toEqual([expected]);
        expect(find('#fractal-tab-data').getAttribute('aria-selected')).toBe('true');
        expect(readout()).toContain('−0.65 + 0i · 1×');
    });

    it.each([
        ['1 000', '1000×'],
        ['1e3', '1000×'],
        ['2,5', '2.5×'],
        [' 50 ', '50×'],
        ['1.234E30', '1.2·10³⁰×'],
        // Beim Umrechnen in eine Bildhöhe und zurück geht die letzte Binärstelle verloren.
        ['1.805', '1.8×'],
        ['3.05E12', '3.0·10¹²×'],
        // So schreibt das Feld selbst die kleinste und die größte Vergrößerung.
        ['0.175', '0.175×'],
        ['2.8E250', '2.8·10²⁵⁰×'],
    ])('lesen die Vergrößerung „%s“ wie die Felder daneben', (value, expected) => {
        // Die Rechnung selbst ist hier gleichgültig und in der größten Tiefe lang.
        FakeWorker.isAutomatic = false;
        openTab('data');
        type('target-re', '4');
        type('target-zoom', value);
        view.execute();
        expect(problems()).toEqual([]);
        expect(readout()).toContain(`4 + 0i · ${expected}`);
    });

    it('nehmen jede Vergrößerung an, die sie selbst anzeigen', () => {
        const submit = vi.fn();
        for (const fractal of FRACTAL_NAMES) {
            const form = createTargetForm(createProblemList(), () => fractal, submit);
            const factors = Array.from({ length: 200 }, (_, index) => 1 + 0.045 * index);
            for (const zoom of [
                0,
                ...factors.flatMap((one) => [one, one * 1e3, one * 1e12]),
                1e300,
            ]) {
                const region = createRegion({ re: 0n, im: 0n }, spanOf(fractal, zoom));
                form.fill(region, magnification(fractal, region));
                submit.mockClear();
                form.submit();
                expect(submit, `${fractal}, ${zoom}×`).toHaveBeenCalledOnce();
            }
        }
    });

    it.each([
        [
            'dem Reiter',
            () => {
                openTab('image');
            },
        ],
        [
            'dem Ausschalten',
            () => {
                view.reset();
            },
        ],
    ])('nehmen ihre Fehler mit %s mit', (_, leave) => {
        openTab('data');
        type('target-re', 'abc');
        view.execute();
        expect(problems()).toHaveLength(1);
        leave();
        expect(problems()).toEqual([]);
        openTab('data');
        expect(input('target-re').value).toBe('−0.65');
        expect(input('target-re').hasAttribute('aria-invalid')).toBe(false);
    });

    it('stehen neben der Julia-Konstante, die mit ihren Feldern verschwindet', async () => {
        const wrongSeed = 'Julia-Konstante, Realteil: „0,3x“ ist keine gültige Zahl.';
        const wrongTarget = 'Mittelpunkt, Realteil: „abc“ ist keine gültige Zahl.';
        choose('kind', 'julia');
        type('seed-re', '0,3x');
        openTab('data');
        type('target-re', 'abc');
        view.execute();
        expect(problems()).toEqual([wrongSeed, wrongTarget]);
        expect(explanationOf('seed-re')).toBe(wrongSeed);
        expect(explanationOf('target-re')).toBe(wrongTarget);

        openTab('image');
        FakeWorker.isAutomatic = false;
        press('+');
        await until(() => FakeWorker.busy.length > 0);
        crash();
        expect(problems()).toEqual([
            wrongSeed,
            'Das Bild konnte nicht berechnet werden. Die Taste = versucht es noch einmal.',
        ]);
        choose('kind', 'mandelbrot');
        expect(problems()).toEqual([]);
        choose('kind', 'julia');
        expect(input('seed-re').value).toBe('−0.8');
        expect(input('seed-re').hasAttribute('aria-invalid')).toBe(false);
    });

    it('nennen auch bei der Julia-Konstante den Fehler, aber nicht während des Tippens', () => {
        choose('kind', 'julia');
        for (const unfinished of ['', '−', '-.', '1e', '2,5e-']) {
            type('seed-re', unfinished);
            expect(input('seed-re').getAttribute('aria-invalid')).toBe('true');
            expect(problems()).toEqual([]);
        }
        const wrong = 'Julia-Konstante, Realteil: „0,3x“ ist keine gültige Zahl.';
        type('seed-re', '0,3x');
        expect(problems()).toEqual([wrong]);
        // Der Fehler ist auch in den anderen Reitern zu sehen.
        openTab('data');
        expect(problems()).toEqual([wrong]);
        type('seed-re', '0,3');
        expect(problems()).toEqual([]);
        expect(input('seed-re').hasAttribute('aria-invalid')).toBe(false);
    });
});

describe('Fehler im Worker', () => {
    it('werden gemeldet, bis ein neuer Versuch gelingt', async () => {
        FakeWorker.isAutomatic = false;
        press('+');
        await until(() => FakeWorker.busy.length > 0);
        find('[data-fractal-search]').click();
        expect(message()).toBe('Bitte warten, bis das Bild fertig ist.');
        crash();
        expect(problems()).toEqual([
            'Das Bild konnte nicht berechnet werden. Die Taste = versucht es noch einmal.',
        ]);
        expect(message()).toBe('');
        expect(canvas().getAttribute('aria-busy')).toBe('false');
        expect(find('.fractal-progress').hidden).toBe(true);
        openTab('data');
        expect(text('#fractal-panel-data')).toContain('Zu diesem Bild gibt es keine Daten.');
        openTab('image');

        FakeWorker.isAutomatic = true;
        view.execute();
        expect(problems()).toEqual([]);
        await ready();
        expect(readout()).toContain('It.');
    });

    it('beenden Export, Untersuchung und Suche mit einer Meldung', async () => {
        FakeWorker.isAutomatic = false;
        find('[data-fractal-search]').click();
        crash();
        expect(message()).toBe('Die Suche ist gescheitert.');
        await settle(3);

        press('Enter');
        crash();
        expect(message()).toBe('Der Punkt konnte nicht untersucht werden.');
        openTab('point');
        expect(text('#fractal-panel-point')).toContain('konnte nicht untersucht werden');
        await settle(3);

        openTab('data');
        const button = find<HTMLButtonElement>('[data-fractal-large]');
        const isBusy = (): boolean => button.getAttribute('aria-disabled') === 'true';
        button.click();
        expect(isBusy()).toBe(true);
        await until(() => FakeWorker.busy.length > 0);
        crash();
        await until(() => !isBusy());
        expect(button.textContent).toBe('Bild in 4K speichern');
        expect(problems()).toEqual(['Das Bild konnte nicht gespeichert werden.']);
        expect(browser.downloads).toEqual([]);
        // Mit dem nächsten Bild ist die Meldung überholt.
        openTab('image');
        press('+');
        expect(problems()).toEqual([]);
    });
});

describe('Bild', () => {
    it('trägt beim Speichern den Namen der Menge, die darauf ist', async () => {
        press('+');
        find('[data-fractal-export]').click();
        choose('kind', 'tricorn');
        await until(() => browser.downloads.length > 0);
        expect(browser.downloads).toEqual(['fraktal-tricorn.png']);
    });

    it('trägt ihn auch, wenn während des großen Exports eine andere gewählt wird', async () => {
        // Ein schmaler Streifen, damit die 3840 Bildpunkte breite Fassung schnell fertig ist.
        browser.size = { width: 48, height: 1 };
        browser.resize();
        await ready();
        const isExporting = (): boolean =>
            FakeWorker.log.some(
                (entry) => entry.type === 'tile' && entry.input.size.width === 3840,
            );
        openTab('data');
        find('[data-fractal-large]').click();
        await until(isExporting);
        choose('kind', 'tricorn');
        await until(() => browser.downloads.length > 0);
        expect(browser.downloads).toEqual(['fraktal-mandelbrot-4k.png']);
    });

    it('meldet, wenn der Browser das Vollbild ablehnt', async () => {
        const refuse = (): Promise<void> =>
            Promise.reject(new TypeError('Permissions check failed'));
        const stage = find('#fractal-panel-image');
        // jsdom kennt kein Vollbild.
        for (const element of [null, stage]) {
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                value: element,
            });
            Object.assign(stage, { requestFullscreen: refuse });
            Object.assign(document, { exitFullscreen: refuse });
            find('[data-fractal-fullscreen]').click();
            await settle(2);
            expect(message()).toBe('Der Browser hat den Wechsel des Vollbilds abgelehnt.');
            press('+');
            expect(message()).toBe('');
        }
        // Klappt der Wechsel danach doch, ist auch die Meldung überholt.
        find('[data-fractal-fullscreen]').click();
        await settle(2);
        expect(message()).not.toBe('');
        stage.dispatchEvent(new Event('fullscreenchange'));
        expect(message()).toBe('');
        Reflect.deleteProperty(document, 'fullscreenElement');
        Reflect.deleteProperty(document, 'exitFullscreen');
    });

    it('bricht beim Ausschalten jeden Export ab, und die Taste ist wieder frei', async () => {
        browser.size = { width: 48, height: 1 };
        browser.resize();
        await ready();
        const exported = (): number =>
            FakeWorker.log.filter(
                (entry) => entry.type === 'tile' && entry.input.size.width === 3840,
            ).length;
        openTab('data');
        const button = find<HTMLButtonElement>('[data-fractal-large]');
        button.click();
        await until(() => button.textContent.startsWith('4K: '));
        expect(exported()).toBeGreaterThan(0);
        view.reset();
        expect(button.textContent).toBe('Bild in 4K speichern');
        expect(button.hasAttribute('aria-disabled')).toBe(false);
        const count = exported();
        // Auch ein Export, der noch auf das Bild wartet, bekommt nicht das nächste.
        press('+');
        find('[data-fractal-export]').click();
        view.reset();
        await ready();
        await settle();
        expect(browser.downloads).toEqual([]);
        expect(problems()).toEqual([]);
        expect(exported()).toBe(count);

        openTab('data');
        button.click();
        expect(button.getAttribute('aria-disabled')).toBe('true');
        await until(() => browser.downloads.length > 0);
        expect(browser.downloads).toEqual(['fraktal-mandelbrot-4k.png']);
        await until(() => !button.hasAttribute('aria-disabled'));
    });

    it('gilt beim Umfärben als beschäftigt, bis die letzte Wahl ganz zu sehen ist', async () => {
        const paintsAtRest: number[] = [];
        const setAttribute = canvas().setAttribute.bind(canvas());
        vi.spyOn(canvas(), 'setAttribute').mockImplementation((name, value) => {
            if (name === 'aria-busy' && value === 'false') paintsAtRest.push(browser.paints.length);
            setAttribute(name, value);
        });
        choose('palette', 'fire');
        choose('shading', 'relief');
        await settle();
        expect(canvas().getAttribute('aria-busy')).toBe('false');
        expect(paintsAtRest).toEqual([browser.paints.length]);
    });

    it('bleibt unberührt, wenn eine Bewegung nichts ändert', async () => {
        choose('place', 'Dreieck im Tricorn');
        await ready();
        const count = sent('tile');
        const wheel = (options: WheelEventInit): void => {
            canvas().dispatchEvent(new WheelEvent('wheel', { cancelable: true, ...options }));
        };
        wheel({ deltaX: 120 });
        await settle();
        expect(sent('tile')).toBe(count);
        expect(find<HTMLSelectElement>('[data-fractal-place]').value).toBe('Dreieck im Tricorn');

        // Weiter hinaus als bis zur größten Ansicht geht es nicht.
        for (let step = 0; step < 4; step += 1) wheel({ deltaY: 1500, clientX: 24, clientY: 16 });
        await ready();
        const limit = sent('tile');
        wheel({ deltaY: 500, clientX: 24, clientY: 16 });
        await settle();
        expect(sent('tile')).toBe(limit);
    });

    it('folgt der Auflösung, auch wenn die Größe in CSS-Pixeln gleich bleibt', async () => {
        expect([canvas().width, canvas().height]).toEqual([48, 32]);
        for (const [ratio, width] of [
            [2, 96],
            [1.25, 60],
            [1, 48],
        ] as const) {
            browser.changeResolution(ratio);
            await until(() => canvas().width === width);
            await ready();
        }
    });

    it('nennt einen einzelnen Messpunkt in der Einzahl', async () => {
        choose('quality', '1');
        openTab('data');
        await until(() => factsIn('data').has('Aufwand'));
        expect(factsIn('data').get('Aufwand')).toContain('48 × 32 Bildpunkte, je 1 Messpunkt,');
        choose('quality', '4');
        await until(() => factsIn('data').get('Aufwand')?.includes('je 4 Messpunkte,') === true);
    });

    it('nennt eine Fläche, die offene Punkte mitzählt, nur als Obergrenze', async () => {
        view.open?.('f=burningShip&re=-0.45&im=0.5&d=1.25');
        openTab('data');
        await until(() => factsIn('data').has('Fläche im Bild'));
        expect(factsIn('data').get('Fläche im Bild')).toMatch(/^höchstens ≈ \d/);
    });

    it('nennt die Grenze, bis zu der die Vorschau vergeblich gesucht hat', async () => {
        choose('kind', 'julia');
        typeSeed('0.25', '0');
        openTab('data');
        type('target-re', '0.01');
        type('target-im', '0.003');
        type('target-zoom', '6.5');
        view.execute();
        openTab('data');
        await until(() => factsIn('data').has('Iterationsgrenze'));
        expect(factsIn('data').get('Unentschieden')).toBe('100 %');
        expect(factsIn('data').get('Iterationsgrenze')).toBe(
            '1040; auch 66560 Schritte entscheiden in der Vorschau nichts',
        );
    });

    it('ist nach dem Abbruch einer langen Rechnung sofort wieder an der Reihe', async () => {
        FakeWorker.isAutomatic = false;
        browser.size = { width: 96, height: 64 };
        browser.resize();
        // Die Vorschau ist ein einziger Auftrag; erst die Kacheln belegen alle Worker.
        await until(() => {
            const { busy } = FakeWorker;
            if (busy.length < 3) for (const worker of busy) worker.answer();
            return busy.length === 3;
        });
        const stuck = FakeWorker.busy;
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        press('+');
        browser.drawFrame();
        vi.advanceTimersByTime(GRACE_MS);
        vi.useRealTimers();
        FakeWorker.isAutomatic = true;
        await until(() => stuck.every(({ isTerminated }) => isTerminated));
        await ready();
        expect(readout()).toContain('1.6×');
    });
});

describe('Vorschau im Reiter „Punkt“', () => {
    const preview = (): HTMLCanvasElement => find<HTMLCanvasElement>('.fractal-preview');
    const isPainted = (): boolean => browser.paints.some(({ canvas: used }) => used === preview());

    it('erscheint auch, wenn das Ergebnis im verlassenen Modus eintrifft', async () => {
        openTab('point');
        find('#fractal-panel-point button').click();
        find('#view6').hidden = true;
        await examined();
        await settle();
        expect(isPainted()).toBe(false);
        find('#view6').hidden = false;
        view.activate();
        await until(isPainted);
    });

    it('zeigt zu jedem Punkt nur dessen eigene Bahn', async () => {
        const paths = (): (string | null)[] =>
            [...document.querySelectorAll('.fractal-preview-frame svg polyline')].map((line) =>
                line.getAttribute('points'),
            );
        press('Enter');
        openTab('point');
        await examined();
        const [first, ...others] = paths();
        expect(others).toEqual([]);
        openTab('image');
        press('ArrowLeft');
        press('Enter');
        openTab('point');
        await examined();
        expect(paths()).toHaveLength(1);
        expect(paths()[0]).not.toBe(first);
        choose('palette', 'fire');
        expect(paths()).toHaveLength(1);
    });

    it('übernimmt die Farben eines geöffneten Links', async () => {
        openTab('point');
        find('#fractal-panel-point button').click();
        await examined();
        await settle();
        const colorsOf = (): string => {
            const paint = browser.paints.findLast(({ canvas: used }) => used === preview());
            return String(paint?.image.data.slice(0, 4));
        };
        const before = colorsOf();
        view.open?.('f=mandelbrot&re=-0.65&im=0&d=2.6&p=fire&s=smooth');
        await settle();
        expect(factsIn('point').get('Ergebnis')).toBe('in der Menge');
        expect(colorsOf()).not.toBe(before);
    });

    it('folgt Größe und Auflösung', async () => {
        openTab('point');
        find('#fractal-panel-point button').click();
        await examined();
        await until(isPainted);
        expect(preview().width).toBe(16);
        browser.changeResolution(2);
        expect(preview().width).toBe(32);
        browser.previewSize = { width: 20, height: 20 };
        browser.resize();
        expect(preview().width).toBe(40);
    });
});

describe('Bewegung', () => {
    const advance = (milliseconds: number): void => {
        browser.now += milliseconds;
        browser.drawFrame();
    };

    it('ist am Ziel, sobald ein anderer Reiter das Bild verdeckt', async () => {
        browser.prefersReducedMotion = false;
        choose('place', 'Elefantental');
        advance(0);
        advance(400);
        expect(readout()).not.toContain('233×');
        openTab('data');
        expect(input('target-re').value).toBe('0.2925');
        expect(input('target-zoom').value).toBe('233.3');
        advance(200);
        expect(input('target-re').value).toBe('0.2925');
        await ready();
        expect(readout()).toContain('0.2925 + 0.0149i · 233×');
    });

    it('stellt nach einem langsamen Doppelklick den alten Punkt wieder her', async () => {
        press('Enter');
        await until(() => message() !== '');
        const before = message();
        const { left } = marker().style;
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const click = (): void => {
            const at = { clientX: 2, clientY: 2, pointerId: 1, button: 0 };
            canvas().dispatchEvent(new PointerEvent('pointerdown', at));
            canvas().dispatchEvent(new PointerEvent('pointerup', at));
        };
        canvas().setPointerCapture = () => undefined;
        click();
        vi.advanceTimersByTime(400);
        expect(marker().style.left).toBe('2px');
        click();
        canvas().dispatchEvent(new MouseEvent('dblclick', { clientX: 24, clientY: 16 }));
        vi.useRealTimers();
        await ready();
        await settle();
        expect(readout()).toContain('2.5×');
        expect(message()).toBe(before);
        expect(marker().style.left).toBe(left);
    });
});

describe('Fokus', () => {
    const pressButton = (selector: string, label: string): void => {
        const target = [...document.querySelectorAll<HTMLElement>(`${selector} button`)].find(
            ({ textContent }) => textContent === label,
        );
        if (target === undefined) throw new Error(`Nicht gefunden: ${label}`);
        target.focus();
        target.click();
    };

    it('bleibt im Reiter „Punkt“, wenn die Untersuchung ihn neu aufbaut', async () => {
        openTab('point');
        pressButton('#fractal-panel-point', 'Bildmitte untersuchen');
        expect(document.activeElement).toBe(find('#fractal-panel-point'));
        await examined();
        expect(document.activeElement).toBe(find('#fractal-panel-point'));
    });

    it.each(['Julia-Menge öffnen', 'Zum Zentrum'])('geht mit „%s“ zum Bild', async (label) => {
        openTab('point');
        pressButton('#fractal-panel-point', 'Bildmitte untersuchen');
        await examined();
        pressButton('#fractal-panel-point', label);
        expect(document.activeElement).toBe(canvas());
    });

    it('geht mit „Hinfahren“ und mit der Eingabetaste im Zielfeld zum Bild', () => {
        openTab('data');
        pressButton('#fractal-panel-data', 'Hinfahren');
        expect(document.activeElement).toBe(canvas());
        openTab('data');
        input('target-zoom').focus();
        input('target-zoom').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(document.activeElement).toBe(canvas());
    });

    it('bleibt auf „Bild in 4K speichern“, das so lange keinen zweiten Auftrag annimmt', async () => {
        FakeWorker.isAutomatic = false;
        openTab('data');
        const button = find<HTMLButtonElement>('[data-fractal-large]');
        button.focus();
        button.click();
        // Gesperrt gäbe der Browser den Fokus an die Seite ab.
        expect(button.disabled).toBe(false);
        expect(button.getAttribute('aria-disabled')).toBe('true');
        await until(() => FakeWorker.busy.length > 0);
        button.click();
        expect(document.activeElement).toBe(button);
        crash();
        await until(() => !button.hasAttribute('aria-disabled'));
        await settle(3);
        // Ein zweiter Auftrag finge jetzt an, sobald der erste gescheitert ist.
        expect(FakeWorker.busy).toEqual([]);
        expect(document.activeElement).toBe(button);
    });

    it('geht zur Auswahl des Fraktals, wenn die Felder der Konstante verschwinden', () => {
        choose('kind', 'julia');
        type('seed-re', 'abc');
        input('seed-re').focus();
        choose('kind', 'mandelbrot');
        expect(document.activeElement).toBe(find('[data-fractal-kind]'));
    });

    it('bleibt bei Reitern und fremden Tasten, wo er ist', () => {
        find('#fractal-tab-point').focus();
        openTab('point');
        expect(document.activeElement).toBe(find('#fractal-tab-point'));
        view.reset();
        expect(document.activeElement).toBe(find('#fractal-tab-point'));
    });
});
