import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    click,
    mountApp,
    openTab,
    press,
    pressKeys,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';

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

    it('rechnet mit = wie mit Enter, was zum Feld gehört', () => {
        type('x²', EXPRESSION);
        query('[data-calculus-to]').focus();
        type('3', '[data-calculus-to]');
        click('#execute');
        expect(formula('.calculus-result')).toBe('∫03x2dx=9');
        query('[data-calculus-position]').focus();
        type('1', '[data-calculus-position]');
        click('#execute');
        expect(formula('.calculus-result')).toBe('y=2x−1');
        // Nach einer Taste im Untermenü wiederholt = diese Rechnung, bis wieder ein Feld dran ist.
        operate('first');
        click('#execute');
        expect(formula('.calculus-result')).toBe('f′(x)=2x');
        pressKeys('0', '=');
        expect(formula('.calculus-result')).toBe('y=20x−100');
        query(EXPRESSION).focus();
        operate('second');
        click('#execute');
        expect(formula('.calculus-result')).toBe('f″(x)=2');
    });

    it('sperrt x in den Feldern für Stelle und Grenzen', () => {
        const key = query<HTMLButtonElement>('.btn[data-value="x"]');
        for (const name of ['position', 'from', 'to']) {
            query(`[data-calculus-${name}]`).focus();
            expect(key.disabled, name).toBe(true);
        }
        query(EXPRESSION).focus();
        expect(key.disabled).toBe(false);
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

    it.each([
        ['x²', 'y = 0'],
        ['√x', 'Senkrechte Tangente x = 0'],
        ['|x|', 'f ist bei x = 0 nicht differenzierbar'],
    ])('nennt im Verlauf die ganze Aussage zur Tangente von %s', (source, expected) => {
        compute(source, 'tangent');
        expect(text('#view7 .report-details li strong')).toBe(expected);
    });

    it('zeigt im Verlauf sonst nur, was hinter dem Gleichheitszeichen steht', () => {
        compute('x²', 'first');
        compute('x²', 'integral');
        compute('x^x', 'antiderivative');
        const entries = [...document.querySelectorAll('#view7 .report-details li strong')];
        expect(entries.map(({ textContent }) => textContent)).toEqual([
            'keine Stammfunktion gefunden',
            '1/3 ≈ 0.333333333333',
            '2·x',
        ]);
    });

    it('verliert den Fokus weder an Beispielen noch im Verlauf', () => {
        const [example] = document.querySelectorAll<HTMLElement>('#view7 .report-examples button');
        example?.focus();
        example?.click();
        expect(document.activeElement).toBe(query(EXPRESSION));
        compute('x²', 'first');
        const details = query<HTMLDetailsElement>('#view7 .report-details');
        details.open = true;
        const entryAt = (index: number): HTMLElement | undefined =>
            [...document.querySelectorAll<HTMLElement>('#view7 .report-details li button')][index];
        entryAt(1)?.focus();
        entryAt(1)?.click();
        expect(query<HTMLInputElement>(EXPRESSION).value).toBe('x²·sin(3x)');
        expect(document.activeElement).toBe(entryAt(1));
        expect(query<HTMLDetailsElement>('#view7 .report-details').open).toBe(true);
    });

    it('öffnet auf Telefonen nach einem Beispiel keine Bildschirmtastatur', () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const [example] = document.querySelectorAll<HTMLElement>('#view7 .report-examples button');
        example?.focus();
        example?.click();
        expect(document.activeElement).toBe(query('#calculus-tab-result'));
    });

    it('kopiert Text und LaTeX', async () => {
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
            '∫ √(x) dx = (2·x^(3/2))/3 + C',
            '\\int \\sqrt{x} dx = \\frac{2x^{\\frac{3}{2}}}{3} + C',
        ]);
    });

    it('leert mit AC auch die Felder, in denen der Fokus nicht steht', () => {
        compute('x^2', 'first');
        query('[data-calculus-to]').focus();
        type('3', '[data-calculus-to]');
        click('#clear');
        const valueOf = (name: string): string =>
            query<HTMLInputElement>(`[data-calculus-${name}]`).value;
        expect(['expression', 'position', 'from', 'to'].map(valueOf)).toEqual(['', '0', '0', '1']);
        expect(document.activeElement).toBe(query(EXPRESSION));
        pressKeys('x');
        expect(valueOf('expression')).toBe('x');
        operate('integral');
        expect(formula('.calculus-result')).toContain('12');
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

    it('sagt, wenn es zu einer Funktion nichts zu zeichnen gibt', async () => {
        compute('ln(sin(x)+sin(√2·x)-2)', 'first');
        click('#calculus-tab-graph');
        await vi.waitFor(
            () => {
                expect(text('#calculus-panel-graph')).toContain('keine darstellbaren Werte');
            },
            { timeout: 20_000 },
        );
    });
});

const FIELDS = ['expression', 'position', 'from', 'to'] as const;
type Field = (typeof FIELDS)[number];
const fieldOf = (name: Field): HTMLInputElement =>
    query<HTMLInputElement>(`[data-calculus-${name}]`);
const invalidFields = (): Field[] =>
    FIELDS.filter((name) => fieldOf(name).getAttribute('aria-invalid') === 'true');

describe('Fehlerhafte Felder in ANA', () => {
    it.each<[string, Partial<Record<Field, string>>, Field, string]>([
        ['first', { expression: 'x+' }, 'expression', 'Ausdruck unvollständig'],
        [
            'first',
            { expression: '' },
            'expression',
            'Bitte eine Funktion eingeben, z. B. x²·sin(x).',
        ],
        [
            'first',
            { expression: 'x·y' },
            'expression',
            'Unbekannter Name „y“. Die Variable heißt x.',
        ],
        // Die Fehler der Grenzen hießen sonst wie Fehler der Funktion.
        [
            'integral',
            { expression: 'x²', to: '2+' },
            'to',
            'Obere Grenze b: Ausdruck unvollständig',
        ],
        [
            'integral',
            { expression: 'x²', from: 'a' },
            'from',
            'Untere Grenze a: Unbekannter Name „a“.',
        ],
        [
            'tangent',
            { expression: 'x²', position: '' },
            'position',
            'Stelle x₀: Ausdruck unvollständig',
        ],
        ['integral', { expression: 'x²', to: 'x' }, 'to', 'Die obere Grenze darf kein x enthalten'],
        [
            'tangent',
            { expression: 'x²', position: 'x' },
            'position',
            'Die Stelle x₀ darf kein x enthalten',
        ],
        // Bei mehreren Fehlern zählt der erste.
        ['integral', { expression: 'x+', to: '2+' }, 'expression', 'Ausdruck unvollständig'],
    ])('%s mit %o kennzeichnet %s: %s', (operation, inputs, name, message) => {
        for (const [each, value] of Object.entries(inputs)) {
            type(value, `[data-calculus-${each}]`);
        }
        operate(operation);
        expect(text('.report-message')).toBe(message);
        expect(invalidFields()).toEqual([name]);
        expect(document.activeElement).toBe(fieldOf(name));
        type('1', `[data-calculus-${name}]`);
        expect(invalidFields()).toEqual([]);
        expect(query('.report-message').hidden).toBe(true);
    });

    it('kennzeichnet kein Feld, wenn erst die Rechnung scheitert', () => {
        type('-4', '[data-calculus-position]');
        compute('√x', 'tangent');
        expect(text('.report-message')).toContain('nicht definiert');
        expect(invalidFields()).toEqual([]);
        type('-1', '[data-calculus-from]');
        compute('ln(x)', 'integral');
        expect(text('.report-message')).toContain('nicht überall definiert');
        expect(invalidFields()).toEqual([]);
    });

    it('übersieht Fehler in Feldern, die nicht zur Rechnung gehören', () => {
        type('2+', '[data-calculus-to]');
        compute('x²', 'first');
        expect(formula('.calculus-result')).toBe('f′(x)=2x');
        expect(invalidFields()).toEqual([]);
    });

    it.each([
        [
            'ein neues Ergebnis',
            () => {
                operate('first');
            },
        ],
        [
            'AC',
            () => {
                click('#clear');
            },
        ],
        [
            'Ausschalten',
            () => {
                click('#power');
                click('#power');
                openTab('ANA');
            },
        ],
    ])('nimmt die Kennzeichnung zurück: %s', (_, act) => {
        type('2+', '[data-calculus-to]');
        compute('x²', 'integral');
        expect(invalidFields()).toEqual(['to']);
        act();
        expect(invalidFields()).toEqual([]);
        expect(query('.report-message').hidden).toBe(true);
    });

    it('lässt das Tastenfeld auf Telefonen in das fehlerhafte Feld schreiben', () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        type('2+', '[data-calculus-to]');
        compute('x²', 'integral');
        expect(document.activeElement).not.toBe(fieldOf('to'));
        click('.btn[data-value="1"]');
        expect(fieldOf('to').value).toBe('2+1');
        expect(fieldOf('expression').value).toBe('x²');
    });
});

describe('Verlauf in ANA', () => {
    const entries = (): HTMLElement[] => [
        ...document.querySelectorAll<HTMLElement>('#view7 .report-details li button'),
    ];
    const titles = (): string[] =>
        entries().map((entry) =>
            entry.textContent.replace(entry.querySelector('strong')?.textContent ?? '', ''),
        );
    const inStandard = (source: string): void => {
        openTab('STD');
        type(source);
        click('#execute');
        openTab('ANA');
    };

    it('nennt Grenzen und Stelle', () => {
        type('0', '[data-calculus-from]');
        type('2', '[data-calculus-to]');
        compute('x²', 'integral');
        type('1', '[data-calculus-position]');
        compute('x²', 'tangent');
        compute('x²', 'first');
        expect(titles()).toEqual(['f′  x²', 'Tangente  x² (bei 1)', '∫ₐᵇ  x² (von 0 bis 2)']);
    });

    it.each([
        ['7', '28', 'Ans = 7'],
        ['1/3', '4/3 ≈ 1.33333333333', 'Ans = 1/3'],
        ['√2', '4·√(2) ≈ 5.65685424949', 'Ans = √(2)'],
        // Diese Nullstelle kennt STD nur gerundet.
        ['x^5 = x+1', '≈ 4.66921591305', 'Ans ≈ 1.16730397826'],
    ])('nennt ein benutztes ANS von %s', (source, expected, note) => {
        inStandard(source);
        type('2', '[data-calculus-to]');
        compute('2·Ans·x', 'integral');
        expect(titles()[0]).toBe(`∫ₐᵇ  2·Ans·x (von 0 bis 2, ${note})`);
        expect(text('#view7 .report-details li strong')).toBe(expected);
    });

    it('stellt eine Rechnung mit ihrem ANS wieder her und lässt das der Sitzung stehen', () => {
        inStandard('7');
        compute('Ans·x²', 'first');
        inStandard('5');
        compute('Ans·x', 'first');
        entries()[1]?.click();
        expect(fieldOf('expression').value).toBe('Ans·x²');
        expect(formula('.calculus-result')).toBe('f′(x)=14x');
        // = rechnet dieselbe Aufgabe mit demselben ANS noch einmal, auch als andere Operation.
        click('#execute');
        expect(formula('.calculus-result')).toBe('f′(x)=14x');
        operate('second');
        expect(formula('.calculus-result')).toBe('f″(x)=14');
        // Sobald sich die Aufgabe ändert, gilt wieder das ANS der Sitzung.
        type('Ans·x³', EXPRESSION);
        operate('first');
        expect(formula('.calculus-result')).toBe('f′(x)=15x2');
    });

    it('rechnet eine wieder geöffnete Aufgabe mit dem neuen ANS, sobald es eines gibt', () => {
        inStandard('7');
        compute('Ans·x²', 'first');
        entries()[0]?.click();
        inStandard('5');
        expect(fieldOf('expression').value).toBe('Ans·x²');
        operate('first');
        expect(formula('.calculus-result')).toBe('f′(x)=10x');
    });

    it('zeigt nach der Auswahl genau das frühere Ergebnis samt Grenzen', () => {
        type('2', '[data-calculus-to]');
        compute('x²', 'integral');
        type('5', '[data-calculus-to]');
        compute('x²', 'integral');
        entries()[1]?.click();
        expect(fieldOf('to').value).toBe('2');
        expect(formula('.calculus-result')).toContain('=83');
        click('#execute');
        expect(formula('.calculus-result')).toContain('=83');
    });

    it('bleibt nach einer Rechnung aufgeklappt', () => {
        compute('x²', 'first');
        query<HTMLDetailsElement>('#view7 .report-details').open = true;
        compute('x³', 'first');
        expect(query<HTMLDetailsElement>('#view7 .report-details').open).toBe(true);
        expect(entries()).toHaveLength(2);
    });

    it('beginnt nach dem Ausschalten leer und zugeklappt', () => {
        compute('x²', 'first');
        query<HTMLDetailsElement>('#view7 .report-details').open = true;
        click('#power');
        click('#power');
        openTab('ANA');
        compute('x³', 'first');
        expect(entries()).toHaveLength(1);
        expect(query<HTMLDetailsElement>('#view7 .report-details').open).toBe(false);
    });
});
