import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spentSteps } from '../../src/core/budget.ts';
import { createEntry, type Entry } from '../../src/standard/entry.ts';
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
/** Text ohne die Namen für Vorleseprogramme und die unsichtbaren Zeichen des Formelsatzes */
const visible = (element: Element | null | undefined): string =>
    [...(element?.childNodes ?? [])]
        .filter((node) => !(node instanceof Element && node.classList.contains('sr-only')))
        .map(({ textContent }) => textContent ?? '')
        .join('')
        .replace(/[\u2061\u2062\u200B]/g, '')
        .replaceAll('⋅', '·');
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
/** Was die Knöpfe „Text“ und „LaTeX“ zur gewählten Rechnung in die Zwischenablage legen */
const copied = (): string[] => {
    const writeText = vi.fn<(copied: string) => Promise<void>>(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    document
        .querySelectorAll<HTMLElement>('#std-panel-details .report-export button')
        .forEach((button) => {
            button.click();
        });
    return writeText.mock.calls.map(([content]) => content);
};
const copy = (source: string): string[] => {
    calculate(source);
    return copied();
};
const line = (): string => copied()[0] ?? '';
const entry = (index: number, part: 'expression' | 'result'): HTMLButtonElement => {
    const button = [...document.querySelectorAll<HTMLButtonElement>(`.std-${part}`)].at(index);
    if (button === undefined) throw new Error(`Keine Zeile ${index}`);
    return button;
};
/** Name einer Schaltfläche aus ihrem Inhalt; was verborgen ist, zählt nicht dazu. */
const nameOf = (element: Element): string =>
    [...element.children]
        .filter((child) => child.getAttribute('aria-hidden') !== 'true')
        .map(({ textContent }) => textContent)
        .join('');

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
        calculate('∛2');
        expect(results().at(-1)).toBe('≈1.25992104989');
    });

    it('lässt bei gerundetem Ans exakt, was nicht davon abhängt', () => {
        const solutionsFor = (equation: string): string | undefined => {
            calculate('arsinh(1)');
            calculate(equation);
            return results().at(-1);
        };
        expect(solutionsFor('x²=Ans·x')).toBe('x1=0,x2≈0.88137358702');
        expect(solutionsFor('sin(x)=Ans')).toMatch(/^x1≈61\.8\S+,x2≈118\.1\S+, jeweils \+k·360$/);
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
        expect(results().at(-1)).toBe('x1=30,x2=150, jeweils +k·360');
        calculate('x²=−1');
        expect(results().at(-1)).toBe('keine reelle Lösung');
        memory('M+');
        expect(status()).toBe('Das letzte Ergebnis ist keine einzelne Zahl.');
        calculate('x=x');
        expect(results().at(-1)).toBe('gilt für jede Zahl');
        calculate('x/x=1');
        expect(results().at(-1)).toBe('gilt für alle x, für die beide Seiten definiert sind: x≠0');
        calculate('2x=4000000');
        expect(results().at(-1)).toBe('x=2000000');
        expect(display().value).toBe('2000000');
        click('#std-tab-steps');
        expect(text('#std-panel-steps')).toContain('durch Einsetzen geprüft');
    });

    it('sagt, ob eine Liste von Lösungen vollständig ist', () => {
        click('[data-std-angle]');
        calculate('sin(x)=x/1000');
        expect(results().at(-1)).toMatch(
            /^x1≈.*x6=0,.*x11≈.*, numerisch gesucht, weitere Lösungen sind möglich$/,
        );
        calculate('sinh(x)=1');
        expect(results().at(-1)).toBe('x≈0.88137358702');
    });

    it('nennt, für welche Vielfachen der Periode eine Lösung gilt', () => {
        calculate('sin(x)/x=0');
        expect(results().at(-1)).toBe('x1=180,x2=360, jeweils +k·360, nur für x≠0');
    });

    it('zeigt Ergebnisse, deren Zwischenwerte zu groß für einen Rechenweg sind', () => {
        calculate('9^9^9/9^9^9');
        expect(status()).toBe('');
        expect(results()).toEqual(['≈1']);
        expect(display().value).toBe('1');
        calculate('log(10^40000)');
        expect(status()).toBe('');
        expect(results().at(-1)).toBe('≈40000');
    });

    it('rechnet nach mehreren Lösungen mit der übernommenen weiter', () => {
        calculate('7');
        calculate('x²=5x−6');
        expect(store()).toContain('ANS = 2');
        pressKeys('+', '1', '=');
        expect(display().value).toBe('3');
        type('x²=4');
        memory('M+');
        expect(status()).toBe('Noch kein Wert für den Speicher');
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
        expect(store()).toContain('M ≈ −1.33333333333');
        click('#clear');
        expect(store()).toEqual(['DEG', 'ANS = 2', 'M ≈ −1.33333333333']);
        type('');
        memory('MR');
        expect(display().value).toBe('M');
        type('1/0');
        memory('M+');
        expect(status()).toBe('Division durch null');
        click('[data-std-shift]');
        memory('MC');
        expect(store()).toEqual(['DEG', 'ANS = 2']);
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
    });

    it('zeigt Details und Rechenweg der gewählten Rechnung', () => {
        expect(text('#std-panel-details')).toBe('Noch kein Ergebnis.');
        click('#std-tab-steps');
        expect(text('#std-panel-steps')).toBe('Noch kein Rechenweg.');
        calculate('2+3×4');
        calculate('7÷3');
        click('#std-tab-details');
        expect(text('#std-panel-details')).toContain('Gemischte Zahl');
        document.querySelector<HTMLElement>('.std-expression')?.click();
        expect(display().value).toBe('2+3×4');
        // Ein langer Rechenweg bremste sonst jede Rechnung.
        expect(query('#std-panel-steps').childElementCount).toBe(0);
        click('#std-tab-steps');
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

    it('kopiert Formeln, die ihren Wert behalten', () => {
        calculate('r=2');
        expect(copy('πr²')).toEqual([
            'π·r^2 = 4·π ≈ 12.5663706144 (r = 2)',
            '\\pi r^{2} = 4\\pi \\approx 12.5663706144\\text{ (}r = 2\\text{)}',
        ]);
        expect(copy('√2')).toEqual(['√(2) ≈ 1.41421356237', '\\sqrt{2} \\approx 1.41421356237']);
        expect(copy('5÷2E3')).toEqual([
            '5 ÷ (2·10^3) = 0.0025',
            '5 \\div \\left(2 \\cdot 10^{3}\\right) = 0.0025',
        ]);
        expect(copy('5^48')[0]).toBe('5^48 ≈ 3.5527136788·10^33');
    });

    it.each([
        ['sin(20)', 'Ans²+cos(20)²', '(sin(20))^2 + cos(20)^2 = 1 (DEG)', '=1'],
        ['200!', 'Ans/199!', '200!/199! = 200', '=200'],
        ['2^200', 'a=Ans/2^199', 'a = 2^200/2^199 = 2', '=2'],
        ['x^5=x+1', 'Ans·3', 'Ans × 3 ≈ 3.50191193478 (Ans ≈ 1.16730397826)', '≈3.50191193478'],
        ['1/3', 'Ans·3', '(1/3) × 3 = 1', '=1'],
        ['√2', 'Ans²', '(√(2))^2 = 2', '=2'],
        ['0.25', 'Ans·4', '(0.25) × 4 = 1', '=1'],
    ])('nennt nach %s das Ergebnis von %s so genau wie die Formel', (first, next, line, result) => {
        calculate(first);
        expect(copy(next)[0]).toBe(line);
        expect(results().at(-1)).toBe(result);
        click('#std-tab-steps');
        const steps = [...document.querySelectorAll('#std-panel-steps li .formula')].map(visible);
        expect(steps.at(-1)).toBe(result);
    });

    it('rechnet in der Vorschau mit dem genauen ANS', () => {
        vi.advanceTimersByTime(4300);
        calculate('sin(20)');
        type('Ans²+cos(20)²');
        expect(preview()).toBe('Ans2+cos(20)2=1');
    });

    it('schreibt Lösungen und Perioden als lesbare Gleichungen', () => {
        expect(copy('cos(x)=x/100')).toEqual([
            'cos(x) = x/100: x ≈ 55.9670123471 (DEG)',
            '\\cos\\left(x\\right) = \\frac{x}{100}\\text{: }x \\approx 55.9670123471\\text{ (DEG)}',
        ]);
        expect(copy('sin(x·sin(20))=1')).toEqual([
            'sin(x × sin(20)) = 1: x ≈ 263.142396015, jeweils + k·T mit T ≈ 1052.56958406 (DEG)',
            expect.stringContaining(
                'x \\approx 263.142396015\\text{, jeweils }+ k \\cdot T\\text{ mit }T \\approx 1052.56958406',
            ),
        ]);
        expect(copy('sin(x·(√2−1))=1')[0]).toBe(
            'sin(x × (√(2) − 1)) = 1: x = 90/(√(2) − 1) ≈ 217.279220614, jeweils + k·360/(√(2) − 1) (DEG)',
        );
        calculate('sin(20)');
        expect(copy('Ans·x=sin(20)')[0]).toBe('(sin(20)) × x = sin(20): x = 1 (DEG)');
        click('[data-std-angle]');
        expect(copy('sin(ln(5)x)=0.3')[0]).toContain(', jeweils + k·T mit T ≈ 3.90396253166 (RAD)');
    });

    it('trennt Zahlen im Rechenweg sichtbar', () => {
        click('#std-tab-steps');
        const formulas = (source: string): Element[] => {
            calculate(source);
            return [...document.querySelectorAll('#std-panel-steps li .formula')];
        };
        expect(formulas('2(1+2)').map(visible)).toEqual(['=2·3', '=6']);
        // Das unsichtbare Malzeichen stünde zwischen zwei Ziffern für nichts.
        expect(formulas('2(1+2)')[0]?.textContent).toContain('⋅');
        expect(formulas('(√8+√2)²').at(-2)?.innerHTML).toContain('fence="true"');
        expect(formulas('1+cos(20)×2').map(visible)).toEqual([
            '≈1+0.939692620786×2',
            '≈1+1.87938524157',
            '≈2.87938524157',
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
    });

    it('führt mit ↓ zur angefangenen Eingabe zurück', () => {
        calculate('1+1');
        type('7×8');
        expect(press(display(), 'ArrowDown')).toBe(false);
        expect(display().value).toBe('7×8');
        press(display(), 'ArrowUp');
        expect(display().value).toBe('1+1');
        press(display(), 'ArrowDown');
        expect(display().value).toBe('7×8');
        expect(preview()).toBe('7×8=56');
        // Eine bearbeitete Zeile ist selbst eine angefangene Eingabe.
        press(display(), 'ArrowUp');
        type('1+12');
        expect(press(display(), 'ArrowDown')).toBe(false);
        press(display(), 'ArrowUp');
        press(display(), 'ArrowDown');
        expect(display().value).toBe('1+12');
    });

    it('lässt die Pfeiltasten Eingabehilfen, Auswahl und Browser', () => {
        calculate('2+3');
        type('7');
        const modifiers = [{ isComposing: true }, { shiftKey: true }, { altKey: true }];
        for (const modifier of modifiers) {
            expect(press(display(), 'ArrowUp', modifier)).toBe(false);
            expect(display().value).toBe('7');
        }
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
        expect(results()).toEqual(['≈7.88657867365·10374']);
        expect(query('.std-result msup').innerHTML).toBe('<mn>10</mn><mn>374</mn>');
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

describe('Verlauf in STD', () => {
    const run = (...sources: readonly string[]): void => {
        sources.forEach(calculate);
    };
    /** Setzt Variablen, Winkelmaß und ANS um, damit eine alte Zeile zeigen muss, was sie braucht. */
    const disturb = (): void => {
        run('r = 7', 'cosh(1)');
        click('[data-std-angle]');
    };

    it.each([
        { before: ['2^100'], source: '−2^100', keys: ['−'], line: '(2^100) − 2^100 = 0' },
        { before: ['cos(20)'], source: 'Ans−cos(20)', line: '(cos(20)) − cos(20) = 0 (DEG)' },
        { before: ['r=2^100'], source: 'Ans−2^100', line: '(2^100) − 2^100 = 0' },
        {
            before: ['r=0.3', 'sin(r)'],
            source: '2Ans',
            line: '2·(sin(r)) ≈ 0.0104719276628 (DEG, r = 0.3)',
        },
        { before: ['sin(30)'], source: 'Ans·2', line: '(0.5) × 2 = 1' },
        {
            before: ['x^5=x+1'],
            source: 'Ans−1',
            line: 'Ans − 1 ≈ 0.167303978261 (Ans ≈ 1.16730397826)',
        },
    ])('nennt nach $before genau, was $source rechnet', ({ before, source, line: expected }) => {
        run(...before, source.startsWith('−') ? `Ans${source}` : source);
        expect(line()).toBe(expected);
        const index = results().length - 1;
        const result = results().at(-1);
        disturb();
        if (expected.includes('r = 0.3')) run('r = 0.3');
        entry(index, 'expression').click();
        expect(line()).toBe(expected);
        click('#execute');
        expect(results().at(-1)).toBe(result);
        expect(line()).toBe(expected);
    });

    it('lässt Ans stehen, wenn die Rechnung dahinter nicht mehr dasselbe ergibt', () => {
        run('sin(20)');
        click('[data-std-angle]');
        expect(copy('Ans·2')[0]).toBe('Ans × 2 ≈ 0.684040286651 (Ans ≈ 0.342020143326)');
        type('0.3');
        memory('M+');
        run('cosh(M)');
        // M+ ändert M, ohne dass ein neues Ergebnis entsteht.
        type('');
        memory('M+');
        expect(copy('Ans·2')[0]).toBe('Ans × 2 ≈ 2.09067702826 (Ans ≈ 1.04533851413)');
        run('sin(1)');
        for (let count = 0; count < 12; count += 1) run('×1.1');
        expect(line()).toMatch(/^Ans × 1\.1 ≈ \S+ \(Ans ≈ \S+\)$/);
    });

    it('nennt den damaligen Wert von Ans auch, wo er am Ergebnis nichts ändert', () => {
        run('sin(20)');
        click('[data-std-angle]');
        expect(copy('0·Ans')[0]).toBe('0 × Ans = 0 (Ans ≈ 0.342020143326)');
        type('0.3');
        memory('M+');
        run('cosh(M)');
        type('');
        memory('M+');
        expect(copy('0·Ans')[0]).toBe('0 × Ans = 0 (Ans ≈ 1.04533851413)');
    });

    it.each([
        {
            before: ['x=20', 'sin(x)'],
            source: 'x=Ans',
            line: 'x = Ans ≈ 0.342020143326 (Ans ≈ 0.342020143326)',
        },
        {
            before: ['r=2', 'cosh(r)'],
            source: 'r=Ans/2',
            line: 'r = Ans/2 ≈ 1.88109784554 (Ans ≈ 3.76219569108)',
        },
        {
            before: ['x=20', 'sin(x)'],
            source: 'x²=Ans',
            line: 'x^2 = Ans: x_1 ≈ −0.584824882615, x_2 ≈ 0.584824882615 (Ans ≈ 0.342020143326)',
        },
        {
            before: ['x=20', 'sin(x)'],
            source: '|x|=Ans',
            line: '|x| = Ans: x_1 ≈ −0.342020143326, x_2 ≈ 0.342020143326 (Ans ≈ 0.342020143326)',
        },
        {
            // Auch x − 2 = x^101 − 2^101 hat nur die Lösung 2, ist aber eine andere Gleichung.
            before: ['x=2', 'x^101'],
            source: 'x−2=Ans−2^101',
            line: 'x − 2 = (2535301200456458802993406410752) − 2^101: x = 2',
        },
        {
            // sin^(−1) wäre die Umkehrfunktion.
            before: ['2−3'],
            source: 'sin^Ans(1)',
            line: 'sin(1)^(Ans) ≈ 57.2986884986 (DEG, Ans = −1)',
        },
        {
            // r² = sin(x) würde nach x aufgelöst.
            before: ['r=2', 'x=20', 'sin(x)'],
            source: 'r²=Ans',
            line: 'r^2 = Ans: r_1 ≈ −0.584824882615, r_2 ≈ 0.584824882615 (Ans ≈ 0.342020143326)',
        },
        {
            // Mit einer weiteren Klammer wäre der Ausdruck zu tief geschachtelt.
            before: ['sin(20)'],
            source: `${'('.repeat(199)}Ans${')'.repeat(199)}`,
            line: `${'('.repeat(199)}Ans${')'.repeat(199)} ≈ 0.342020143326 (Ans ≈ 0.342020143326)`,
        },
    ])('nimmt ANS nach $before in $source als feste Zahl', ({ before, source, line: expected }) => {
        run(...before, source);
        expect(status()).toBe('');
        expect(line()).toBe(expected);
        const result = results().at(-1);
        run('x=5', 'r=5');
        entry(before.length, 'expression').click();
        click('#execute');
        expect(results().at(-1)).toBe(result);
        expect(line()).toBe(expected);
    });

    it('rechnet eine aufwendige Gleichung nicht für den Verlauf ein zweites Mal ganz durch', () => {
        const start = { angleUnit: 'DEG', ans: null, variables: new Map() } as const;
        const origin = createEntry('sin(20)', start);
        const effortAfter = (...earlier: readonly Entry[]): number => {
            const before = spentSteps();
            createEntry('√x·sin(x)·e^x=Ans', { ...start, ans: origin.answer }, earlier);
            return spentSteps() - before;
        };
        expect(effortAfter(origin) - effortAfter()).toBeLessThan(400_000);
    });

    it('speichert mit x = Ans jeden Schritt einer Iteration', () => {
        click('[data-std-angle]');
        run('x=1');
        for (const value of ['0.540302305868', '0.857553215846', '0.654289790498']) {
            run('cos(x)', 'x=Ans');
            expect(store()).toEqual(['RAD', `ANS ≈ ${value}`, `x ≈ ${value}`, 'Variablen löschen']);
        }
    });

    it('fügt lange Zahlen aus anderen Modi vollständig ein', async () => {
        openTab('BIN');
        await vi.waitFor(() => query('[data-base-converter]'), { timeout: 20_000 });
        click('[data-radix-width="128"]');
        type('2**101-1');
        click('#execute');
        openTab('STD');
        expect(copy('Ans−2^101')[0]).toBe('(2535301200456458802993406410751) − 2^101 = −1');
    });

    it('nennt Winkelmaß und Werte in Verlauf, Kopie und Namen der Schaltflächen', () => {
        const readings = (): string[] => [visible(entry(-1, 'expression')), line()];
        run('sin(30)');
        expect(readings()).toEqual(['sin(30) (DEG)', 'sin(30) = 0.5 (DEG)']);
        click('[data-std-angle]');
        expect(line()).toBe('sin(30) = 0.5 (DEG)');
        run('sin(30)');
        expect(readings()).toEqual(['sin(30) (RAD)', 'sin(30) ≈ −0.988031624093 (RAD)']);
        run('30°');
        expect(line()).toBe('30° = π/6 ≈ 0.523598775598 (RAD)');
        run('sinh(1)');
        expect(line()).toBe('sinh(1) ≈ 1.17520119364');
        run('x=9', 'a=3', 'x²=a');
        expect(line()).toBe(
            'x^2 = a: x_1 = −√(3) ≈ −1.73205080757, x_2 = √(3) ≈ 1.73205080757 (a = 3)',
        );
        expect(nameOf(entry(-1, 'expression'))).toBe('x^2 = a (a = 3), erneut bearbeiten');
        type('5');
        memory('M+');
        run('2M');
        expect(readings()).toEqual(['2M (M=5)', '2·M = 10 (M = 5)']);
        run('m²=4');
        expect(line()).toBe('M^2 = 4: M_1 = −2, M_2 = 2');
    });

    it('stellt mit einer Zeile auch ihr Winkelmaß wieder ein', () => {
        run('sin(30)');
        click('[data-std-angle]');
        run('sin(30)', '1+1');
        entry(0, 'expression').click();
        expect(text('[data-std-unit]')).toBe('DEG');
        expect(preview()).toBe('sin(30)=0.5');
        click('[data-std-angle]');
        for (const [key, source, unit] of [
            ['ArrowUp', '1+1', 'RAD'],
            ['ArrowUp', 'sin(30)', 'RAD'],
            ['ArrowUp', 'sin(30)', 'DEG'],
            ['ArrowDown', 'sin(30)', 'RAD'],
            ['ArrowDown', '1+1', 'RAD'],
            ['ArrowUp', 'sin(30)', 'RAD'],
            ['ArrowUp', 'sin(30)', 'DEG'],
        ] as const) {
            press(display(), key);
            expect([display().value, text('[data-std-unit]')]).toEqual([source, unit]);
        }
        click('#execute');
        expect(line()).toBe('sin(30) = 0.5 (DEG)');
        // Die Zeile ist fertig; das selbst gewählte Winkelmaß gilt weiter.
        expect(text('[data-std-unit]')).toBe('RAD');
    });

    describe('wieder geöffnet', () => {
        const arrowUp = (count: number): void => {
            for (let step = 0; step < count; step += 1) press(display(), 'ArrowUp');
        };
        /** Winkelmaß und ANS, wie sie über dem Verlauf stehen */
        const state = (): string[] => store().slice(0, 2);
        /** Eine Zeile in DEG mit dem ANS von damals; heute gelten RAD und 7. */
        const prepare = (): void => {
            run('x^5=x+1', 'Ans·sin(30)');
            click('[data-std-angle]');
            run('7');
            arrowUp(2);
            expect(display().value).toBe('Ans·sin(30)');
            expect(state()).toEqual(['DEG', 'ANS ≈ 1.16730397826']);
            expect(preview()).toBe('Ans×sin(30)≈0.583651989131');
        };

        it.each([
            [
                'AC',
                () => {
                    click('#clear');
                },
            ],
            [
                'dem Leeren des Felds',
                () => {
                    type('');
                },
            ],
            [
                'dem Überschreiben',
                () => {
                    display().setSelectionRange(0, display().value.length);
                    const init = { data: '1', inputType: 'insertText', cancelable: true };
                    display().dispatchEvent(new InputEvent('beforeinput', init));
                    type('1');
                },
            ],
            [
                'dem Überschreiben mit dem Tastenfeld',
                () => {
                    display().setSelectionRange(0, display().value.length);
                    pressKeys('1');
                    expect(display().value).toBe('1');
                },
            ],
            [
                'dem Überschreiben mit einer Funktionstaste',
                () => {
                    display().setSelectionRange(0, display().value.length);
                    insert('sin(');
                    expect(display().value).toBe('sin(');
                },
            ],
            [
                'dem Überschreiben mit einem gespeicherten Wert',
                () => {
                    display().setSelectionRange(0, display().value.length);
                    click('[data-std-value="ANS"]');
                    expect(display().value).toBe('Ans');
                },
            ],
            [
                'dem Blättern bis zum Ende',
                () => {
                    ['', ''].forEach(() => press(display(), 'ArrowDown'));
                },
            ],
            [
                'einer Zeile ohne beides',
                () => {
                    entry(-1, 'expression').click();
                },
            ],
        ])('gibt sie nach %s Winkelmaß und ANS zurück', (_, leave) => {
            prepare();
            leave();
            expect(state()).toEqual(['RAD', 'ANS = 7']);
            type('Ans·sin(1)');
            expect(preview()).toBe('Ans×sin(1)≈5.89029689366');
        });

        it('rechnet sie bearbeitet mit ihrem Winkelmaß und ANS', () => {
            prepare();
            type('2Ans·sin(30)');
            expect(preview()).toBe('2Ans×sin(30)≈1.16730397826');
            memory('M+');
            expect(store()).toContain('M ≈ 1.16730397826');
            click('#execute');
            expect(line()).toBe('2·Ans × sin(30) ≈ 1.16730397826 (DEG, Ans ≈ 1.16730397826)');
            expect(state()).toEqual(['RAD', 'ANS ≈ 1.16730397826']);
        });

        it('gilt ihr Winkelmaß auch nach dem Blättern wieder', () => {
            prepare();
            type('3Ans·sin(30)');
            arrowUp(1);
            expect([display().value, ...state()]).toEqual(['7', 'RAD', 'ANS = 7']);
            press(display(), 'ArrowDown');
            expect(display().value).toBe('3Ans·sin(30)');
            expect(state()).toEqual(['DEG', 'ANS ≈ 1.16730397826']);
        });

        it('bleibt nach dem Ausschalten nichts davon übrig', () => {
            click('[data-std-angle]');
            run('x^5=x+1', 'Ans·sin(30)');
            for (let count = 0; count < 2; count += 1) click('[data-std-angle]');
            entry(-1, 'expression').click();
            expect(state()).toEqual(['RAD', 'ANS ≈ 1.16730397826']);
            for (let count = 0; count < 2; count += 1) click('#power');
            expect(state()).toEqual(['DEG', 'ANS: –']);
        });

        it('folgt der Winkelmaßtaste auch beim Weiterblättern', () => {
            run('1+1', '2+2');
            arrowUp(1);
            click('[data-std-angle]');
            arrowUp(1);
            expect([display().value, ...state()]).toEqual(['1+1', 'RAD', 'ANS = 4']);
            click('#clear');
            run('sin(30)');
            arrowUp(1);
            click('[data-std-angle]');
            expect(preview()).toBe('sin(30)≈0.45399049974');
            click('#clear');
            expect(text('[data-std-unit]')).toBe('GON');
        });

        it('übernimmt, was inzwischen ein anderer Modus gerechnet oder umgestellt hat', async () => {
            prepare();
            openTab('BIN');
            await vi.waitFor(() => query('[data-base-converter]'), { timeout: 20_000 });
            // Dort gilt das letzte Ergebnis, nicht das der alten Zeile.
            type('ans+1');
            openTab('STD');
            expect(state()).toEqual(['DEG', 'ANS ≈ 1.16730397826']);
            openTab('BIN');
            click('#execute');
            expect(display().value).toBe('8');
            openTab('STD');
            expect(state()).toEqual(['DEG', 'ANS = 8']);
            expect(preview()).toBe('Ans×sin(30)=4');
            openTab('TRIG');
            await vi.waitFor(() => query('[data-trig-unit="GON"]'), { timeout: 20_000 });
            click('[data-trig-unit="GON"]');
            openTab('STD');
            expect(state()).toEqual(['GON', 'ANS = 8']);
            expect(preview()).toBe('Ans×sin(30)≈3.63192399792');
            arrowUp(1);
            expect(state()).toEqual(['GON', 'ANS = 8']);
        });
    });

    it('kopiert Gleichungen und Zuweisungen samt ihrem Ergebnis', () => {
        for (const [source, expected] of [
            ['x²=5x−6', 'x^2 = 5·x − 6: x_1 = 2, x_2 = 3'],
            ['x²=−1', 'x^2 = −1: keine reelle Lösung'],
            ['x=x', 'x = x: gilt für jede Zahl'],
            ['2x=7', '2·x = 7: x = 3.5'],
            // Eine Zuweisung nennt ihren Wert nur einmal.
            ['r=2.5', 'r = 2.5'],
            ['r=5/2', 'r = 5/2 = 2.5'],
            ['r=√2', 'r = √(2) ≈ 1.41421356237'],
        ] as const) {
            expect(copy(source)[0]).toBe(expected);
        }
        copy('2x=7');
        expect(visible(query('.std-summary'))).toBe('2x=7: x=3.5');
        expect(copy('x²=−1')[1]).toBe('x^{2} = -1\\text{: }\\text{keine reelle Lösung}');
    });

    it('gibt jeder Schaltfläche einen Namen mit Formel oder Ergebnis', () => {
        run('1/3+1/4', '√8+√2', '3²', 'x²=5x−6', 'x²=−1');
        const names = (part: 'expression' | 'result'): string[] =>
            [...document.querySelectorAll(`.std-${part}`)].map(nameOf);
        expect(names('expression')).toEqual([
            '1/3 + 1/4, erneut bearbeiten',
            '√(8) + √(2), erneut bearbeiten',
            '3^2, erneut bearbeiten',
            'x^2 = 5·x − 6, erneut bearbeiten',
            'x^2 = −1, erneut bearbeiten',
        ]);
        expect(names('result')).toEqual([
            '= 7/12 ≈ 0.583333333333, einsetzen',
            '= 3·√(2) ≈ 4.24264068712, einsetzen',
            '= 9, einsetzen',
            'x_1 = 2, x_2 = 3, einsetzen',
            'keine reelle Lösung',
        ]);
    });

    it('behält höchstens 50 Zeilen', () => {
        for (let count = 1; count <= 52; count += 1) run(String(count));
        expect(results()).toHaveLength(50);
        expect(results()[0]).toBe('=3');
        entry(0, 'expression').click();
        expect(display().value).toBe('3');
        expect(document.querySelector('.std-entry.is-selected')).toBe(query('.std-entry'));
    });

    it('lässt sich leeren; Eingabe, ANS und Variablen bleiben', () => {
        const clearKey = query('[data-std-clear]');
        const examples = query('.std-shell .report-examples');
        expect([clearKey.hidden, examples.hidden]).toEqual([true, false]);
        run('r=2', '1/3');
        type('4+r');
        const stored = store();
        expect([clearKey.hidden, examples.hidden]).toEqual([false, true]);
        // Im rollenden Verlauf, der am Ende steht, sähe man die Taste nicht.
        expect(clearKey.closest('.report-panel')).toBeNull();
        clearKey.focus();
        clearKey.click();
        expect(results()).toEqual([]);
        expect([clearKey.hidden, examples.hidden]).toEqual([true, false]);
        expect(document.activeElement).toBe(query('#std-panel-tape'));
        expect(text('.std-shell [role="status"]')).toBe('Verlauf geleert');
        expect(text('#std-panel-details')).toBe('Noch kein Ergebnis.');
        expect(store()).toEqual(stored);
        expect(preview()).toBe('4+r=6');
        expect(press(display(), 'ArrowUp')).toBe(false);
        click('#execute');
        expect(results()).toEqual(['=6']);
        click('#std-tab-steps');
        clearKey.focus();
        clearKey.click();
        expect(document.activeElement).toBe(query('#std-panel-steps'));
        expect(text('#std-panel-steps')).toBe('Noch kein Rechenweg.');
    });
});

describe('Gespeicherte Werte in STD', () => {
    it.each([
        ['10', ['+', '5'], '15'],
        ['5', ['×', '3'], '15'],
        ['10', ['÷', '2'], '5'],
    ])('M+ nimmt nach %s und %j den Wert aus der Vorschau', (first, keys, expected) => {
        calculate(first);
        click('#backspace');
        pressKeys(...keys);
        expect(preview()).toBe(`Ans${keys.join('')}=${expected}`);
        memory('M+');
        expect(store()).toContain(`M = ${expected}`);
        click('#execute');
        expect(results().at(-1)).toBe(`=${expected}`);
    });

    it('zeigt nach M+, M− und MC sofort den neuen Stand', () => {
        calculate('5');
        memory('M+');
        type('2M');
        expect(preview()).toBe('2M=10');
        memory('M+');
        expect(store()).toContain('M = 15');
        expect(preview()).toBe('2M=30');
        click('[data-std-shift]');
        memory('M−');
        expect(preview()).toBe('2M=−30');
        click('[data-std-shift]');
        memory('MC');
        expect(preview()).toBe('2m');
        click('#execute');
        expect(status()).toBe('m hat noch keinen Wert. Mit „m = 5“ zuweisen.');
        type('4');
        memory('M+');
        type('M+M');
        expect(preview()).toBe('M+M=8');
    });

    it('rechnet auch im Speicher jenseits der Gleitkommazahlen genau', () => {
        type('10^400');
        memory('M+');
        type('10^400−3');
        click('[data-std-shift]');
        memory('M−');
        expect(store()).toContain('M = 3');
        type('√2');
        memory('M+');
        type('√2');
        click('[data-std-shift]');
        memory('M−');
        expect(store()).toContain('M = 3');
    });

    it('kennzeichnet gerundete Werte', () => {
        calculate('1/3');
        expect(store()).toEqual(['DEG', 'ANS ≈ 0.333333333333']);
        calculate('r=√2');
        expect(store()).toContain('r ≈ 1.41421356237');
        calculate('2^70');
        expect(store()[1]).toBe('ANS = 1180591620717411303424');
    });

    it('behält sie bei AC und löscht Variablen nur auf Wunsch', () => {
        for (const source of ['r=2.5', 'm=4', '√8+√2']) calculate(source);
        click('#std-tab-details');
        type('7');
        click('#clear');
        expect(display().value).toBe('');
        expect(preview()).toBe('');
        expect(query('#std-panel-tape').hidden).toBe(false);
        expect(text('#std-panel-details')).toBe('Noch kein Ergebnis.');
        click('#std-tab-steps');
        expect(text('#std-panel-steps')).toBe('Noch kein Rechenweg.');
        expect(document.querySelector('.std-entry.is-selected')).toBeNull();
        expect(results()).toEqual(['=2.5', '=4', '=32≈4.24264068712']);
        expect(store()).toEqual([
            'DEG',
            'ANS ≈ 4.24264068712',
            'r = 2.5',
            'M = 4',
            'Variablen löschen',
        ]);
        calculate('2r');
        expect(results().at(-1)).toBe('=5');
        type('3r');
        const forget = query('[data-std-forget]');
        forget.focus();
        forget.click();
        expect(document.activeElement).toBe(query('[data-std-value="ANS"]'));
        expect(store()).toEqual(['DEG', 'ANS = 5', 'M = 4']);
        expect(preview()).toBe('3r');
        for (let count = 0; count < 2; count += 1) click('#power');
        expect(store()).toEqual(['DEG', 'ANS: –']);
        expect(results()).toEqual([]);
        expect(query('.std-shell .report-examples').hidden).toBe(false);
    });

    it.each([
        ['STD', 'std'],
        ['TRIG', 'trig'],
    ])('beginnt in %s nach dem Einschalten wieder mit der ersten Belegung', async (tab, name) => {
        const open = async (): Promise<HTMLElement> => {
            openTab(tab);
            return vi.waitFor(() => query(`[data-${name}-shift]`), { timeout: 20_000 });
        };
        (await open()).click();
        expect(document.querySelector(`[data-${name}-insert="sin("]`)).toBeNull();
        click('#power');
        click('#power');
        expect((await open()).getAttribute('aria-pressed')).toBe('false');
        expect(document.querySelector(`[data-${name}-insert="sin("]`)).not.toBeNull();
    });
});

describe('Meldungen in STD', () => {
    it.each([
        ['tan(90)', 0, 'Tangens nicht definiert', ''],
        ['tan(100)', 2, 'Tangens nicht definiert', ''],
        ['5÷0', 0, 'Division durch null', 'Division durch null'],
    ])('prüft %s nach einem neuen Winkelmaß erneut', (source, steps, before, after) => {
        for (let step = 0; step < steps; step += 1) click('[data-std-angle]');
        calculate(source);
        expect(status()).toBe(before);
        click('[data-std-angle]');
        expect(status()).toBe(after);
        expect(query('.std-shell [role="alert"]').hidden).toBe(after === '');
    });

    it('speichert nicht null, was nur zu klein ist', () => {
        calculate('5');
        for (const source of ['12^−9000', 'q=0.99^100000']) {
            calculate(source);
            expect(status()).toBe('Ergebnis zu klein');
        }
        type('12^−9000');
        memory('M+');
        expect(status()).toBe('Ergebnis zu klein');
        expect(store()).toEqual(['DEG', 'ANS = 5']);
    });

    it('prüft auch nach einem Wechsel des Winkelmaßes in TRIG', async () => {
        calculate('tan(90)');
        openTab('TRIG');
        await vi.waitFor(() => query('[data-trig-unit="RAD"]'), { timeout: 20_000 });
        click('[data-trig-unit="RAD"]');
        openTab('STD');
        expect(preview()).toBe('tan(90)≈−1.99520041221');
        expect(status()).toBe('');
    });

    it.each(['ln(e^1000)', '0×e^1000', 'cos(90)×e^800'])(
        'zeigt %s trotz eines zu großen Zwischenwerts',
        (source) => {
            calculate('2+3');
            type(source);
            const [, expected] = preview().split('=');
            click('#execute');
            expect(status()).toBe('');
            expect(results()).toEqual(['=5', `=${expected ?? ''}`]);
            expect(store()).toContain(`ANS = ${expected ?? ''}`);
            expect(display().value).toBe(expected);
        },
    );
});

describe('Eingabe in STD', () => {
    /** So meldet der Browser Zeichen von Tottasten; sie lassen sich nicht verhindern. */
    const compose = (...steps: readonly string[]): void => {
        const field = display();
        field.setSelectionRange(0, field.value.length);
        for (const data of steps) {
            const init = { data, inputType: 'insertCompositionText', bubbles: true };
            field.dispatchEvent(new InputEvent('beforeinput', { ...init, cancelable: false }));
            field.value = data;
            field.dispatchEvent(new InputEvent('input', init));
        }
        field.dispatchEvent(new CompositionEvent('compositionend', { data: steps.at(-1) ?? '' }));
    };

    it.each([
        [['^'], '2', 'Ans^2', '9'],
        [['-'], '5', 'Ans-5', '-2'],
        [['×'], '5', 'Ans×5', '15'],
        [['^', '^2'], '', 'Ans^2', '9'],
        [['´', 'é'], '', 'é', 'é'],
        [['^', ''], '4', '4', '4'],
    ])('setzt nach 3 mit %j und %s fort', (steps, rest, source, expected) => {
        calculate('1+2');
        compose(...steps);
        type(`${display().value}${rest}`);
        expect(display().value).toBe(source);
        click('#execute');
        expect(display().value).toBe(expected);
    });

    it('macht die Vorschau nur für die Tastatur erreichbar, solange sie rollt', () => {
        const measure = (part: 'clientHeight' | 'clientWidth' | 'scrollHeight' | 'scrollWidth') =>
            vi.spyOn(Element.prototype, part, 'get');
        const [height, width] = [measure('scrollHeight'), measure('scrollWidth')];
        measure('clientHeight').mockReturnValue(60);
        measure('clientWidth').mockReturnValue(266);
        const stops = (): (string | null)[] =>
            [query('[data-std-preview]'), ...query('[data-std-preview]').children]
                .filter((area) => area.getAttribute('tabindex') === '0')
                .map((area) => `${area.role ?? ''} ${area.ariaLabel ?? ''}`);
        height.mockReturnValue(60);
        width.mockReturnValue(266);
        type('1/3');
        expect(stops()).toEqual([]);
        height.mockReturnValue(80);
        type('1/(1+1/3)');
        expect(stops()).toEqual(['group Vorschau']);
        height.mockReturnValue(60);
        width.mockReturnValue(600);
        window.dispatchEvent(new Event('resize'));
        expect(stops()).toEqual(['group Vorschau der Eingabe', 'group Vorschau des Ergebnisses']);
    });

    it('gibt dem Feld auf Telefonen auch nach = und Beispielen nicht den Fokus', () => {
        environment.prefersReducedMotion = true;
        const field = display();
        const select = vi.spyOn(field, 'select');
        const focus = vi.spyOn(field, 'focus');
        const example = query('.std-shell .report-examples button');
        example.focus();
        example.click();
        expect(document.activeElement).toBe(query('#std-panel-tape'));
        pressKeys('1', '+', '2', '=');
        expect(field.value).toBe('3');
        expect([field.selectionStart, field.selectionEnd]).toEqual([0, 1]);
        // `select()` gäbe dem Feld in Chromium den Fokus, in jsdom nicht.
        expect(select).not.toHaveBeenCalled();
        expect(focus).not.toHaveBeenCalled();
    });
});
