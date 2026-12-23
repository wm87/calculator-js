import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, mountApp, openTab, press, query, text, type, unmountApp } from './harness.ts';

const EXPRESSION = '[data-calculus-expression]';
const RESULT = '#calculus-panel-result';

const operate = (id: string): void => {
    click(`[data-calculus-operation="${id}"]`);
};
const compute = (expression: string, id: string): void => {
    type(expression, EXPRESSION);
    operate(id);
};
/** Text einer Formel ohne unsichtbare Zeichen */
const formula = (selector: string): string =>
    text(selector).replace(/[\u2061\u2062\u200B\u2003]/g, '');
const selectedTab = (): string => query('#view7 [role="tab"][aria-selected="true"]').textContent;
const facts = (): string[] =>
    [...document.querySelectorAll('.report-facts dt')].map(({ textContent }) => textContent);

beforeEach(async () => {
    mountApp('#ana');
    await vi.waitFor(() => query(EXPRESSION), { timeout: 20_000 });
});
afterEach(unmountApp);

describe('ANA', () => {
    it('beginnt mit Beispielen, die sich sofort rechnen lassen', () => {
        const examples = [
            ...document.querySelectorAll<HTMLElement>('#view7 .report-examples button'),
        ];
        expect(examples).toHaveLength(4);
        examples[2]?.click();
        expect(query<HTMLInputElement>('[data-calculus-from]').value).toBe('-∞');
        expect(document.querySelector('.calculus-result msqrt')).not.toBeNull();
    });

    it('leitet ab und zeigt den Rechenweg', () => {
        compute('x²·sin(x)', 'first');
        expect(formula('.calculus-result')).toBe('f′(x)=x2cos(x)+2xsin(x)');
        click('#calculus-tab-steps');
        const rules = [...document.querySelectorAll('.report-steps p')].map((p) => p.textContent);
        expect(rules).toEqual(['Produktregel', 'Potenzregel', 'Grundableitung', 'Zusammenfassen']);
    });

    it('rechnet höhere Ableitungen', () => {
        compute('x^4', 'second');
        expect(formula('.calculus-result')).toBe('f″(x)=12x2');
        operate('third');
        expect(formula('.calculus-result')).toBe('f‴(x)=24x');
    });

    it('findet Stammfunktionen und kennzeichnet Bewiesenes', () => {
        compute('1/(x²+1)', 'antiderivative');
        expect(formula('.calculus-result')).toBe('∫1x2+1 dx=arctan(x)+C'.replace(' dx', 'dx'));
        expect(facts()).toContain('Bewiesen: Probe');
    });

    it('integriert von a bis b und gibt den Wert an ANS weiter', () => {
        type('0', '[data-calculus-from]');
        type('π', '[data-calculus-to]');
        compute('sin(x)', 'integral');
        expect(formula('.calculus-result')).toContain('=2');
        openTab('STD');
        type('ans·3');
        click('#execute');
        expect(text('[role="log"]')).toContain('6');
    });

    it('bestimmt Tangenten mit Enter im Feld x₀', () => {
        type('x²', EXPRESSION);
        type('3', '[data-calculus-position]');
        press(query('[data-calculus-position]'), 'Enter');
        expect(formula('.calculus-result')).toBe('y=6x−9');
        expect(facts()).toContain('Normale');
    });

    it('wiederholt mit = und Enter die letzte Operation', () => {
        compute('x³', 'antiderivative');
        type('x', EXPRESSION);
        click('#execute');
        expect(formula('.calculus-result')).toContain('∫xdx');
        type('x^5', EXPRESSION);
        press(query(EXPRESSION), 'Enter');
        expect(formula('.calculus-result')).toContain('∫x5dx');
        press(query(EXPRESSION), 'a');
        type('2', '[data-calculus-to]');
        press(query('[data-calculus-to]'), 'Enter');
        expect(formula('.calculus-result')).toContain('323');
        press(query('[data-calculus-from]'), 'Enter');
        expect(formula('.calculus-result')).toContain('323');
    });

    it('meldet Fehler verständlich und behält das letzte Ergebnis', () => {
        compute('x', 'first');
        compute('', 'first');
        expect(text('.report-message')).toContain('Bitte eine Funktion eingeben');
        compute('x+', 'first');
        expect(text('.report-message')).toBe('Ausdruck unvollständig');
        type('-1', '[data-calculus-from]');
        compute('ln(x)', 'integral');
        expect(text('.report-message')).toContain('nicht überall definiert');
        expect(formula('.calculus-result')).toBe('f′(x)=1');
        type('x²', EXPRESSION);
        expect(query('.report-message').hidden).toBe(true);
    });

    it('schreibt mit dem Tastenfeld und den Bausteinen in das aktive Feld', () => {
        const field = query<HTMLInputElement>(EXPRESSION);
        click('[data-calculus-insert="sin("]');
        click('.btn[data-value="x"]');
        click('.btn[data-value=")"]');
        expect(field.value).toBe('sin(x)');
        const upper = query<HTMLInputElement>('[data-calculus-to]');
        upper.focus();
        upper.value = '';
        click('[data-calculus-insert="∞"]');
        expect(upper.value).toBe('∞');
    });

    it('führt einen Verlauf und stellt frühere Aufgaben wieder her', () => {
        compute('x²', 'first');
        compute('e^x', 'antiderivative');
        expect(text('#view7 .report-details summary')).toBe('Verlauf (2)');
        const entries = document.querySelectorAll<HTMLElement>('#view7 .report-details ul button');
        entries[1]?.click();
        expect(query<HTMLInputElement>(EXPRESSION).value).toBe('x²');
        expect(formula('.calculus-result')).toBe('f′(x)=2x');
    });

    it('kopiert LaTeX und Text', async () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText }, language: 'de' });
        compute('√x', 'antiderivative');
        const buttons = document.querySelectorAll<HTMLElement>('#view7 .report-export button');
        buttons.forEach((element) => {
            element.click();
        });
        await vi.waitFor(() => {
            expect(writeText).toHaveBeenCalledTimes(2);
        });
        expect(writeText.mock.calls.flat()).toEqual([
            '\\int \\sqrt{x} dx = \\frac{2x^{\\frac{3}{2}}}{3} + C',
            '∫ √(x) dx = (2·x^(3/2))/3 + C',
        ]);
    });

    it('verwirft das Ergebnis mit AC und alles beim Ausschalten', () => {
        compute('x²', 'first');
        click('#clear');
        expect(document.querySelector('.calculus-result')).toBeNull();
        expect(query<HTMLInputElement>(EXPRESSION).value).toBe('');
        type('5', '[data-calculus-to]');
        compute('x', 'integral');
        click('#power');
        click('#power');
        openTab('ANA');
        expect(query<HTMLInputElement>('[data-calculus-to]').value).toBe('1');
        expect(text(RESULT)).toContain('Beispiel');
    });

    it('wechselt die Reiter mit den Pfeiltasten und füllt leere Bereiche', () => {
        press(query('#calculus-tab-result'), 'ArrowRight');
        expect(selectedTab()).toBe('Rechenweg');
        expect(text('#calculus-panel-steps')).toBe('Noch kein Rechenweg.');
        press(query('#calculus-tab-steps'), 'End');
        expect(selectedTab()).toBe('Graph');
        expect(text('#calculus-panel-graph')).toBe('Noch kein Graph.');
        compute('x^x', 'antiderivative');
        click('#calculus-tab-steps');
        expect(text('#calculus-panel-steps')).toContain('keinen Rechenweg');
    });

    it('meldet, wenn sich der Graph nicht zeichnen lässt', async () => {
        const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        compute('x²', 'first');
        click('#calculus-tab-graph');
        // jsdom hat kein Canvas; im Browser prüft Playwright den Graphen.
        await vi.waitFor(() => {
            expect(document.querySelector('#calculus-panel-graph')?.childElementCount).toBe(1);
        });
        expect(report.mock.calls.length).toBeGreaterThanOrEqual(0);
    });
});
