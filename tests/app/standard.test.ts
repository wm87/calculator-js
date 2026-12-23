import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    click,
    display,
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

const calculate = (expression: string): void => {
    type(expression);
    click('#execute');
};
/** Text ohne die unsichtbaren Zeichen des Formelsatzes */
const visible = (element: Element | null | undefined): string =>
    (element?.textContent ?? '').replace(/[\u2061\u2062\u200B]/g, '').replaceAll('⋅', '·');
const results = (): string[] => [...document.querySelectorAll('.std-result')].map(visible);
const expressions = (): string[] => [...document.querySelectorAll('.std-expression')].map(visible);
const status = (): string => text('.std-shell [role="alert"]');
const preview = (): string => visible(query('[data-std-preview]'));
const store = (): string[] => [...query('.std-store').children].map(visible);
const insert = (value: string): void => {
    click(`[data-std-insert="${value}"]`);
};
const memory = (key: string): void => {
    click(`[data-std-memory="${key}"]`);
};

beforeEach(() => {
    mountApp();
});
afterEach(unmountApp);

describe('STD', () => {
    it('rechnet über das Tastenfeld', () => {
        for (const value of ['5', '5', '−', '6']) click(`.btn[data-value="${value}"]`);
        click('#backspace');
        click('.btn[data-value="5"]');
        press(display(), 'Enter');
        expect(display().value).toBe('50');
        expect(results()).toEqual(['=50']);
        expect(expressions()).toEqual(['55−5']);
    });

    it('zeigt exakte Ergebnisse mit Näherung', () => {
        calculate('1/3+1/4');
        calculate('√8+√2');
        expect(results()).toEqual(['=712≈0.583333333333', '=32≈4.24264068712']);
        expect(document.querySelectorAll('.std-result mfrac')).toHaveLength(1);
        expect(document.querySelectorAll('.std-result msqrt')).toHaveLength(1);
        calculate('√2');
        expect(results().at(-1)).toBe('≈1.41421356237');
    });

    it('setzt nach = mit jedem Rechenzeichen beim exakten Ergebnis fort', () => {
        pressKeys('1', '÷', '3', '=', '×', '3', '=');
        expect(display().value).toBe('1');
        pressKeys('−', '5', '=');
        expect(display().value).toBe('-4');
        pressKeys('7', '=');
        expect(display().value).toBe('7');
        expect(expressions()).toEqual(['1÷3', '(13)×3', '(1)−5', '7']);
        calculate('2^70');
        type('Ans+1');
        click('#execute');
        expect(display().value).toBe('1180591620717411303425');
    });

    it('setzt auch bei der Eingabe über die Tastatur fort', () => {
        calculate('6');
        const event = new InputEvent('beforeinput', {
            data: '-',
            inputType: 'insertText',
            cancelable: true,
        });
        display().dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(display().value).toBe('Ans-');
        const digit = new InputEvent('beforeinput', { data: '4', cancelable: true });
        display().dispatchEvent(digit);
        expect(digit.defaultPrevented).toBe(false);
    });

    it('zeigt während des Tippens Formel und Ergebnis', () => {
        vi.advanceTimersByTime(4300);
        type('3/4+1');
        expect(preview()).toBe('34+1=1.75');
        type('3/4+');
        expect(query('[data-std-preview]').hidden).toBe(true);
        type('x²=4');
        expect(preview()).toBe('x2=4');
        type('5÷0');
        expect(preview()).toBe('5÷0');
        expect(status()).toBe('');
    });

    it('löst Gleichungen', () => {
        calculate('x²=5x−6');
        expect(results()).toEqual(['x1=2,x2=3']);
        expect(display().value).toBe('2');
        calculate('2x=7');
        expect(results().at(-1)).toBe('x=3.5');
        calculate('sin(x)=0.5');
        expect(results().at(-1)).toContain('0° bis 360°');
        calculate('x²=−1');
        expect(results().at(-1)).toBe('keine reelle Lösung');
        calculate('x=x');
        expect(results().at(-1)).toBe('gilt für jede Zahl');
        click('#std-tab-steps');
        expect(text('#std-panel-steps')).toContain('durch Einsetzen geprüft');
    });

    it('speichert Variablen und setzt sie per Tipp ein', () => {
        calculate('r=2.5');
        calculate('π·r²');
        expect(results().at(-1)).toBe('=25π4≈19.6349540849');
        expect(store()).toContain('r = 2.5');
        type('2·');
        click('[data-std-value="r"]');
        expect(display().value).toBe('2·r');
        calculate('2q');
        expect(status()).toBe('q hat noch keinen Wert. Mit „q = 5“ zuweisen.');
    });

    it('führt den Speicher M exakt', () => {
        memory('M+');
        expect(status()).toBe('Noch kein Wert für den Speicher');
        type('1/3');
        memory('M+');
        memory('M+');
        calculate('M·3');
        expect(display().value).toBe('2');
        click('[data-std-shift]');
        memory('M−');
        expect(store()).toContain('M = -1.33333333333');
        click('#clear');
        expect(store()).toEqual(['DEG', 'ANS: –', 'M = -1.33333333333']);
        type('');
        memory('MR');
        expect(display().value).toBe('M');
        type('1/0');
        memory('M+');
        expect(status()).toBe('Division durch null');
        click('[data-std-shift]');
        memory('MC');
        expect(store()).toEqual(['DEG', 'ANS: –']);
    });

    it('schaltet mit 2nd für eine Taste auf die zweite Belegung', () => {
        expect(document.querySelector('[data-std-insert="sin⁻¹("]')).toBeNull();
        click('[data-std-shift]');
        expect(query('[data-std-shift]').getAttribute('aria-pressed')).toBe('true');
        insert('sin⁻¹(');
        type(`${display().value}1)`);
        expect(query('[data-std-shift]').getAttribute('aria-pressed')).toBe('false');
        click('#execute');
        expect(display().value).toBe('90');
        insert('²');
        expect(display().value).toBe('Ans²');
    });

    it('rechnet nach dem Umschalten im Bogenmaß', () => {
        calculate('sin(90)');
        expect(display().value).toBe('1');
        click('[data-std-angle]');
        expect(text('[data-std-unit]')).toBe('RAD');
        calculate('sin(π/2)');
        expect(display().value).toBe('1');
        openTab('TRIG');
        expect(text('[data-trig-unit-badge]')).toBe('RAD');
    });

    it('zeigt Details und Rechenweg der gewählten Rechnung', () => {
        expect(text('#std-panel-details')).toBe('Noch kein Ergebnis.');
        expect(text('#std-panel-steps')).toBe('Noch kein Rechenweg.');
        calculate('2+3×4');
        calculate('7÷3');
        click('#std-tab-details');
        expect(text('#std-panel-details')).toContain('Gemischte Zahl');
        document.querySelector<HTMLElement>('.std-expression')?.click();
        expect(display().value).toBe('2+3×4');
        const rules = [...document.querySelectorAll('#std-panel-steps li p')];
        expect(rules.map(visible)).toEqual(['Multiplizieren', 'Addieren']);
        expect(document.querySelectorAll('.std-entry.is-selected')).toHaveLength(1);
    });

    it('setzt Ergebnisse exakt in neue Rechnungen ein', () => {
        calculate('1/3');
        type('');
        document.querySelector<HTMLElement>('.std-result')?.click();
        expect(display().value).toBe('1/3');
        type('6×');
        document.querySelector<HTMLElement>('.std-result')?.click();
        expect(display().value).toBe('6×(1/3)');
        calculate('5');
        type('2×');
        [...document.querySelectorAll<HTMLElement>('.std-result')].at(-1)?.click();
        expect(display().value).toBe('2×5');
    });

    it('kopiert als Text und LaTeX', () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        calculate('1/3+1/4');
        for (const button of document.querySelectorAll<HTMLElement>(
            '#std-panel-details .report-export button',
        )) {
            button.click();
        }
        expect(writeText.mock.calls).toEqual([
            ['1/3 + 1/4 = 7/12 ≈ 0.583333333333'],
            [expect.stringContaining('\\frac{7}{12}')],
        ]);
    });

    it('zeigt Fehler an und behält die Eingabe', () => {
        calculate('5÷0');
        expect(display().value).toBe('5÷0');
        expect(status()).toBe('Division durch null');
        type('5÷1');
        expect(query('.std-shell [role="alert"]').hidden).toBe(true);
        calculate('');
        expect(results()).toEqual([]);
    });

    it('blättert mit den Pfeiltasten im Verlauf', () => {
        expect(press(display(), 'ArrowUp')).toBe(false);
        calculate('1+1');
        calculate('2+2');
        for (const expected of ['2+2', '1+1', '1+1']) {
            press(display(), 'ArrowUp');
            expect(display().value).toBe(expected);
        }
        press(display(), 'ArrowDown');
        expect(display().value).toBe('2+2');
        press(display(), 'ArrowDown');
        expect(display().value).toBe('');
        click('#clear');
        expect(results()).toEqual([]);
    });

    it('beginnt mit Beispielen, die sich sofort rechnen lassen', () => {
        const examples = [
            ...document.querySelectorAll<HTMLElement>('.std-shell .report-examples button'),
        ];
        expect(examples).toHaveLength(4);
        for (const example of examples) example.click();
        expect(results()).toHaveLength(4);
        expect(status()).toBe('');
        expect(query('.std-shell .report-examples').hidden).toBe(true);
    });

    it('übernimmt Werte aus anderen Modi und gibt eigene weiter', async () => {
        calculate('200!');
        expect(results()).toEqual(['≈7.88657867365·10³⁷⁴']);
        calculate('Ans÷198!');
        expect(display().value).toBe('39800');
        openTab('BIN');
        await vi.waitFor(() => query('[data-base-converter]'), { timeout: 20_000 });
        type('ans+1');
        click('#execute');
        openTab('STD');
        type('ans·2');
        click('#execute');
        expect(display().value).toBe('79602');
    });

    it('öffnet auf Telefonen nicht die Bildschirmtastatur', () => {
        environment.prefersReducedMotion = true;
        display().blur();
        pressKeys('7');
        expect(display().value).toBe('7');
        expect(document.activeElement).not.toBe(display());
    });
});
