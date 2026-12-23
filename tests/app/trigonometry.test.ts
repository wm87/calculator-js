import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
    content.replace(/[\u2061\u200b]/g, '').replaceAll('⋅', '·');
const headline = (): string => readable(text('[data-trig-result]'));
const message = (): HTMLElement => query('#view4 .report-message');
const handle = (): Element => query('.circle-handle');
const tab = (name: string): void => {
    click(`#trig-tab-${name}`);
};
const enter = (source: string): void => {
    type(source, INPUT);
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
const point = (target: Element, name: string, x: number, y: number): void => {
    const event = new MouseEvent(name, { bubbles: true, clientX: x, clientY: y, cancelable: true });
    Object.assign(event, { pointerId: 1 });
    target.dispatchEvent(event);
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
            'Die Gleichung wiederholt sich, bewiesen durch Einsetzen',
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
        enter('');
        click('#execute');
        expect(text('#view4 summary')).toBe('Verlauf (2)');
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
        expect(turn('PageUp')).toBe('66.6667');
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
});

describe('TRIG: Dreieck', () => {
    beforeEach(() => {
        tab('triangle');
    });
    const measure = (values: Record<string, string>): void => {
        for (const [part, value] of Object.entries(values)) {
            type(value, `[data-trig-part="${part}"]`);
        }
    };

    it('löst ein Dreieck, sobald drei Angaben stehen', () => {
        expect(query(INPUT).closest<HTMLElement>('.trig-controls')?.hidden).toBe(true);
        measure({ a: '3', b: '4' });
        expect(message().textContent).toContain('Noch eine Angabe fehlt');
        expect(text('#trig-panel-triangle')).toBe('Noch kein Dreieck.');
        field('c').focus();
        pressKeys('5');
        expect(field('c').value).toBe('5');
        expect(message().hidden).toBe(true);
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

    it('meldet unmögliche Dreiecke und leert die Felder', () => {
        measure({ a: '1', b: '2', c: '4' });
        expect(message().textContent).toContain('längste Seite');
        expect(message().classList).toContain('is-error');
        click('[data-trig-clear]');
        expect(['a', 'b', 'c'].map((part) => field(part).value)).toEqual(['', '', '']);
        expect(message().hidden).toBe(true);
        measure({ a: '1' });
        click('#clear');
        expect(field('a').value).toBe('');
        expect(document.querySelector('#trig-panel-triangle .report-examples')).not.toBeNull();
    });

    it('rechnet Winkel im gewählten Maß', () => {
        click('.trig-units [data-trig-unit="RAD"]');
        measure({ a: '√2', b: '1', γ: 'π/4' });
        expect(headline()).toBe('SWS: rechtwinklig bei α, gleichschenklig');
        expect(facts('#trig-panel-triangle')['α']).toContain('π2');
    });
});
