import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Viewport } from '../../src/core/curve/sampling.ts';
import type { PlotChart } from '../../src/plot/chart.ts';
import * as evaluation from '../../src/plot/evaluate.ts';
import type { PlotScene } from '../../src/plot/scene.ts';
import type { Step } from '../../src/plot/viewport.ts';
import * as studies from '../../src/plot/study.ts';
import {
    click,
    environment,
    mountApp,
    openTab,
    press,
    pressKeys,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';

/** Graph ohne Canvas: Er merkt sich, was er zeigen soll. */
class FakeChart implements PlotChart {
    static #created: FakeChart[] = [];
    /** Ausschnitt, den der Nutzer gewählt hätte */
    moved: Viewport | null;
    scene: PlotScene;
    revealed: (readonly [number, number])[] = [];
    steps: (readonly [step: Step, count: number | undefined])[] = [];
    resets = 0;
    isDestroyed = false;
    readonly pick: (x: number) => void;

    readonly #canvas: HTMLCanvasElement;

    constructor(
        canvas: HTMLCanvasElement,
        scene: PlotScene,
        view: Viewport | null,
        pick: (x: number) => void,
    ) {
        this.#canvas = canvas;
        this.scene = scene;
        this.moved = view;
        this.pick = pick;
        FakeChart.#created.push(this);
    }

    /** Graphen dieser Seite; die Ansichten früherer Tests hören noch auf das Farbschema. */
    static get all(): FakeChart[] {
        return FakeChart.#created.filter((chart) => chart.#canvas.isConnected);
    }

    static get last(): FakeChart {
        const chart = FakeChart.all.at(-1);
        if (chart === undefined) throw new Error('Noch kein Graph');
        return chart;
    }

    show(scene: PlotScene): void {
        this.scene = scene;
    }
    reveal(x: number, y: number): void {
        this.revealed.push([x, y]);
    }
    steer(step: Step, count?: number): void {
        this.steps.push([step, count]);
    }
    resetZoom(): void {
        this.resets += 1;
    }
    resize(): void {
        // Ohne Canvas gibt es nichts anzupassen.
    }
    movedView(): Viewport | null {
        return this.moved;
    }
    destroy(): void {
        this.isDestroyed = true;
    }
    toBlob(): Promise<Blob> {
        return Promise.resolve(new Blob());
    }
}

vi.mock('../../src/plot/chart.ts', () => ({
    createPlotChart: (
        canvas: HTMLCanvasElement,
        scene: PlotScene,
        view: Viewport | null,
        pick: (x: number) => void,
    ) => new FakeChart(canvas, scene, view, pick),
}));

const TERM = '[data-plot-expr]';
const FROM = '[data-plot-min]';
const TO = '[data-plot-max]';
const PLACE = '[data-plot-inspect-x]';
const VALUES = '[data-plot-inspect-out]';
const STATUS = '[data-plot-status]';
const DISCUSSION = '#plot-panel-discussion';

const valueOf = (selector: string): string => query<HTMLInputElement>(selector).value;
const finishStudy = (): void => {
    vi.advanceTimersByTime(10);
};
const plot = (source: string, from = '-10', to = '10'): void => {
    type(from, FROM);
    type(to, TO);
    type(source, TERM);
    click('[data-plot-show]');
    finishStudy();
};
const calculate = (source: string): void => {
    openTab('STD');
    type(source);
    click('#execute');
    openTab('PLOT');
};
const isInvalid = (selector: string): boolean =>
    query(selector).getAttribute('aria-invalid') === 'true';
const tableRows = (): string[] => {
    click('#plot-tab-values');
    return [...document.querySelectorAll('.plot-values tbody tr')].map((row) =>
        [...row.children].map(({ textContent }) => textContent).join(' '),
    );
};
const copied = async (): Promise<string> => {
    const writeText = vi.fn<(content: string) => Promise<void>>(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText }, language: 'de' });
    click(`${DISCUSSION} .report-export button`);
    await Promise.resolve();
    return writeText.mock.lastCall?.[0] ?? '';
};

beforeEach(async () => {
    mountApp('#plot');
    await vi.waitFor(() => query(TERM), { timeout: 20_000 });
});
afterEach(unmountApp);

describe('Stelle x', () => {
    it('nennt an Polen keinen Wert und an Nullstellen genau 0', () => {
        plot('tan(x)', '-π', 'π');
        type('π/2', PLACE);
        expect(text(VALUES)).toBe('f(π/2) nicht definiert');
        type('π', PLACE);
        expect(text(VALUES)).toBe('f(π)=0');
        expect(FakeChart.last.scene.inspection?.points[0]?.y).toBe(0);
        type('', PLACE);
        expect(text(VALUES)).toBe('–');
        expect(FakeChart.last.scene.inspection).toBeNull();
    });

    it.each([
        ['abc', 'Stelle x: Unbekannter Name „abc“. Die Variable heißt x.'],
        ['x', 'Stelle x darf kein x enthalten'],
        ['1/0', 'Stelle x: Division durch null'],
        ['√(-1)', 'Stelle x: Wurzel aus einer negativen Zahl'],
        ['1E400', 'Stelle x ist zu groß'],
        ['Ans', 'Stelle x: ANS ist noch nicht verfügbar'],
    ])('nennt sich in der Meldung, wenn „%s“ keine Stelle ist', (source, message) => {
        plot('x²');
        type(source, PLACE);
        expect(text(VALUES)).toBe(message);
        expect(isInvalid(PLACE)).toBe(true);
        expect(FakeChart.last.scene.inspection).toBeNull();
        // Ein Klick auf eine Zusatzkurve nimmt die Meldung nicht weg.
        click('[data-plot-layer="first"]');
        expect(text(VALUES)).toBe(message);
        click('[data-plot-layer="first"]');
        type('3', PLACE);
        expect(text(VALUES)).toBe('f(3)=9');
        expect(isInvalid(PLACE)).toBe(false);
        type(source, PLACE);
        type('', PLACE);
        expect(text(VALUES)).toBe('–');
        expect(query(PLACE).hasAttribute('aria-invalid')).toBe(false);
    });

    it('meldet eine unfertige Stelle erst, wenn die Eingabe zu Ende ist', () => {
        plot('x²');
        for (const finish of [
            () => press(query(PLACE), 'Enter'),
            () => query(PLACE).dispatchEvent(new FocusEvent('blur')),
        ]) {
            type('2+', PLACE);
            expect(text(VALUES)).toBe('–');
            expect(isInvalid(PLACE)).toBe(false);
            finish();
            expect(text(VALUES)).toBe('Stelle x: Ausdruck unvollständig');
            expect(isInvalid(PLACE)).toBe(true);
        }
        click('[data-plot-show]');
        expect(isInvalid(PLACE)).toBe(true);
        FakeChart.last.pick(1.5);
        expect(text(VALUES)).toBe('f(1.5)=2.25');
        expect(isInvalid(PLACE)).toBe(false);
        query('#plot-canvas').dispatchEvent(new MouseEvent('dblclick'));
        expect(valueOf(PLACE)).toBe('2+');
        expect(isInvalid(PLACE)).toBe(true);
        click('#clear');
        expect(isInvalid(PLACE)).toBe(false);
    });

    it('hält die Eingabe nicht für beendet, solange sie mit den Tasten weitergeht', () => {
        plot('x²');
        type('2+', PLACE);
        const leaveTo = (selector: string): void => {
            const relatedTarget = query(selector);
            query(PLACE).dispatchEvent(new FocusEvent('blur', { relatedTarget }));
        };
        leaveTo('.btn[data-value="3"]');
        expect(text(VALUES)).toBe('–');
        expect(isInvalid(PLACE)).toBe(false);
        leaveTo('[data-plot-layer="first"]');
        expect(text(VALUES)).toBe('Stelle x: Ausdruck unvollständig');
        expect(isInvalid(PLACE)).toBe(true);
    });

    it('übernimmt einen Klick und nimmt ihn beim Doppelklick zurück', () => {
        plot('x²');
        type('√2', PLACE);
        FakeChart.last.pick(1.25);
        expect(valueOf(PLACE)).toBe('1.25');
        expect(text(VALUES)).toBe('f(1.25)=1.5625');
        query('#plot-canvas').dispatchEvent(new MouseEvent('dblclick'));
        expect(valueOf(PLACE)).toBe('√2');
        expect(text(VALUES)).toBe('f(√2)=2');
        expect(FakeChart.last.resets).toBe(1);
    });

    it('meint nach dem Doppelklick mit Ans wieder das neue Ergebnis', () => {
        calculate('2');
        plot('x²');
        type('Ans', PLACE);
        FakeChart.last.pick(1.25);
        query('#plot-canvas').dispatchEvent(new MouseEvent('dblclick'));
        expect(text(VALUES)).toBe('f(2)=4');
        calculate('5');
        expect(text(VALUES)).toBe('f(5)=25');
    });

    it('zeigt weit draußen genug Ziffern', () => {
        plot('x', '1000000', '1000001');
        FakeChart.last.pick(1000000.349);
        expect(valueOf(PLACE)).toBe('1000000.349');
        expect(text(VALUES)).toBe('f(1000000.349)=1000000.349');
        expect(new Set(tableRows()).size).toBe(21);
        expect(tableRows()[1]).toBe('1000000.05 1000000.05');
    });

    it('zeigt Punkte der Diskussion mit ihrem genauen Wert im Graphen', () => {
        plot('x³ − 3x', '-3', '3');
        click('#plot-tab-discussion');
        const badge = query(`${DISCUSSION} [data-plot-badge="N"]`);
        badge.focus();
        badge.click();
        expect(valueOf(PLACE)).toBe('-1.73205080757');
        expect(text(VALUES)).toBe('f(−√3)=0');
        expect(FakeChart.last.revealed).toEqual([[-Math.sqrt(3), 0]]);
        expect(document.activeElement?.id).toBe('plot-canvas');
        // Auch andere Ansichten derselben Stelle rechnen nicht mit dem gerundeten Text.
        click('[data-plot-layer="first"]');
        expect(text(VALUES)).toBe('f(−√3)=0 · f′(−√3)=6');
        click('[data-plot-show]');
        expect(text(VALUES)).toContain('f(−√3)=0');
        finishStudy();
        click(`${DISCUSSION} [data-plot-badge="H"]`);
        expect(FakeChart.last.revealed.at(-1)).toEqual([-1, 2]);
    });

    // Am gerundeten Wert der Stelle ist die Höhe so steiler Funktionen nicht abzulesen.
    it('behält die Höhe aus der Liste, wenn dieselbe Funktion noch einmal gezeichnet wird', () => {
        const source = '(e^x-x^9)²+4·(e^x-x^9)+5';
        plot(source, '28', '33');
        click(`${DISCUSSION} [data-plot-badge="T"]`);
        expect(text(VALUES)).toBe('f(30.8673)≈1');
        click('[data-plot-show]');
        expect(text(VALUES)).toBe('f(30.8673)≈1');
        plot('x²', '28', '33');
        expect(text(VALUES)).toMatch(/^f\(30\.8673\)≈952\.78/);
    });

    it('unterscheidet Punkte, die auf derselben Gleitkommazahl liegen', () => {
        plot('(x^x-10^15)²-4', '10', '16');
        click(`${DISCUSSION} [data-plot-badge="T"]`);
        expect(text(VALUES)).toBe('f(13.3339)≈−4');
    });

    it('steuert Pole und Schnittpunkte an', () => {
        plot('1/(x-1); x');
        click(`${DISCUSSION} [data-plot-badge="P"]`);
        expect(FakeChart.last.revealed.at(-1)).toEqual([1, NaN]);
        click(`${DISCUSSION} [data-plot-badge="Q"]`);
        const [x = NaN, y = NaN] = FakeChart.last.revealed.at(-1) ?? [];
        expect(x).toBeCloseTo((1 - Math.sqrt(5)) / 2, 12);
        expect(y).toBeCloseTo(x, 12);
    });
});

describe('Ausschnitt', () => {
    const moved = { from: -1, to: 1, low: -2, high: 2 };

    it('lässt sich auch ohne Ziehen und ohne zweiten Finger wählen', () => {
        plot('x³ − 3x', '-3', '3');
        const tools = query('#view3 [role="group"][aria-label="Ausschnitt"]');
        const labels = [...tools.children].map((tool) => tool.getAttribute('aria-label'));
        expect(labels).toEqual([
            'Ausschnitt nach links',
            'Ausschnitt nach oben',
            'Ausschnitt nach unten',
            'Ausschnitt nach rechts',
            'Vergrößern',
            'Verkleinern',
        ]);
        for (const tool of tools.children) (tool as HTMLElement).click();
        expect(FakeChart.last.steps.map(([step]) => step)).toEqual([
            'left',
            'up',
            'down',
            'right',
            'in',
            'out',
        ]);
    });

    it('bleibt beim Wechsel des Farbschemas erhalten, auch hinter einem anderen Reiter', () => {
        const browserColor = (): string | null =>
            query('meta[name="theme-color"]').getAttribute('content');
        const colorBefore = browserColor();
        plot('x³ − 3x', '-3', '3');
        const first = FakeChart.last;
        first.moved = moved;
        // Der Schalter selbst, sonst bliebe unbemerkt, wenn er niemandem Bescheid sagt.
        click('#theme-toggle');
        expect(browserColor()).not.toBe(colorBefore);
        expect(first.isDestroyed).toBe(true);
        expect(FakeChart.last).not.toBe(first);
        expect(FakeChart.last.moved).toEqual(moved);
        click('#plot-tab-values');
        click('#theme-toggle');
        click('#theme-toggle');
        expect(FakeChart.all).toHaveLength(2);
        click('#plot-tab-graph');
        expect(FakeChart.last.moved).toEqual(moved);
        click('[data-plot-show]');
        expect(FakeChart.last.moved).toBeNull();
    });
});

describe('Meldungen', () => {
    it.each([
        ['abc', '10', 'x²', [FROM], /^„von“: /],
        ['-10', 'x', 'x²', [TO], /„bis“/],
        ['', '10', 'x²', [FROM], /„von“ fehlt/],
        ['-10', '1E400', 'x²', [TO], /„bis“ ist zu groß/],
        ['5', '1', 'x²', [FROM, TO], /Intervall ungültig/],
        ['1', '1+1E-15', 'x²', [FROM, TO], /zu schmal/],
        ['-10', '10', 'foo(x)', [TERM], /Unbekannter Name/],
        ['-10', '10', '', [TERM], /Bitte eine Funktion eingeben/],
        ['-10', '10', '√(-1-x²)', [TERM], /hat im Intervall keine reellen Werte/],
        ['-10', '10', 'sin(200!*x)', [TERM], /nicht genau genug berechnen/],
    ])('markieren bei [%s; %s] und „%s“ genau die Ursache', (from, to, source, fields, message) => {
        plot(source, from, to);
        expect(text(STATUS)).toMatch(message);
        expect([TERM, FROM, TO].filter(isInvalid).toSorted()).toEqual(fields.toSorted());
        expect(query(STATUS).classList.contains('is-warning')).toBe(false);
        for (const field of [TERM, FROM, TO]) {
            click('[data-plot-show]');
            expect(text(STATUS)).not.toBe('');
            type(valueOf(field), field);
            expect(text(STATUS)).toBe('');
            // Aus einem verborgenen Bereich würde die nächste Meldung nicht vorgelesen.
            expect(query(STATUS).hidden).toBe(false);
            expect([TERM, FROM, TO].filter(isInvalid)).toEqual([]);
        }
    });

    it('sind bei gezeichneten Kurven Hinweise und keine Fehler', () => {
        plot('√(0,0001-(x-0,013)²)');
        expect(text(STATUS)).toContain('nur in einem schmalen Teil');
        expect(isInvalid(TERM)).toBe(false);
        expect(query(STATUS).classList.contains('is-warning')).toBe(true);
        expect(FakeChart.last.scene.functions).toHaveLength(1);
        expect(document.querySelector(`${DISCUSSION} [data-plot-badge="H"]`)).not.toBeNull();
    });

    it('fassen das Ergebnis für Vorleseprogramme zusammen', () => {
        plot('x³ − 3x; x', '-3', '3');
        expect(text('[data-plot-summary]')).toBe(
            'Graph gezeichnet, gefunden: 4 Nullstellen, 2 Extrempunkte, 1 Wendepunkt, 3 Schnittpunkte.',
        );
        plot('e^x');
        expect(text('[data-plot-summary]')).toBe(
            'Graph gezeichnet, keine besonderen Punkte gefunden.',
        );
        plot('sin(100x)');
        expect(text('[data-plot-summary]')).toContain('zu viele besondere Punkte');
        plot('foo(x)');
        expect(text('[data-plot-summary]')).toBe('');
    });

    it('lassen nach einem unerwarteten Fehler keine laufende Diskussion stehen', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.spyOn(studies, 'summarize').mockReturnValue('');
        type('x', TERM);
        click('[data-plot-show]');
        expect(text(DISCUSSION)).toContain('Kurvendiskussion läuft');
        expect(query('#plot-canvas').getAttribute('aria-busy')).toBe('true');
        finishStudy();
        expect(text(DISCUSSION)).not.toContain('läuft');
        expect(query('#plot-canvas').getAttribute('aria-busy')).toBe('false');
    });
});

describe('Neue Funktion', () => {
    it('ersetzt Tabelle und Diskussion auch bei Werten jenseits der Gleitkommazahlen', () => {
        plot('x', '0', '1');
        expect(tableRows()[20]).toBe('1 1');
        plot('(1+1/x)^x', '1', '10000');
        expect(tableRows()[20]).toBe('10000 2.71815');
        click('[data-plot-export-csv]');
        expect(environment.downloads).toHaveLength(1);
        type('20000', PLACE);
        plot('1,05^x');
        expect(text(VALUES)).toBe('f(20000) zu groß');
        const title = query(`${DISCUSSION} h2`).getAttribute('aria-label');
        expect(title).toBe('f(x) = (21/20)^x');
    });

    it('lässt nach einem unerwarteten Fehler nichts von der vorigen stehen', () => {
        const errors: unknown[] = [];
        const collect = (event: ErrorEvent): void => {
            event.preventDefault();
            errors.push(event.error);
        };
        plot('x', '0', '1');
        tableRows();
        window.addEventListener('error', collect);
        const evaluate = vi.spyOn(evaluation, 'evaluateAt').mockImplementation(() => {
            throw new Error('kaputt');
        });
        plot('x²', '0', '2');
        click('#plot-tab-values');
        evaluate.mockRestore();
        window.removeEventListener('error', collect);
        expect(errors.length).toBeGreaterThan(1);
        expect(text(VALUES)).toBe('–');
        expect(document.querySelector('.plot-values')).toBeNull();
        expect(text(`${DISCUSSION} h2`)).toContain('x');
        expect(text(DISCUSSION)).not.toContain('läuft');
        // Beim nächsten Versuch kommt die Tabelle doch noch.
        expect(tableRows()[20]).toBe('2 4');
    });
});

describe('Tastenfeld und Fokus', () => {
    it('schreibt nach AC in das Feld mit der Schreibmarke', () => {
        query(FROM).focus();
        click('#clear');
        expect(document.activeElement).toBe(query(TERM));
        pressKeys('7');
        expect(valueOf(TERM)).toBe('7');
        expect(valueOf(FROM)).toBe('-10');
    });

    it('lässt den Fokus nach einem Beispiel im Graphen', () => {
        const example = query('#view3 .report-examples button');
        example.focus();
        example.click();
        expect(document.activeElement?.id).toBe('plot-canvas');
        expect(query('#plot-canvas').getAttribute('aria-label')).toMatch(
            /^Graph von x³ − 3x\. Pfeiltasten verschieben/,
        );
    });

    it('sperrt x in den Feldern für Zahlen', () => {
        const isLocked = (): boolean => query<HTMLButtonElement>('.btn[data-value="x"]').disabled;
        expect(isLocked()).toBe(false);
        for (const field of [FROM, TO]) {
            query(field).focus();
            expect(isLocked(), field).toBe(true);
        }
        plot('x²');
        query(PLACE).focus();
        expect(isLocked()).toBe(true);
        query(TERM).focus();
        expect(isLocked()).toBe(false);
    });

    it('schreibt nie in das verborgene Feld für x', () => {
        plot('x');
        query(PLACE).focus();
        // Ohne Fokuswechsel, als ließe sich der Term plötzlich nicht mehr zeichnen
        query<HTMLInputElement>(TERM).value = 'x)';
        click('#execute');
        expect(query('.plot-toolbar').hidden).toBe(true);
        pressKeys('7');
        click('[data-plot-insert="sin("]');
        expect(valueOf(PLACE)).toBe('0');
        expect(valueOf(TERM)).toContain('7');
        expect(valueOf(TERM)).toContain('sin(');
    });

    it('zeichnet mit Enter in jedem Feld', () => {
        type('x²', TERM);
        for (const field of [TERM, FROM, TO]) {
            const before = FakeChart.all.length;
            press(query(field), 'Enter');
            expect(FakeChart.all, field).toHaveLength(before + 1);
        }
    });
});

describe('ANS', () => {
    it('meint in allen Feldern dasselbe, bis neu gezeichnet wird', () => {
        calculate('2');
        type('Ans', PLACE);
        plot('Ans·x');
        expect(text(VALUES)).toBe('f(2)=4');
        calculate('5');
        expect(text(STATUS)).toContain('ANS hat sich geändert');
        expect(isInvalid(TERM)).toBe(false);
        click('[data-plot-layer="first"]');
        expect(text(VALUES)).toBe('f(2)=4 · f′(2)=2');
        type('Ans', PLACE);
        expect(text(VALUES)).toBe('f(2)=4 · f′(2)=2');
        click('#execute');
        expect(text(VALUES)).toBe('f(5)=25 · f′(5)=5');
        expect(text(STATUS)).toBe('');
    });

    it('folgt an der Stelle x dem neuen Ergebnis, wenn die Funktion ANS nicht benutzt', () => {
        calculate('2');
        type('Ans', PLACE);
        plot('x²');
        calculate('5');
        expect(text(VALUES)).toBe('f(5)=25');
        expect(text(STATUS)).toBe('');
    });

    it('nimmt an der Stelle x das neue Ergebnis, wenn es beim Zeichnen noch keines gab', () => {
        plot('x²');
        type('Ans', TO);
        type('Ans', PLACE);
        expect(text(VALUES)).toBe('Stelle x: ANS ist noch nicht verfügbar');
        calculate('5');
        expect(text(VALUES)).toBe('f(5)=25');
        expect(isInvalid(PLACE)).toBe(false);
    });

    it('setzt gerundet ein und sagt das in der Überschrift', async () => {
        calculate('x^5 = x+1');
        plot('Ans·x; x');
        const [first, second] = document.querySelectorAll(`${DISCUSSION} h2`);
        expect(first?.textContent).toContain('≈');
        expect(second?.textContent).toContain('=');
        // Aus Formelsatz bilden Browser keinen Namen.
        expect(second?.getAttribute('aria-label')).toBe('f_2(x) = x');
        const lines = (await copied()).split('\n');
        expect(lines[0]).toMatch(/^ANS ist gerundet/);
        expect(lines[2]).toBe('Intervall [−10; 10]');
        expect(lines[4]).toMatch(/^f_1\(x\) ≈ /);
    });
});

describe('Weitergeben', () => {
    it('kopiert das Intervall, auf das sich die Diskussion bezieht', async () => {
        plot('floor(x²)/3; x', '-2π', '10');
        const interval = 'Intervall [−2·π; 10]';
        expect(text(`${DISCUSSION} .report-export span`)).toBe(interval);
        // Ein geändertes Feld ändert nichts an der fertigen Diskussion.
        type('3', TO);
        const content = await copied();
        expect(content.split('\n').slice(0, 3)).toEqual([
            interval,
            '',
            expect.stringMatching(/^f/),
        ]);
        expect(content).toContain('Schnittpunkte');
    });

    it('rechnet die Wertetabelle erst, wenn man sie ansieht', () => {
        plot('x²', '0', '20');
        expect(document.querySelector('.plot-values')).toBeNull();
        expect(tableRows()[3]).toBe('3 9');
        const table = query('.plot-values');
        click('#plot-tab-graph');
        click('#plot-tab-values');
        expect(query('.plot-values')).toBe(table);
        plot('x³', '0', '20');
        expect(tableRows()[3]).toBe('3 27');
        click('#clear');
        click('#plot-tab-values');
        expect(text('#plot-panel-values')).toBe('Noch keine Wertetabelle.');
    });

    it('rechnet in Tabelle und CSV an den angezeigten Stellen', async () => {
        plot('1/(x-0.6); floor(5x)', '-1', '1');
        expect(tableRows().slice(15, 18)).toEqual(['0.5 −10 2', '0.6 – 3', '0.7 10 3']);
        click('[data-plot-export-csv]');
        const file = environment.downloads.at(-1);
        const lines = (await file?.blob.text())?.split('\r\n') ?? [];
        expect(lines[0]).toBe('x,f1,f2');
        expect(lines).toHaveLength(402);
        expect(lines).toContain('0.6,,3');
        expect(lines).toContain('0.2,-2.5,1');
        plot('tan(x)', '-π', 'π');
        expect(tableRows()[0]).toBe('−3.14159 0');
        expect(tableRows()[5]).toBe('−1.5708 –');
    });
});
