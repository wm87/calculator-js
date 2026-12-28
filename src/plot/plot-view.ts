import type { Value } from '../core/calculus/value.ts';
import { mentionsAns } from '../core/expression/ans.ts';
import { button, h, requireElement, setFlag } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import { createInsertKeys, type Insertion } from '../ui/insert-keys.ts';
import {
    createExpressionField,
    createTabbedReport,
    renderExamples,
    type ReportTab,
    type TabbedReport,
} from '../ui/report.ts';
import { focusField, insertText, replaceText, setTexts } from '../ui/text-field.ts';
import type { Session, View, ViewContext } from '../views/view.ts';
import { createDiscussionPanel, type DiscussionPanel } from './discussion-panel.ts';
import { GraphPanel } from './graph-panel.ts';
import { readDrawing, type Drawing, type FieldName, type PlotTexts } from './reading.ts';
import { StudyRunner, type StudyOutcome } from './study-runner.ts';
import { summarize, type Place, type StudyRequest } from './study.ts';
import { createValuesPanel, type ValuesPanel } from './values-panel.ts';

type TabName = 'discussion' | 'graph' | 'values';

const TABS_LABEL = 'Graph, Kurvendiskussion und Wertetabelle';
const TABS: readonly [ReportTab<TabName>, ...ReportTab<TabName>[]] = [
    { name: 'graph', label: 'Graph', className: 'report-panel plot-graph' },
    { name: 'discussion', label: 'Diskussion' },
    { name: 'values', label: 'Werte' },
];

const DEFAULTS: PlotTexts = { expression: '', from: '-10', to: '10' };
const DEFAULT_POSITION = '0';
const FIELD_NAMES = ['expression', 'from', 'to'] as const;

/** Bausteine, die auf dem Tastenfeld fehlen */
const INSERTIONS: readonly Insertion[] = [
    ['sin', 'sin(', 'Sinus einfügen'],
    ['cos', 'cos(', 'Kosinus einfügen'],
    ['tan', 'tan(', 'Tangens einfügen'],
    ['eˣ', 'e^(', 'Exponentialfunktion einfügen'],
    ['|x|', '|', 'Betragsstrich einfügen'],
    [';', '; ', 'Weitere Funktion anfügen'],
];

/** Einstieg für den leeren Zustand: je ein typischer Fall */
const EXAMPLES: readonly (readonly [texts: PlotTexts, note: string])[] = [
    [{ expression: 'x³ − 3x', from: '-3', to: '3' }, 'Extrema, Wendepunkt'],
    [{ expression: '(x²+1)/(x−1)', from: '-6', to: '8' }, 'Pol, Asymptoten'],
    [{ expression: 'sin(x); cos(x)', from: '-2π', to: '2π' }, 'Schnittpunkte'],
    [{ expression: 'x·e^(−x)', from: '-1', to: '6' }, 'Verhalten für x → ∞'],
];

type Fields = Readonly<Record<FieldName, HTMLInputElement>>;

const createFields = (): Fields => ({
    expression: createExpressionField('Funktionen, durch Semikolon getrennt', {
        placeholder: 'z. B. sin(x); x²/20',
        'data-plot-expr': true,
    }),
    from: createExpressionField('Intervall von', { value: DEFAULTS.from, 'data-plot-min': true }),
    to: createExpressionField('Intervall bis', { value: DEFAULTS.to, 'data-plot-max': true }),
});

/** Untermenü mit den Feldern, aus denen der Graph entsteht */
const createControls = (
    { expression, from, to }: Fields,
    onPlot: () => void,
    onResetZoom: () => void,
    onInsert: (value: string) => void,
): HTMLElement[] => [
    h(
        'div',
        { class: 'plot-term' },
        expression,
        button('Zeichnen', onPlot, { 'data-plot-show': true }),
    ),
    h(
        'div',
        { class: 'plot-range' },
        h('label', {}, 'von', from),
        h('label', {}, 'bis', to),
        button('Zoom 1:1', onResetZoom, {
            title: 'Ausschnitt zurücksetzen',
            'data-plot-zoom-reset': true,
        }),
    ),
    h(
        'div',
        { class: 'submenu-keys' },
        h(
            'div',
            { role: 'group', 'aria-label': 'Einfügen' },
            ...createInsertKeys('plot', INSERTIONS, onInsert),
        ),
    ),
];

/** Beispiele für den leeren Zustand; danach bekommt `next` den Fokus, denn sie verschwinden. */
const renderStart = (fields: Fields, onPlot: () => void, next: () => HTMLElement): HTMLElement =>
    renderExamples(
        'Gib eine Funktion ein oder starte so:',
        EXAMPLES.map(([texts, note]) => {
            const start = (): void => {
                for (const name of FIELD_NAMES) replaceText(fields[name], texts[name]);
                onPlot();
            };
            const onChoose = (): void => {
                keepFocus(start, next);
            };
            return { source: texts.expression, note, onChoose };
        }),
    );

/** Auftrag für den Worker; Funktionen lassen sich nicht verschicken, ihre Texte schon. */
const requestOf = ({ functions, range, ans }: Drawing): StudyRequest => ({
    sources: functions.map(({ source }) => source),
    ans,
    from: { value: range.min, exact: range.from },
    to: { value: range.max, exact: range.to },
});

class PlotView implements View {
    readonly #session: Session;
    readonly #submenu: HTMLElement;
    readonly #status = requireElement('#view3 > [role="status"]', HTMLElement);
    readonly #announcement = h('p', {
        class: 'sr-only',
        role: 'status',
        'data-plot-summary': true,
    });
    readonly #runner = new StudyRunner();
    readonly #fields = createFields();
    readonly #controls: readonly HTMLElement[];
    readonly #report: TabbedReport<TabName>;
    readonly #graph: GraphPanel;
    readonly #discussion: DiscussionPanel;
    readonly #values: ValuesPanel;
    /** Feld, das zuletzt den Fokus hatte */
    #active = this.#fields.expression;
    #drawing: Drawing | null = null;
    /** ANS beim letzten Zeichnen. Alle Felder meinen dieses, bis neu gezeichnet wird. */
    #drawnAns: Value | null = null;
    #drawnResultCount = 0;

    constructor({ submenu, session }: ViewContext) {
        this.#submenu = submenu;
        this.#session = session;
        this.#report = createTabbedReport<TabName>('plot', TABS_LABEL, TABS, (name) => {
            if (name === 'values') this.#values.open();
            if (name === 'graph') this.#graph.draw();
        });
        const { panels, tablist } = this.#report;
        this.#graph = new GraphPanel(
            panels.graph,
            renderStart(this.#fields, this.execute, () => this.#graph.canvas),
            DEFAULT_POSITION,
            {
                ans: () => (this.#drawing === null ? session.ans : this.#drawnAns),
                explain: (error) => session.explain(error),
            },
        );
        this.#discussion = createDiscussionPanel(panels.discussion, this.#showPlace);
        this.#values = createValuesPanel(panels.values);
        this.#controls = createControls(
            this.#fields,
            this.execute,
            () => {
                this.#graph.resetZoom();
            },
            (value) => {
                insertText(this.field(), value);
            },
        );
        this.#status.before(tablist, ...Object.values(panels));
        this.#status.after(this.#announcement);
        this.#listen();
        this.reset();
    }

    // --- Eingaben ---

    #listen(): void {
        const inputs = FIELD_NAMES.map((name) => this.#fields[name]);
        for (const field of [...inputs, this.#graph.field]) {
            field.addEventListener('focus', () => {
                this.#active = field;
            });
        }
        for (const field of inputs) {
            field.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' && !event.isComposing) this.execute();
            });
            field.addEventListener('input', () => {
                this.#showStatus('');
            });
        }
    }

    /** Meldung zu fehlerhaften Feldern; ohne Felder ist sie nur ein Hinweis. */
    #showStatus(message: string, faulty: readonly FieldName[] = []): void {
        this.#status.textContent = message;
        this.#status.classList.toggle('is-warning', faulty.length === 0);
        for (const name of FIELD_NAMES) {
            setFlag(this.#fields[name], 'aria-invalid', faulty.includes(name));
        }
    }

    /** Das Feld für x gehört zum Graphen und ist ohne ihn nicht zu sehen. */
    field(): HTMLInputElement {
        const { field, isFieldVisible } = this.#graph;
        return this.#active === field && !isFieldVisible ? this.#fields.expression : this.#active;
    }

    /** Grenzen und Stellen sind Zahlen; nur die Funktion darf ein x enthalten. */
    accepts(value: string): boolean {
        return value !== 'x' || this.field() === this.#fields.expression;
    }

    // --- Ablauf ---

    /** Liest alle Felder und zeichnet oder sagt, was fehlt. */
    readonly execute = (): void => {
        this.#drawnAns = this.#session.ans;
        this.#drawnResultCount = this.#session.resultCount;
        const { expression, from, to } = this.#fields;
        const texts = { expression: expression.value, from: from.value, to: to.value };
        const reading = readDrawing(texts, this.#drawnAns);
        if (reading.drawing === null) {
            this.#showStatus(this.#session.explain(reading.error), reading.fields);
        } else this.#showStatus(reading.hint);
        this.#setDrawing(reading.drawing);
    };

    #setDrawing(drawing: Drawing | null): void {
        this.#runner.cancel();
        this.#drawing = drawing;
        this.#announcement.textContent = '';
        // Zuerst verschwindet alles zu den vorigen Funktionen. Scheitert danach etwas, steht
        // nirgends mehr ihr Ergebnis, und die Kurvendiskussion wird trotzdem fertig.
        this.#values.set(drawing);
        this.#discussion.show(drawing, 'running');
        if (drawing !== null) this.#runner.run(requestOf(drawing), this.#finish);
        this.#graph.set(drawing);
        this.#report.select('graph');
    }

    readonly #finish = (outcome: StudyOutcome): void => {
        const study = typeof outcome === 'string' ? null : outcome;
        this.#discussion.show(this.#drawing, outcome);
        this.#graph.complete(study);
        this.#announcement.textContent = study === null ? '' : summarize(study);
    };

    /** Zeigt einen Punkt der Diskussion im Graphen. */
    readonly #showPlace = (place: Place): void => {
        const show = (): void => {
            this.#graph.choose(place);
            this.#report.select('graph');
            this.#graph.reveal(place);
        };
        keepFocus(show, () => this.#graph.canvas);
    };

    activate(): void {
        this.#submenu.replaceChildren(...this.#controls);
        this.#submenu.classList.add('is-stacked');
        this.#submenu.hidden = false;
        this.#noticeNewAns();
        this.#graph.draw();
    }

    /** Nach einem neuen Ergebnis passt ein gezeichnetes „Ans“ nicht mehr zu dem, was es heißt. */
    #noticeNewAns(): void {
        const { ans, resultCount } = this.#session;
        if (this.#drawing === null || this.#drawnResultCount === resultCount) return;
        // Gab es beim Zeichnen noch kein ANS, kommt auch keines im Graphen vor.
        const isDrawn = this.#drawnAns !== null;
        if (isDrawn && FIELD_NAMES.some((name) => mentionsAns(this.#fields[name].value))) {
            this.#showStatus('ANS hat sich geändert. „Zeichnen“ übernimmt den neuen Wert.');
            return;
        }
        this.#drawnAns = ans;
        this.#drawnResultCount = resultCount;
        if (mentionsAns(this.#graph.field.value)) this.#graph.readPosition();
    }

    // --- Zurücksetzen ---

    clearFields(): boolean {
        // Nur in sichtbare Felder schreibt der Browser mit Verlauf; `reset` verbirgt sie danach.
        this.#report.select('graph');
        this.#graph.revealField();
        const { expression, from, to } = this.#fields;
        setTexts([
            [this.#graph.field, DEFAULT_POSITION],
            [to, DEFAULTS.to],
            [from, DEFAULTS.from],
            [expression, DEFAULTS.expression],
        ]);
        return true;
    }

    clear(): void {
        this.reset();
        focusField(this.#fields.expression);
    }

    reset(): void {
        for (const name of FIELD_NAMES) replaceText(this.#fields[name], DEFAULTS[name]);
        replaceText(this.#graph.field, DEFAULT_POSITION);
        this.#active = this.#fields.expression;
        this.#showStatus('');
        this.#graph.resetLayers();
        this.#setDrawing(null);
    }
}

export const createPlotView = (context: ViewContext): View => new PlotView(context);
