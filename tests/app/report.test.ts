import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalculatorError } from '../../src/core/errors.ts';
import {
    createExpressionField,
    createReportMessage,
    createTabbedReport,
    remember,
    renderEmpty,
    renderExamples,
    renderFacts,
    renderHistory,
    renderSteps,
    toneOf,
} from '../../src/ui/report.ts';
import { press } from './harness.ts';

afterEach(() => {
    document.body.replaceChildren();
});

describe('createTabbedReport', () => {
    const onSelect = vi.fn<(name: 'graph' | 'steps' | 'values') => void>();
    const create = () =>
        createTabbedReport(
            'demo',
            'Graph, Werte und Rechenweg',
            [
                { name: 'graph', label: 'Graph', className: 'report-panel demo-graph' },
                { name: 'values', label: 'Werte' },
                { name: 'steps', label: 'Rechenweg' },
            ],
            onSelect,
        );
    let report: ReturnType<typeof create>;
    const visible = (): string[] =>
        Object.values(report.panels)
            .filter(({ hidden }) => !hidden)
            .map(({ id }) => id);

    beforeEach(() => {
        onSelect.mockClear();
        report = create();
        document.body.append(report.tablist, ...Object.values(report.panels));
    });

    it('verbindet jeden Reiter mit seinem Bereich', () => {
        expect(report.tablist.getAttribute('aria-label')).toBe('Graph, Werte und Rechenweg');
        for (const tab of report.tablist.querySelectorAll('[role="tab"]')) {
            const panel = document.getElementById(tab.getAttribute('aria-controls') ?? '');
            expect(panel?.getAttribute('role')).toBe('tabpanel');
            expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id);
        }
        expect(report.tabs.values.id).toBe('demo-tab-values');
    });

    it('zeigt zuerst den ersten Bereich, ohne eine Wahl zu melden', () => {
        expect(report.selected()).toBe('graph');
        expect(visible()).toEqual(['demo-panel-graph']);
        expect(report.tabs.graph.getAttribute('aria-selected')).toBe('true');
        expect(report.tabs.values.tabIndex).toBe(-1);
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('wechselt mit Klick, Pfeiltasten und Aufruf', () => {
        report.tabs.values.click();
        expect(visible()).toEqual(['demo-panel-values']);
        press(report.tabs.values, 'ArrowRight');
        expect(visible()).toEqual(['demo-panel-steps']);
        expect(document.activeElement).toBe(report.tabs.steps);
        report.select('graph');
        expect(report.selected()).toBe('graph');
        expect(onSelect.mock.calls).toEqual([['values'], ['steps'], ['graph']]);
    });

    it('macht nur rollende Bereiche mit der Tastatur erreichbar', () => {
        expect(report.panels.values.tabIndex).toBe(0);
        expect(report.panels.graph.hasAttribute('tabindex')).toBe(false);
        expect(report.panels.graph.className).toBe('report-panel demo-graph');
    });
});

describe('Bausteine der Ansichten', () => {
    it('zeigt Meldungen mit ihrem Ton und nimmt sie zurück', () => {
        const { element, show } = createReportMessage();
        expect([element.getAttribute('role'), element.hidden]).toEqual(['alert', true]);
        show('Ausdruck unvollständig');
        expect(element.className).toBe('report-message is-error');
        expect([element.textContent, element.hidden]).toEqual(['Ausdruck unvollständig', false]);
        show('Gerundet', 'info');
        expect(element.className).toBe('report-message is-info');
        show('');
        expect(element.hidden).toBe(true);
    });

    it('hält den Bereich für Hinweise ständig bereit, sonst würde der erste nicht vorgelesen', () => {
        const { element, show } = createReportMessage('status', { 'data-hint': true });
        expect(element.getAttribute('role')).toBe('status');
        expect(element.hasAttribute('data-hint')).toBe(true);
        expect([element.textContent, element.hidden]).toEqual(['', false]);
        show('Gerundet', 'info');
        expect(element.textContent).toBe('Gerundet');
        show('');
        expect([element.textContent, element.hidden]).toEqual(['', false]);
    });

    it('macht eine Meldung nur dann mit der Tastatur erreichbar, wenn sie rollt', () => {
        const { element, show } = createReportMessage('status');
        document.body.append(element);
        let height = 90;
        Object.defineProperty(element, 'scrollHeight', { get: () => height });
        Object.defineProperty(element, 'clientHeight', { get: () => 40 });
        show('Sehr lang');
        expect(element.tabIndex).toBe(0);
        element.focus();
        const resize = (next: number): void => {
            height = next;
            window.dispatchEvent(new Event('resize'));
        };
        resize(40);
        // Ohne tabindex verlöre, wer sie gerade liest, in einem Browser den Fokus.
        expect(element.tabIndex).toBe(0);
        element.blur();
        resize(40);
        expect(element.hasAttribute('tabindex')).toBe(false);
        resize(90);
        expect(element.tabIndex).toBe(0);
        height = 40;
        show('Kurz');
        expect(element.hasAttribute('tabindex')).toBe(false);
    });

    it.each([
        [new CalculatorError('incomplete', 'Ausdruck unvollständig'), 'info'],
        [new CalculatorError('syntax', 'Unerwartetes Zeichen'), 'error'],
        [new Error('kaputt'), 'error'],
    ])('nennt nur Unfertiges beim Tippen keinen Fehler: %s', (error, tone) => {
        expect(toneOf(error)).toBe(tone);
        expect(toneOf(error, false)).toBe('error');
    });

    it('schaltet in Feldern für Ausdrücke Vorschläge und Korrekturen ab', () => {
        const field = createExpressionField('Untere Grenze a', { value: '0', 'data-from': true });
        expect(field.value).toBe('0');
        expect(field.getAttribute('aria-label')).toBe('Untere Grenze a');
        expect(field.hasAttribute('data-from')).toBe(true);
        expect([field.autocomplete, field.getAttribute('spellcheck')]).toEqual(['off', 'false']);
    });

    it('bietet Beispiele mit Anmerkung zum Antippen an', () => {
        const onChoose = vi.fn();
        const examples = renderExamples('Starte so:', [
            { source: '<b>1/3</b>', note: 'Bruch', onChoose },
            { source: '√2', note: 'Wurzel', onChoose: () => undefined },
        ]);
        expect(examples.className).toBe('report-examples');
        expect(examples.querySelector('.report-empty')?.textContent).toBe('Starte so:');
        const [first, second] = examples.querySelectorAll('button');
        expect(first?.querySelector('span')?.textContent).toBe('<b>1/3</b>');
        expect(second?.querySelector('small')?.textContent).toBe('Wurzel');
        first?.click();
        expect(onChoose).toHaveBeenCalledTimes(1);
    });

    it('stellt Kennwerte und Rechenschritte als Listen dar', () => {
        const strong = document.createElement('strong');
        const facts = renderFacts([
            ['Fläche', '6'],
            ['Umfang', strong],
        ]);
        expect(facts.tagName).toBe('DL');
        expect([...facts.children].map(({ tagName }) => tagName)).toEqual(['DT', 'DD', 'DT', 'DD']);
        expect(facts.lastElementChild?.firstChild).toBe(strong);
        expect(renderFacts([], 'report-facts is-code').className).toBe('report-facts is-code');

        const steps = renderSteps([
            ['Faktor', '1 km = 1000 m', ', also'],
            ['Ergebnis', '5 km'],
        ]);
        expect(steps.tagName).toBe('OL');
        expect([...steps.querySelectorAll('li')].map(({ textContent }) => textContent)).toEqual([
            'Faktor1 km = 1000 m, also',
            'Ergebnis5 km',
        ]);
        expect(steps.querySelector('p')?.textContent).toBe('Faktor');
    });

    it('merkt sich die letzten 30 Rechnungen, die neueste zuerst', () => {
        let history: readonly number[] = [];
        for (let entry = 1; entry <= 40; entry += 1) history = remember(history, entry);
        expect(history).toEqual(Array.from({ length: 30 }, (_, index) => 40 - index));
    });

    it('zeigt den Verlauf aufklappbar und nur mit Einträgen', () => {
        expect(renderHistory([])).toEqual([]);
        const onChoose = vi.fn();
        const [details] = renderHistory([
            { title: '1+1', result: '2', onChoose: () => undefined },
            { title: '2+2', result: '4', onChoose },
        ]);
        expect(details?.open).toBe(false);
        expect(details?.querySelector('summary')?.textContent).toBe('Verlauf (2)');
        const entries = details?.querySelectorAll('li button') ?? [];
        expect(Array.from(entries, ({ textContent }) => textContent)).toEqual(['1+12', '2+24']);
        details?.querySelectorAll<HTMLElement>('li button')[1]?.click();
        expect(onChoose).toHaveBeenCalledTimes(1);
    });

    it('lässt den Verlauf in jedem Modus so weit offen, wie er war', () => {
        const items = [{ title: '1+1', result: '2', onChoose: () => undefined }];
        const [first, second] = ['CONV', 'TRIG'].map((id) => {
            const view = document.createElement('section');
            view.id = id;
            view.className = 'view-content';
            document.body.append(view);
            return view;
        });
        if (first === undefined || second === undefined) throw new Error('Ansichten fehlen');
        const details = (view: HTMLElement): HTMLDetailsElement | null =>
            view.querySelector('details');
        const show = (view: HTMLElement, rows = items): void => {
            first.hidden = view !== first;
            second.hidden = view !== second;
            view.replaceChildren(...renderHistory(rows));
        };
        show(first);
        details(first)?.setAttribute('open', '');
        show(first);
        expect(details(first)?.open).toBe(true);
        show(second);
        expect(details(second)?.open).toBe(false);
        show(first);
        expect(details(first)?.open).toBe(true);
        // Nach dem Ausschalten beginnt ein neuer Verlauf zugeklappt.
        show(first, []);
        show(first);
        expect(details(first)?.open).toBe(false);
    });

    it('füllt leere Bereiche mit einem Satz', () => {
        const { className, textContent } = renderEmpty('Noch kein Rechenweg.');
        expect([className, textContent]).toEqual(['report-empty', 'Noch kein Rechenweg.']);
    });
});
