import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spentSteps } from '../../src/core/budget.ts';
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

const INPUT = '[data-trig-input]';
const input = (): HTMLInputElement => query(INPUT);
const field = (part: string): HTMLInputElement => query(`[data-trig-part="${part}"]`);
/** Formeln enthalten unsichtbare Zeichen für Vorleseprogramme und Umbrüche. */
const readable = (content: string): string =>
    content.replace(/[\u2061\u2062\u200b]/g, '').replaceAll('⋅', '·');
const headline = (): string => readable(text('[data-trig-result]'));
const message = (): HTMLElement => query('#view4 .report-message');
const handle = (): Element => query('.circle-handle');
const tab = (name: string): void => {
    click(`#trig-tab-${name}`);
};
/** Meldungen zur Eingabe kommen erst, wenn eine Weile nichts mehr getippt wird. */
const pause = (): void => {
    vi.advanceTimersByTime(1000);
};
const enter = (source: string): void => {
    type(source, INPUT);
    pause();
};
const facts = (selector: string): Record<string, string> =>
    Object.fromEntries(
        [...document.querySelectorAll(`${selector} dt`)].map((term) => [
            term.textContent,
            readable(term.nextElementSibling?.textContent ?? ''),
        ]),
    );
const rules = (): string[] =>
    [...document.querySelectorAll('#trig-panel-steps li > p')].map(
        ({ textContent }) => textContent,
    );
const clickText = (selector: string, label: string): void => {
    const button = [...document.querySelectorAll<HTMLButtonElement>(selector)].find((candidate) =>
        candidate.textContent.includes(label),
    );
    if (button === undefined) throw new Error(`Taste fehlt: ${label}`);
    button.click();
};
/** jsdom kennt keine PointerEvents und kein Layout: Kreis mit 200 × 200 Pixeln ab (0, 0). */
const point = (
    target: Element,
    name: string,
    x: number,
    y: number,
    { button = 0, pointerId = 1 } = {},
): void => {
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, button };
    target.dispatchEvent(Object.assign(new MouseEvent(name, init), { pointerId }));
};
/** Punkt am Rand des Kreises beim Winkel `degrees` */
const pointAt = (name: string, degrees: number, options = {}): void => {
    const radians = (degrees * Math.PI) / 180;
    const [x, y] = [100 + 90 * Math.cos(radians), 100 - 90 * Math.sin(radians)];
    point(handle(), name, x, y, options);
};
const prepareCircle = (): void => {
    query('.unit-circle').getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
    Object.assign(handle(), { setPointerCapture: vi.fn() });
};

beforeEach(async () => {
    mountApp('#trig');
    await vi.waitFor(() => query(INPUT), { timeout: 20_000 });
});
afterEach(unmountApp);

describe('TRIG: Winkel', () => {
    it('rechnet live und exakt in jedem Winkelmaß', () => {
        expect(input().value).toBe('30');
        expect(headline()).toBe('30°=π6≈0.523598775598');
        enter('sin(210)');
        expect(headline()).toBe('sin(210)=−0.5');
        expect(facts('.trig-values')).toEqual({
            φ: '210°III. Quadrant',
            sin: '−0.5',
            cos: '−32≈ −0.86603',
            tan: '33≈ 0.57735',
        });
        click('[data-trig-unit="GON"]');
        expect(query('[data-trig-unit="GON"]').getAttribute('aria-pressed')).toBe('true');
        expect(query('[data-trig-unit="DEG"]').getAttribute('aria-pressed')).toBe('false');
        enter('tan(50)');
        expect(headline()).toBe('tan(50)=1');
        click('[data-trig-unit="RAD"]');
        enter('cos(π/3)');
        expect(headline()).toContain('=0.5');
        // Das Winkelmaß gilt in der ganzen Sitzung.
        openTab('STD');
        expect(text('[data-std-unit]')).toBe('RAD');
    });

    it('nennt alle Lösungen einer Gleichung und zeigt sie im Kreis', () => {
        enter('sin(x) = 1/2');
        expect(headline()).toContain('x1=30°+k·360°');
        expect(headline()).toContain('x2=150°+k·360°');
        expect(document.querySelectorAll('.circle-solution')).toHaveLength(2);
        enter('tan(x) = 1');
        expect(document.querySelectorAll('.circle-solution')).toHaveLength(2);
        tab('steps');
        expect(rules()).toEqual([
            'Die Gleichung wiederholt sich mit der Periode p',
            'Lösungen in einer Periode',
            'Alle Lösungen, k ist eine ganze Zahl',
        ]);
        tab('values');
        expect(text('#trig-panel-values')).toContain('Alle Lösungen');

        enter('sin(x) = 2');
        expect(headline()).toContain('keine reelle Lösung');
        tab('circle');
        expect(query('.trig-circle').hidden).toBe(true);
        expect(text('#trig-panel-circle > p')).toBe('Kein Winkel für den Einheitskreis.');
        expect(query('#trig-panel-circle > p').hidden).toBe(false);
        enter('sin(7x) = 0');
        expect(headline()).toContain('k·');
        enter('sin(x)² + cos(x)² = 1');
        expect(headline()).toContain('gilt für jeden Winkel');
        enter('sin(x)·csc(x) = 1');
        expect(headline()).toContain(
            'gilt für alle x, für die beide Seiten definiert sind: sin(x)≠0',
        );
    });

    it('schränkt die Vielfachen der Periode auf den Definitionsbereich ein', () => {
        enter('cos(x) = x/x');
        expect(headline()).toContain('x=360°+k·360°');
        expect(headline()).toContain('nur für x≠0');
        tab('values');
        expect(text('#trig-panel-values')).toContain('nur für');
    });

    it('verspricht nur bei bewiesener Vollständigkeit alle Lösungen', () => {
        const solutions = (): string => text('#trig-panel-values');
        enter('sin(2x) = sin(x)');
        expect(headline()).toContain('x1=0°+k·360°');
        tab('values');
        expect(solutions()).toContain('Alle Lösungen');
        enter('x·sin(x) = 1');
        expect(headline()).toContain('numerisch gesucht, weitere Lösungen sind möglich');
        expect(solutions()).not.toContain('Alle Lösungen');
        expect(solutions()).toContain('weitere Lösungen sind möglich');
        tab('steps');
        expect(rules()).toEqual(['Lösungen']);
    });

    it('liefert zu einer Umkehrfunktion Hauptwert und alle Lösungen', () => {
        enter('cos⁻¹(−1/2)');
        expect(headline()).toMatch(/=120°$/);
        tab('steps');
        expect(rules()[0]).toBe('Die Umkehrfunktion liefert den Hauptwert');
        expect(readable(text('#trig-panel-steps'))).toContain('240°+k·360°');
    });

    it('rechnet Grad, Minuten und Sekunden um', () => {
        enter('30°15′20″');
        tab('values');
        const values = facts('#trig-panel-values');
        expect(values['Grad/Min./Sek.']).toBe('30° 15′ 20″');
        expect(values['Lage']).toBe('I. Quadrant');
        enter('-750');
        expect(facts('#trig-panel-values')).toMatchObject({
            'Zwischen 0 und voll': '330°',
            Bezugswinkel: '30°',
            csc: '−2',
        });
        enter('90');
        expect(facts('#trig-panel-values')).toMatchObject({
            Lage: 'auf einer Achse',
            tan: 'nicht definiert',
        });
    });

    it('unterscheidet Pole, halbe und falsche Eingaben', () => {
        enter('tan(90)');
        expect(headline()).toBe('tan(90) ist nicht definiert');
        expect(message().textContent).toBe('Tangens nicht definiert');
        expect(message().classList).toContain('is-info');
        expect(query('.trig-circle').hidden).toBe(false);
        enter('sin(');
        expect(message().textContent).toBe('Ausdruck unvollständig');
        expect(message().classList).toContain('is-info');
        expect(headline()).toBe('');
        enter('sin(30))');
        expect(message().classList).toContain('is-error');
        tab('values');
        expect(text('#trig-panel-values')).toContain('Noch kein Winkel.');
        tab('steps');
        expect(text('#trig-panel-steps')).toBe('Noch kein Rechenweg.');
    });

    it('liest die Schreibweisen aus dem Lehrbuch', () => {
        const messageAfter = (source: string): string => {
            enter(source);
            return text('#view4 > .report-message');
        };
        expect(messageAfter('sin²(x) = 1/4')).toBe('');
        expect(text('[data-trig-result]')).toContain('30°');
        expect(messageAfter('lg(100)')).toBe('');
        expect(messageAfter('30°15')).toBe('Minuten mit ′ und Sekunden mit ″ abschließen');
        expect(query('#view4 > .report-message').classList.contains('is-info')).toBe(true);
        expect(messageAfter('foo(30)')).toBe('Unbekannte Funktion: foo');
        expect(messageAfter('x+30')).toContain('x ist unbekannt');
    });

    it('hält Zahlen und Unbekannte von Winkeln getrennt', () => {
        enter('sinh(1)');
        expect(headline()).toBe('sinh(1)≈1.17520119364');
        expect(query('.trig-circle').hidden).toBe(true);
        tab('steps');
        expect(readable(text('#trig-panel-steps'))).toBe('sinh berechnen≈1.17520119364');
        enter('x² = 4');
        expect(rules()).toEqual(['Lösungen']);
        enter('cos(x)');
        expect(message().textContent).toBe(
            'x ist unbekannt. Mit = wird daraus eine Gleichung, etwa sin(x) = 1/2.',
        );
        enter('x = 45');
        expect(handle().getAttribute('aria-valuetext')).toBe('45°, I. Quadrant');
        enter('30°15′20″');
        expect(handle().getAttribute('aria-valuetext')).toBe('≈ 30.256°, I. Quadrant');
    });

    it('schreibt Lösungen, die keine Winkel sind, als Zahlen', () => {
        for (const [source, solutions] of [
            ['tan⁻¹(x) = 45', 'x=1'],
            ['cos⁻¹(x) = 0', 'x=1'],
            ['sin(30) = x', 'x=0.5'],
            ['x² = 4', 'x1=−2x2=2'],
        ] as const) {
            enter(source);
            expect(headline().split(':')[1], source).toBe(solutions);
            expect(query('.trig-circle').hidden, source).toBe(true);
        }
        enter('tanh(x) = 1/2');
        expect(headline()).toMatch(/:x=ln\(3\)2≈0\.549306144334$/);
        click('#execute');
        tab('values');
        expect(readable(text('#trig-panel-values'))).toMatch(
            /^Alle Lösungenx=ln\(3\)2≈0\.549306144334TextLaTeXVerlauf/,
        );
        expect(text('#view4 details li strong')).toBe('x = ln(3)/2 ≈ 0.549306144334');
        tab('steps');
        expect(readable(text('#trig-panel-steps'))).toBe('Lösungenx=ln(3)2≈0.549306144334');
        // Neben einem Winkel ist auch die Unbekannte einer.
        enter('x + 30° = 90');
        expect(headline()).toMatch(/:x=60°$/);
    });

    it('nennt die Unbekannte einer Identität beim Namen', () => {
        for (const [source, expected] of [
            ['arctan(x) + arctan(−x) = 0', 'gilt für jede Zahl'],
            ['(x + 1)² = x² + 2x + 1', 'gilt für jede Zahl'],
            ['sin(x)² + cos(x)² = 1', 'gilt für jeden Winkel'],
        ] as const) {
            enter(source);
            expect(headline().split(':')[1], source).toBe(expected);
        }
    });

    it('löst Gleichungen mit einem gerundeten Ans', () => {
        enter('arsinh(1)');
        click('#execute');
        enter('sin(x) = Ans');
        expect(headline().split(':')[1]).toBe('x1≈61.808504892°+k·360°x2≈118.191495108°+k·360°');
        enter('sin(Ans·x) = 0');
        expect(headline().split(':')[1]).toMatch(
            /^x1≈0°\+k·408\.4\d+°x2≈204\.2\d+°\+k·408\.4\d+°$/,
        );
        expect(headline()).not.toContain('·≈');
    });

    it('nennt in der Kopfzeile die innersten von unendlich vielen Lösungen', () => {
        enter('x·sin(x) = 0');
        expect(headline().split(':')[1]).toBe(
            'x4=−360°x5=−180°x6=0°x7=180°und 7 weitereweitere Lösungen liegen weiter außen',
        );
    });

    it('nennt nur undefiniert, was es wirklich ist', () => {
        enter('sin(30)+Ans');
        expect(headline()).toBe('');
        expect(message().textContent).toBe('ANS ist noch nicht verfügbar');
        enter('sin(30)·e^(e^30)');
        expect(headline()).toBe('');
        expect(message().textContent).toMatch(/zu groß/);
        enter('sin(30)/0');
        expect(headline()).toContain('ist nicht definiert');
    });

    it('setzt das Einheitenzeichen hinter die ganze Summe', () => {
        enter('100·√3');
        tab('values');
        expect(facts('#trig-panel-values')['Bezugswinkel']).toBe('(180−1003)°≈6.79491924311°');
        click('[data-trig-unit="RAD"]');
        enter('sin(-1)');
        tab('steps');
        expect(readable(text('#trig-panel-steps li:nth-child(2) .formula'))).toBe('2π−(2π−1)=1');
    });

    it('zeigt unter „Werte“ auch bei riesigen Winkeln dieselben Zahlen wie im Ergebnis', () => {
        click('[data-trig-unit="RAD"]');
        tab('values');
        for (const source of ['1E10', '1E15']) {
            enter(`sin(${source})`);
            const shown = facts('#trig-panel-values')['sin'];
            expect(headline().endsWith(shown ?? '?'), source).toBe(true);
        }
        expect(facts('#trig-panel-values')['Zwischen 0 und voll']).toBe('≈2.10969811707');
    });

    it('zeigt den Rechenweg über den Bezugswinkel', () => {
        enter('2·cos(930)+1');
        tab('steps');
        expect(rules().slice(0, 3)).toEqual([
            'Ganze Umdrehungen weglassen',
            'Bezugswinkel im III. Quadranten',
            'Im III. Quadranten ist cos negativ',
        ]);
        expect(rules().length).toBeGreaterThan(3);
        enter('135');
        expect(rules()).toEqual([
            'Bezugswinkel im II. Quadranten',
            'Im II. Quadranten ist sin positiv',
            'Im II. Quadranten ist cos negativ',
            'Im II. Quadranten ist tan negativ',
        ]);
    });

    it('fügt mit beiden Tastenebenen ein', () => {
        enter('');
        click('[data-trig-insert="cot("]');
        pressKeys('4', '5', ')');
        expect(headline()).toBe('cot(45)=1');
        enter('');
        click('[data-trig-shift]');
        expect(query('[data-trig-shift]').getAttribute('aria-pressed')).toBe('true');
        click('[data-trig-insert="csc("]');
        expect(query('[data-trig-shift]').getAttribute('aria-pressed')).toBe('false');
        pressKeys('3', '0');
        click('[data-trig-insert="°"]');
        pressKeys(')');
        expect(input().value).toBe('csc(30°)');
        expect(headline()).toContain('=2');
        // Steht der Fokus auf einer Taste, die beim Umschalten verschwindet, geht er zu 2nd.
        query('[data-trig-insert="cot("]').focus();
        environment.prefersReducedMotion = true;
        click('[data-trig-shift]');
        expect(document.activeElement).toBe(query('[data-trig-shift]'));
        click('[data-trig-shift]');
    });

    it('merkt sich Rechnungen mit = und gibt ANS weiter', () => {
        enter('sin(30)');
        click('#execute');
        enter('tan(x) = 1');
        press(input(), 'Enter');
        tab('values');
        expect(text('#view4 summary')).toBe('Verlauf (2)');
        const items = [...document.querySelectorAll('#view4 details li')].map(
            ({ textContent }) => textContent,
        );
        expect(items).toEqual(['tan(x) = 1  (DEG)x = 45° + k·180°', 'sin(30)  (DEG)0.5']);
        click('[data-trig-unit="RAD"]');
        clickText('#view4 details button', 'sin(30)');
        expect(input().value).toBe('sin(30)');
        expect(query('[data-trig-unit="DEG"]').getAttribute('aria-pressed')).toBe('true');
        enter('Ans+1');
        expect(headline()).toContain('46°');
        // Mehrere Winkel sind keine einzelne Zahl.
        enter('sin(x) = 1/2');
        click('#execute');
        enter('Ans·sin(30)');
        expect(headline()).toBe('');
        expect(message().textContent).toBe('Das letzte Ergebnis ist keine einzelne Zahl.');
        enter('');
        click('#execute');
        expect(text('#view4 summary')).toBe('Verlauf (3)');
    });

    it('kopiert die Rechnung oder das Dreieck als Text und LaTeX', () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        const copy = (panel: string): void => {
            for (const label of ['Text', 'LaTeX']) {
                clickText(`#trig-panel-${panel} .report-export button`, label);
            }
        };
        enter('sin(30)');
        click('#execute');
        enter('2·Ans');
        click('#execute');
        copy('values');
        enter('sin(Ans+29)');
        // Auch nach = gehört zur Zeile das ANS, mit dem gerechnet wurde, und nicht ihr Ergebnis.
        click('#execute');
        copy('values');
        expect(query('#trig-panel-values .report-export').nextElementSibling?.tagName).toBe(
            'DETAILS',
        );
        enter('sin(');
        expect(document.querySelector('#trig-panel-values .report-export')).toBeNull();
        tab('triangle');
        for (const [part, value] of [
            ['a', '1'],
            ['b', '1'],
            ['γ', '90'],
        ] as const) {
            type(value, `[data-trig-part="${part}"]`);
        }
        copy('triangle');
        expect(writeText.mock.calls).toEqual([
            ['1° = π/180 ≈ 0.0174532925199 (DEG)'],
            ['1^{\\circ} = \\frac{\\pi}{180} \\approx 0.0174532925199\\text{ (DEG)}'],
            ['sin(Ans + 29) = 0.5 (DEG, Ans = 1)'],
            ['\\sin\\left(\\text{Ans} + 29\\right) = 0.5\\text{ (DEG, }\\text{Ans} = 1\\text{)}'],
            ['a = 1, b = 1, c = √(2) ≈ 1.41421356237, α = 45°, β = 45°, γ = 90° (DEG)'],
            [
                expect.stringContaining(
                    'c = \\sqrt{2} \\approx 1.41421356237, \\alpha = 45^{\\circ}',
                ),
            ],
        ]);
    });

    it('kopiert nach einem Wechsel des Winkelmaßes weiter das ANS der Rechnung', () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        enter('1/2');
        click('#execute');
        enter('sin(Ans)');
        // Danach ist das ANS der Sitzung schon das Ergebnis dieser Zeile.
        click('#execute');
        click('[data-trig-unit="RAD"]');
        clickText('#trig-panel-values .report-export button', 'Text');
        expect(writeText.mock.calls).toEqual([['sin(Ans) ≈ 0.479425538604 (RAD, Ans = 0.5)']]);
    });

    it('rechnet mit = nicht noch einmal, was schon dasteht', () => {
        const stepsFor = (action: () => void): number => {
            const before = spentSteps();
            action();
            return spentSteps() - before;
        };
        const enterEquation = (): void => {
            enter('x·sin(x) = 3/7');
        };
        expect(stepsFor(enterEquation)).toBeGreaterThan(100_000);
        const shown = headline();
        expect(
            stepsFor(() => {
                click('#execute');
            }),
        ).toBeLessThan(1000);
        expect([headline(), text('#view4 summary')]).toEqual([shown, 'Verlauf (1)']);
        // Ein anderes Winkelmaß ergibt eine andere Rechnung.
        click('[data-trig-unit="RAD"]');
        expect(headline()).not.toBe(shown);
    });

    it('behält im Verlauf das Winkelmaß jeder Rechnung', () => {
        for (const source of ['sin(x) = 1/2', 'sin⁻¹(1/2)']) {
            enter(source);
            click('#execute');
        }
        tab('values');
        const entries = (): string[] =>
            [...document.querySelectorAll('#view4 details li strong')].map(
                ({ textContent }) => textContent,
            );
        // Die Umkehrfunktion hat ein Ergebnis, die Gleichung alle Lösungen.
        const before = ['30°', 'x_1 = 30° + k·360°, x_2 = 150° + k·360°'];
        expect(entries()).toEqual(before);
        for (const unit of ['GON', 'RAD']) {
            click(`[data-trig-unit="${unit}"]`);
            expect(entries(), unit).toEqual(before);
        }
    });

    it('hält im Verlauf Rechnungen fest, die sich mit demselben Ergebnis wieder öffnen', () => {
        const rows = (): string[] =>
            [...document.querySelectorAll('#view4 details li button')].map((row) =>
                [...row.children].map(({ textContent }) => textContent).join(' | '),
            );
        for (const source of ['20+10', '2^100', 'sin(Ans)', 'cos(Ans)', 'tan(90)']) {
            enter(source);
            click('#execute');
        }
        tab('values');
        expect(rows()).toEqual([
            'tan(90)  (DEG) | nicht definiert',
            'cos(Ans)  (DEG, Ans ≈ 0.275637355817) | ≈ 0.999988428223',
            // 2^100 mod 360 = 16; mit zwölf Ziffern wäre es 200.
            'sin((1267650600228229401496703205376))  (DEG) | ≈ 0.275637355817',
            '2^100  (DEG) | ≈ 1.26765060023·10^30°',
            '20+10  (DEG) | 30°',
        ]);
        const reopen = (label: string): void => {
            clickText('#view4 details button', label);
        };
        reopen('sin((');
        expect(headline()).toMatch(/≈0\.275637355817$/);
        enter('90');
        click('#execute');
        // „Ans“ hat in dieser Zeile seinen damaligen Wert, auch nach =.
        reopen('cos(Ans)');
        expect(input().value).toBe('cos(Ans)');
        expect(headline()).toBe('cos(Ans)≈0.999988428223');
        click('#execute');
        expect(headline()).toBe('cos(Ans)≈0.999988428223');
        expect(rows()[0]).toBe('cos(Ans)  (DEG, Ans ≈ 0.275637355817) | ≈ 0.999988428223');
        // Wer weiterschreibt, meint wieder das letzte Ergebnis.
        enter('Ans+0');
        expect(headline()).toMatch(/^≈0\.999988428223°/);
    });

    it('rechnet nach einem Ergebnis aus einem anderen Modus mit dessen ANS', () => {
        const calculate = (source: string): void => {
            openTab('STD');
            type(source);
            click('#execute');
            openTab('TRIG');
        };
        calculate('30');
        enter('sin(Ans)');
        click('#execute');
        expect(headline()).toBe('sin(Ans)=0.5');
        // Ein Ausflug ohne neues Ergebnis ändert nichts.
        openTab('STD');
        openTab('TRIG');
        expect(headline()).toBe('sin(Ans)=0.5');
        calculate('90');
        expect(headline()).toBe('sin(Ans)=1');
        click('[data-trig-unit="RAD"]');
        expect(headline()).toBe('sin(Ans)≈0.893996663601');
    });

    it('markiert nach einer Wahl aus dem Verlauf keine fremde Stelle', () => {
        enter('2·cos(60)');
        click('#execute');
        enter('sin(30)');
        press(handle() as HTMLElement, 'ArrowRight');
        tab('values');
        clickText('#view4 details button', '2·cos(60)');
        openTab('STD');
        openTab('TRIG');
        pressKeys('5');
        expect(input().value).toBe('2·cos(60)5');
    });

    it('nennt bei mehreren Lösungen, zu welcher Kreis und Werte gehören', () => {
        enter('x·sin(x) = 1');
        expect(headline()).toContain('x7≈7.58045350842°');
        expect(facts('.trig-values')['φ']).toBe('≈ 7.5805°Lösung x7I. Quadrant');
        tab('values');
        const headings = (): string[] =>
            [...document.querySelectorAll('#trig-panel-values h2')].map((heading) =>
                readable(heading.textContent),
            );
        expect(headings()).toEqual(['Winkelmaße von x7', 'Winkelfunktionen', 'Lösungen']);
        enter('sin⁻¹(0.5)');
        expect(headings()).toEqual([
            'Winkelmaße',
            'Winkelfunktionen',
            'Alle Lösungen von sin(x)=0.5',
        ]);
        tab('steps');
        expect(rules()).toEqual([
            'Die Umkehrfunktion liefert den Hauptwert',
            'Alle Winkel mit diesem Funktionswert lösen die Gleichung',
            'Die Gleichung wiederholt sich mit der Periode p',
            'Lösungen in einer Periode',
            'Alle Lösungen, k ist eine ganze Zahl',
        ]);
        // Zwischen der Hauptüberschrift und diesen fehlt keine Ebene.
        expect(document.querySelector('#view4 :is(h3, h4)')).toBeNull();
    });

    it('nennt das Winkelmaß neben der Eingabe', () => {
        const unit = (): string => text('[data-trig-angle]');
        expect(unit()).toBe('DEG');
        click('[data-trig-unit="RAD"]');
        expect(unit()).toBe('RAD');
        enter('45');
        click('#execute');
        click('[data-trig-unit="GON"]');
        expect(unit()).toBe('GON');
        tab('values');
        clickText('#view4 details button', '45');
        expect(unit()).toBe('RAD');
    });

    it('kennzeichnet die Eingabe nur zusammen mit einer Fehlermeldung', () => {
        const isMarked = (): boolean => input().getAttribute('aria-invalid') === 'true';
        type('sin(3$', INPUT);
        expect(isMarked()).toBe(false);
        pause();
        expect(message().classList).toContain('is-error');
        expect(isMarked()).toBe(true);
        // Mit dem nächsten Zeichen verschwindet beides.
        type('sin(3', INPUT);
        expect([message().textContent, isMarked()]).toEqual(['', false]);
        // Unfertiges ist beim Tippen kein Fehler, nach = schon.
        pause();
        expect(message().classList).toContain('is-info');
        expect(isMarked()).toBe(false);
        click('#execute');
        expect(message().classList).toContain('is-error');
        expect(isMarked()).toBe(true);
        // Eine Polstelle ist ein Ergebnis und kein Fehler der Eingabe.
        enter('tan(90)');
        expect(message().textContent).toContain('nicht definiert');
        expect(isMarked()).toBe(false);
    });

    it('rechnet nicht, solange eine Eingabemethode noch schreibt', () => {
        enter('45');
        const confirm = (isComposing: boolean): void => {
            const init = { key: 'Enter', isComposing, bubbles: true, cancelable: true };
            input().dispatchEvent(new KeyboardEvent('keydown', init));
        };
        confirm(true);
        expect(document.querySelector('#view4 details')).toBeNull();
        confirm(false);
        expect(text('#view4 summary')).toBe('Verlauf (1)');
    });

    it('macht nur eine rollende Kopfzeile mit der Tabulatortaste erreichbar', () => {
        const result = query('[data-trig-result]');
        expect(result.hasAttribute('tabindex')).toBe(false);
        const height = vi.spyOn(result, 'scrollHeight', 'get').mockReturnValue(300);
        enter('x·sin(x) = 1');
        expect(result.tabIndex).toBe(0);
        // Ein neues Ergebnis beginnt wieder oben.
        result.scrollTop = 40;
        enter('x·sin(x) = 2');
        expect(result.scrollTop).toBe(0);
        height.mockReturnValue(0);
        window.dispatchEvent(new Event('resize'));
        expect(result.hasAttribute('tabindex')).toBe(false);
    });

    it('lässt ein bestätigtes Ergebnis mit Ans stehen, bis sich die Eingabe ändert', () => {
        enter('5');
        click('#execute');
        enter('2+Ans');
        click('#execute');
        expect(headline()).toMatch(/^7°=/);
        openTab('STD');
        openTab('TRIG');
        expect(headline()).toMatch(/^7°=/);
        tab('triangle');
        tab('circle');
        expect(headline()).toMatch(/^7°=/);
        // Ein weiteres = rechnet mit dem letzten Ergebnis weiter.
        click('#execute');
        expect(headline()).toMatch(/^9°=/);
        click('#execute');
        expect(headline()).toMatch(/^11°=/);
        enter('2+Ans');
        expect(headline()).toMatch(/^13°=/);
        // Der Verlauf nennt den Wert von damals und rechnet auch wieder mit ihm.
        tab('values');
        clickText('#view4 details button', '2+(5)');
        expect(headline()).toMatch(/^7°=/);
    });

    it('meldet Unfertiges erst in einer Pause, mit = sofort und nie als Alarm', () => {
        expect(message().getAttribute('role')).toBe('status');
        const seen: string[] = [];
        for (const source of ['s', 'si', 'sin', 'sin(', 'sin(2', 'sin(21', 'sin(210', 'sin(210)']) {
            type(source, INPUT);
            vi.advanceTimersByTime(200);
            seen.push(message().textContent);
        }
        expect(seen.every((content) => content === '')).toBe(true);
        expect(headline()).toBe('sin(210)=−0.5');
        type('sin(', INPUT);
        expect(message().textContent).toBe('');
        pause();
        expect(message().textContent).toBe('Ausdruck unvollständig');
        // Mit dem nächsten Zeichen verschwindet die Meldung.
        type('sin(3', INPUT);
        expect(message().textContent).toBe('');
        click('#execute');
        expect(message().textContent).toBe('Ausdruck unvollständig');
        type('sin(3)', INPUT);
        pause();
        expect(message().textContent).toBe('');
    });

    it('ersetzt den Startwert mit der ersten Ziffer oder Funktion', () => {
        click('[data-trig-insert="sin("]');
        pressKeys('4', '5', ')');
        expect(input().value).toBe('sin(45)');
        for (const [keys, expected] of [
            [['5'], '5'],
            [['×', '2'], '30×2'],
            [['−', '5'], '30−5'],
            [['Ans'], 'Ans'],
        ] as const) {
            click('#power');
            click('#power');
            openTab('TRIG');
            pressKeys(...keys);
            expect(input().value).toBe(expected);
        }
        click('#power');
        click('#power');
        openTab('TRIG');
        click('[data-trig-insert="°"]');
        pressKeys('1', '5');
        click('[data-trig-insert="′"]');
        expect(input().value).toBe('30°15′');
        // Wer die Schreibmarke selbst setzt, schreibt dort weiter.
        click('#power');
        click('#power');
        openTab('TRIG');
        input().setSelectionRange(2, 2);
        pressKeys('5');
        expect(input().value).toBe('305');
    });

    it('verliert den Fokus nicht, wenn eine gedrückte Taste verschwindet', () => {
        enter('45');
        click('#execute');
        tab('values');
        // Auf Touchgeräten bekommt das Feld den Fokus nicht, sonst ginge die Tastatur auf.
        environment.prefersReducedMotion = true;
        const entry = query('#view4 details li button');
        entry.focus();
        entry.click();
        expect(document.activeElement).toBe(query('#trig-tab-values'));
        tab('circle');
        click('#clear');
        const example = query('#trig-panel-circle .report-examples button');
        example.focus();
        example.click();
        expect(document.activeElement).toBe(query('#trig-tab-circle'));
    });

    it('bietet bei leerem Feld Beispiele an und beginnt nach dem Ausschalten neu', async () => {
        const examples = query('#trig-panel-circle .report-examples');
        expect(examples.hidden).toBe(true);
        click('#clear');
        expect(input().value).toBe('');
        expect(examples.hidden).toBe(false);
        clickText('#trig-panel-circle .report-examples button', 'tan(x)');
        expect(headline()).toContain('45°+k·180°');
        click('[data-trig-unit="RAD"]');
        tab('triangle');
        type('3', '[data-trig-part="a"]');
        click('#power');
        click('#power');
        openTab('TRIG');
        await vi.waitFor(() => {
            expect(input().value).toBe('30');
        });
        expect(field('a').value).toBe('');
        expect(query('#trig-tab-circle').getAttribute('aria-selected')).toBe('true');
        expect(headline()).toBe('30°=π6≈0.523598775598');
    });
});

describe('TRIG: Einheitskreis', () => {
    const turn = (key: string): string => {
        press(handle() as HTMLElement, key);
        return input().value;
    };

    it('lässt sich mit der Tastatur drehen', () => {
        expect(handle().getAttribute('aria-valuenow')).toBe('30');
        expect(handle().getAttribute('aria-valuetext')).toBe('30°, I. Quadrant');
        expect(turn('ArrowRight')).toBe('31');
        expect(turn('ArrowUp')).toBe('32');
        expect(turn('ArrowLeft')).toBe('31');
        expect(turn('ArrowDown')).toBe('30');
        expect(turn('PageUp')).toBe('45');
        expect(turn('PageDown')).toBe('30');
        expect(turn('End')).toBe('359');
        expect(turn('ArrowRight')).toBe('0');
        expect(handle().getAttribute('aria-valuetext')).toBe('0°, auf einer Achse');
        expect(turn('Home')).toBe('0');
        expect(turn('a')).toBe('0');
    });

    it('ändert nur den Winkel und lässt die Funktion stehen', () => {
        enter('2·sin((20+10))+cos(30)');
        expect(turn('PageUp')).toBe('2·sin(45)+cos(30)');
        click('[data-trig-unit="RAD"]');
        enter('cos(π/6)');
        expect(turn('PageUp')).toBe('cos(π/4)');
        enter('π/2');
        expect(turn('ArrowUp')).toBe('91π/180');
        enter('π');
        expect(turn('PageUp')).toBe('13π/12');
        click('[data-trig-unit="GON"]');
        enter('50');
        expect(turn('PageUp')).toBe('200/3');
    });

    it('trifft in jedem Winkelmaß genau die besonderen Winkel', () => {
        click('[data-trig-unit="GON"]');
        enter('sin(1)');
        turn('Home');
        turn('PageUp');
        expect(turn('PageUp')).toBe('sin(100/3)');
        expect(headline()).toBe('sin(1003)=0.5');
        turn('PageUp');
        expect(turn('PageUp')).toBe('sin(200/3)');
        expect(headline()).toContain('=32≈');
        turn('PageUp');
        turn('PageUp');
        expect(input().value).toBe('sin(100)');
    });

    it('lässt auch Funktionen ohne Klammern und den Rest der Eingabe stehen', () => {
        for (const [source, expected] of [
            ['sin 30', 'sin(31)'],
            ['2 sin 30° + 1', '2 sin(31) + 1'],
            ['cos|−60|', 'cos(61)'],
        ] as const) {
            enter(source);
            expect(turn('ArrowRight')).toBe(expected);
        }
    });

    it('lässt den gedrehten Winkel von der nächsten Ziffer ersetzen', () => {
        turn('End');
        pressKeys('4', '5');
        expect(input().value).toBe('45');
        enter('sin(30)+1');
        turn('ArrowRight');
        pressKeys('6');
        expect(input().value).toBe('sin(6)+1');
        enter('sin(30)');
        turn('ArrowRight');
        pressKeys('+', '1');
        expect(input().value).toBe('sin(31)+1');
        enter('sin(30)');
        turn('ArrowRight');
        click('[data-trig-insert="°"]');
        expect(input().value).toBe('sin(31°)');
    });

    it('sagt jeden Schritt nur am Zeiger an', () => {
        const live = (): string | null => query('[data-trig-result]').getAttribute('aria-live');
        expect(live()).toBeNull();
        (handle() as HTMLElement).focus();
        turn('ArrowRight');
        expect(live()).toBe('off');
        input().focus();
        expect(live()).toBeNull();
    });

    it('folgt dem Zeiger und rastet an besonderen Winkeln ein', () => {
        prepareCircle();
        // Ohne gedrückte Taste bewegt sich nichts.
        point(handle(), 'pointermove', 100, 0);
        expect(input().value).toBe('30');
        point(handle(), 'pointerdown', 187, 50);
        point(handle(), 'pointermove', 101, 0);
        expect(input().value).toBe('90');
        point(handle(), 'pointermove', 0, 100);
        expect(input().value).toBe('180');
        point(handle(), 'pointermove', 100 + Math.cos(0.35) * 90, 100 - Math.sin(0.35) * 90);
        expect(input().value).toBe('20');
        point(handle(), 'pointerup', 0, 0);
        point(handle(), 'pointermove', 100, 0);
        expect(input().value).toBe('20');
        point(query('.unit-circle'), 'click', 200, 101);
        expect(input().value).toBe('0');
        point(handle(), 'click', 100, 0);
        expect(input().value).toBe('0');
    });

    it('dreht nur, solange die linke Taste oder derselbe Finger den Zeiger hält', () => {
        prepareCircle();
        pointAt('pointerdown', 30, { button: 2 });
        pointAt('pointermove', 60);
        expect(input().value).toBe('30');
        pointAt('pointerdown', 30);
        pointAt('pointermove', 50);
        expect(input().value).toBe('50');
        // Ein zweiter Finger stört nicht.
        pointAt('pointerdown', 50, { pointerId: 2 });
        pointAt('pointermove', 200, { pointerId: 2 });
        pointAt('pointerup', 200, { pointerId: 2 });
        expect(input().value).toBe('50');
        pointAt('pointermove', 70);
        expect(input().value).toBe('70');
        // Das Kontextmenü nimmt den Zugriff weg, ohne dass ein pointerup folgt.
        pointAt('lostpointercapture', 70);
        pointAt('pointermove', 110);
        expect(input().value).toBe('70');
    });

    it('misst beim Ziehen vom Mittelpunkt, der am Anfang galt', () => {
        prepareCircle();
        pointAt('pointerdown', 30);
        pointAt('pointermove', 36);
        // Das Ergebnis braucht eine zweite Zeile und schiebt den Kreis nach unten.
        query('.unit-circle').getBoundingClientRect = () => new DOMRect(0, 30, 200, 200);
        pointAt('pointermove', 36);
        expect(input().value).toBe('36');
        pointAt('pointerup', 36);
        // Beim nächsten Griff zählt die neue Lage.
        pointAt('pointerdown', 36);
        point(handle(), 'pointermove', 190, 130);
        expect(input().value).toBe('0');
    });
});

describe('TRIG: Dreieck', () => {
    beforeEach(() => {
        tab('triangle');
    });
    const measure = (values: Record<string, string>): void => {
        for (const [part, value] of Object.entries(values)) {
            type(value, `[data-trig-part="${part}"]`);
        }
        pause();
    };

    it('löst ein Dreieck, sobald drei Angaben stehen', () => {
        expect(query(INPUT).closest<HTMLElement>('.trig-controls')?.hidden).toBe(true);
        measure({ a: '3', b: '4' });
        expect(message().textContent).toContain('Noch eine Angabe fehlt');
        expect(text('#trig-panel-triangle')).toBe('Noch kein Dreieck.');
        field('c').focus();
        pressKeys('5');
        expect(field('c').value).toBe('5');
        expect(message().textContent).toBe('');
        expect(headline()).toBe('SSS: rechtwinklig bei γ');
        expect(facts('#trig-panel-triangle')).toMatchObject({
            γ: '90°',
            Fläche: '6',
            Umfang: '12',
        });
        expect(query('.triangle-figure').getAttribute('aria-label')).toBe(
            'Dreieck mit a = 3, b = 4, c = 5',
        );
        tab('steps');
        expect(rules()[0]).toBe('Kosinussatz für γ');
        tab('circle');
        expect(headline()).toBe('30°=π6≈0.523598775598');
        tab('steps');
        expect(rules()[0]).toBe('Im I. Quadranten ist sin positiv');
    });

    it('zeigt beide Lösungen von SSW und schaltet um', () => {
        clickText('#trig-panel-triangle .report-examples button', 'zwei Lösungen');
        expect(headline()).toBe('SSW: stumpfwinklig bei γ, 2 Lösungen');
        expect(facts('#trig-panel-triangle')['c']).toContain('9.928');
        clickText('#trig-panel-triangle .segmented button', 'Lösung 2');
        expect(facts('#trig-panel-triangle')['c']).toContain('3.928');
        const second = [...document.querySelectorAll('#trig-panel-triangle .segmented button')][1];
        expect(second?.getAttribute('aria-pressed')).toBe('true');
        expect(document.activeElement).toBe(second);
        click('#execute');
        expect(headline()).toContain('stumpfwinklig bei β');
    });

    it.each(['3 cm', 'x', '3m'])('rät bei „%s“ nicht zum Zuweisen einer Variablen', (value) => {
        measure({ a: value, b: '4', c: '5' });
        expect(text('#view4 > .report-message')).toBe('a: bitte nur Zahlen ohne Einheit');
    });

    it('nennt und kennzeichnet genau das fehlerhafte Feld', () => {
        const marked = (): string[] =>
            [...document.querySelectorAll<HTMLElement>('#submenu [aria-invalid="true"]')].map(
                ({ dataset }) => dataset['trigPart'] ?? '',
            );
        measure({ a: '3', b: '4', c: '1/0' });
        expect([message().textContent, marked()]).toEqual(['c: Division durch null', ['c']]);
        type('5', '[data-trig-part="c"]');
        expect([message().textContent, marked()]).toEqual(['', []]);
        measure({ b: '4$' });
        expect([message().textContent, marked()]).toEqual(['b: Ungültiges Zeichen: $', ['b']]);
        measure({ b: '-4' });
        expect(message().textContent).toBe('b: bitte eine Zahl größer als 0');
        expect(marked()).toEqual(['b']);
        // Unfertiges wird erst mit = zum Fehler.
        measure({ b: '4+' });
        expect([message().textContent, marked()]).toEqual(['b: Ausdruck unvollständig', []]);
        click('#execute');
        expect(marked()).toEqual(['b']);
        // Gehört der Fehler zum ganzen Dreieck, ist kein Feld falsch.
        measure({ b: '40' });
        expect(message().textContent).toContain('längste Seite');
        expect(marked()).toEqual([]);
        // Auch die besondere Meldung zu einem verlorenen ANS nennt ihr Feld.
        tab('circle');
        enter('sin(x) = 1/2');
        click('#execute');
        tab('triangle');
        measure({ b: 'Ans' });
        expect(message().textContent).toBe('b: Das letzte Ergebnis ist keine einzelne Zahl.');
        expect(marked()).toEqual(['b']);
    });

    it('nennt zu exakten Winkeln die Dezimalzahl', () => {
        click('.trig-units [data-trig-unit="RAD"]');
        measure({ a: '1', β: '1', γ: '1' });
        expect(facts('#trig-panel-triangle')['α']).toBe('π−2≈1.14159265359');
        measure({ a: '2', b: '2', c: '2', β: '', γ: '' });
        click('.trig-units [data-trig-unit="GON"]');
        expect(facts('#trig-panel-triangle')['α']).toBe('2003 gon≈66.6666666667 gon');
    });

    it('meldet unmögliche Dreiecke und leert die Felder', () => {
        measure({ a: '1', b: '2', c: '4' });
        expect(message().textContent).toContain('längste Seite');
        expect(message().classList).toContain('is-error');
        click('[data-trig-clear]');
        expect(['a', 'b', 'c'].map((part) => field(part).value)).toEqual(['', '', '']);
        expect(message().textContent).toBe('');
        measure({ a: '1' });
        click('#clear');
        expect(field('a').value).toBe('');
        expect(document.querySelector('#trig-panel-triangle .report-examples')).not.toBeNull();
    });

    it('zeigt auch entartete und riesige Dreiecke ohne Absturz', () => {
        for (const [parts, kind] of [
            [{ a: '1E155', b: '1E155', c: '', γ: '60' }, 'SWS: gleichseitig'],
            [{ a: '1E-300', b: '1E-300', c: '1E-300', γ: '' }, 'SSS: gleichseitig'],
            [{ a: '1000000', b: '1000000', c: '0.000001' }, 'SSS: spitzwinklig, gleichschenklig'],
            [{ a: '1E-30', b: '1', c: '', γ: '90' }, 'SWS: rechtwinklig bei γ'],
        ] as const) {
            measure(parts);
            expect(headline()).toBe(kind);
            expect(query('#trig-panel-triangle').innerHTML).not.toMatch(/NaN|Infinity/);
        }
        expect(query('.triangle-figure').getAttribute('aria-label')).toBe(
            'Dreieck mit a = 1·10⁻³⁰, b = 1, c ≈ 1',
        );
        measure({ a: '1E999', b: '1' });
        expect(headline()).toBe('');
        expect(message().textContent).toContain('zu groß oder zu klein');
        expect(text('#trig-panel-triangle')).toBe('Noch kein Dreieck.');
    });

    it('leert mit AC beide Eingaben, nicht aber den Verlauf', () => {
        measure({ a: '3' });
        tab('circle');
        enter('45');
        click('#execute');
        click('#clear');
        expect(input().value).toBe('');
        expect(field('a').value).toBe('');
        tab('values');
        expect(text('#view4 summary')).toBe('Verlauf (1)');
    });

    it('rechnet Winkel im gewählten Maß', () => {
        click('.trig-units [data-trig-unit="RAD"]');
        measure({ a: '√2', b: '1', γ: 'π/4' });
        expect(headline()).toBe('SWS: rechtwinklig bei α, gleichschenklig');
        expect(facts('#trig-panel-triangle')['α']).toContain('π2');
    });
});
