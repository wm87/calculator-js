import { row, toText, type Notation } from '../core/calculus/notation.ts';
import { ZERO } from '../core/calculus/term.ts';
import type { Value } from '../core/calculus/value.ts';
import { CalculatorError } from '../core/errors.ts';
import { ANGLE_UNITS } from '../core/expression/evaluator.ts';
import { parseExpression } from '../core/expression/parser.ts';
import { evaluateResult, type Environment } from '../core/standard/exact.ts';
import { chain, markRounded } from '../core/standard/result.ts';
import { explain } from '../core/standard/steps.ts';
import { nameOf } from '../core/standard/write.ts';
import { measureSelection } from '../ui/caret.ts';
import { button, h, isBrowserShortcut, setFlag } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import { createFormulaExport } from '../ui/formula-export.ts';
import { createInsertKeys, type Insertion } from '../ui/insert-keys.ts';
import { renderFormula } from '../ui/mathml.ts';
import {
    createReportMessage,
    createTabbedReport,
    renderEmpty,
    renderExamples,
    renderFacts,
    renderSteps,
    type ReportTab,
} from '../ui/report.ts';
import { insertText, setText } from '../ui/text-field.ts';
import type { Session, View, ViewContext } from '../views/view.ts';
import {
    continueInput,
    createEntry,
    describeEntry,
    readStatement,
    writeLine,
    writeInput,
    writeNotes,
    writeResult,
    writeStatement,
    writeStored,
    type Entry,
} from './entry.ts';

type TabName = 'details' | 'steps' | 'tape';

type Recalled = Pick<Entry, 'environment' | 'unit' | 'usesAns'> & {
    /** Stand der Sitzung beim Öffnen */
    readonly own: Pick<Session, 'angleUnit' | 'resultCount'>;
};

const MAX_ENTRIES = 50;
const MEMORY = 'm';
/** M+ und M− rechnen wie jede andere Eingabe, damit auch der Speicher exakt bleibt. */
const MEMORY_KEYS = {
    'M+': parseExpression('m + v'),
    'M−': parseExpression('m − v'),
} as const;
const EMPTY_MEMORY: Value = { value: 0, exact: ZERO };
/** Nach „=“ setzen diese Zeichen die Rechnung mit ANS fort. */
const CONTINUING_KEYS: ReadonlySet<string> = new Set([
    '+',
    '-',
    '−',
    '×',
    '*',
    '·',
    '÷',
    '/',
    '^',
    '%',
    '!',
    '²',
    '³',
    ' mod ',
    ' nCr ',
    ' nPr ',
]);

const TABS: readonly [ReportTab<TabName>, ...ReportTab<TabName>[]] = [
    { name: 'tape', label: 'Verlauf' },
    { name: 'details', label: 'Details' },
    { name: 'steps', label: 'Rechenweg' },
];

/** Tasten der beiden Ebenen; `2nd` schaltet wie auf einem Taschenrechner für eine Taste um. */
const LAYERS: readonly [readonly Insertion[], readonly Insertion[]] = [
    [
        ['sin', 'sin(', 'Sinus einfügen'],
        ['cos', 'cos(', 'Kosinus einfügen'],
        ['tan', 'tan(', 'Tangens einfügen'],
        ['x²', '²', 'Quadrat einfügen'],
        ['a/b', '/', 'Bruchstrich einfügen'],
        ['n!', '!', 'Fakultät einfügen'],
        ['|x|', '|', 'Betragsstrich einfügen'],
        ['a=b', ' = ', 'Gleichheitszeichen für Gleichungen einfügen'],
    ],
    [
        ['sin⁻¹', 'sin⁻¹(', 'Arkussinus einfügen'],
        ['cos⁻¹', 'cos⁻¹(', 'Arkuskosinus einfügen'],
        ['tan⁻¹', 'tan⁻¹(', 'Arkustangens einfügen'],
        ['x³', '³', 'Dritte Potenz einfügen'],
        ['³√', '∛(', 'Kubikwurzel einfügen'],
        ['nCr', ' nCr ', 'Kombinationen einfügen'],
        ['mod', ' mod ', 'Divisionsrest einfügen'],
        [';', '; ', 'Trennzeichen für Argumente einfügen'],
    ],
];

const EXAMPLES: readonly (readonly [source: string, note: string])[] = [
    ['√8 + √2', 'exakte Wurzeln'],
    ['x² = 5x − 6', 'Gleichung lösen'],
    ['3 + 4×(2−5)^2', 'mit Rechenweg'],
    ['49 nCr 6', 'Kombinatorik'],
];

/** Ein rollender Bereich muss auch mit der Tastatur erreichbar sein, ein anderer soll es nicht. */
function setScrollable(area: Element, label: string, isScrolling: boolean): void {
    const attributes = { tabindex: '0', role: 'group', 'aria-label': label };
    for (const [name, value] of Object.entries(attributes)) {
        if (isScrolling) area.setAttribute(name, value);
        else area.removeAttribute(name);
    }
}

/**
 * Schaltfläche mit einer Formel und einem kleineren Zusatz. Aus Formelsatz bilden Browser keinen
 * Namen; den trägt deshalb ein unsichtbarer Text.
 */
function createFormulaButton(
    name: string,
    [formula, addition]: readonly [Notation, Notation | null],
    onClick: () => void,
    attributes: Parameters<typeof button>[2],
): HTMLButtonElement {
    const element = button('', onClick, attributes);
    const typeset = renderFormula(formula);
    typeset.setAttribute('aria-hidden', 'true');
    element.append(h('span', { class: 'sr-only' }, name), typeset);
    if (addition !== null) {
        element.append(h('small', { 'aria-hidden': true }, renderFormula(addition)));
    }
    return element;
}

export function createStandardView({ display, submenu, session }: ViewContext): View {
    const renderExport = createFormulaExport();
    let entries: readonly Entry[] = [];
    let variables: ReadonlyMap<string, Value> = new Map();
    /** Das Eingabefeld zeigt das letzte Ergebnis; die nächste Eingabe ersetzt es. */
    let isFresh = false;
    /** Kennung des Ergebnisses im Eingabefeld; ein anderer Modus kann inzwischen gerechnet haben. */
    let shownResult = 0;

    /** Schon während des Intros ist STD der offene Modus. */
    const isActive = (): boolean =>
        display.closest('[data-layout="tape"], [data-layout="intro"]') !== null;
    /**
     * Wieder geöffnete Zeile. Solange sie im Feld steht, gelten ihr Winkelmaß und ihr ANS; die der
     * Sitzung bleiben unberührt und gelten danach wieder.
     */
    let recalled: Recalled | null = null;
    const environmentOf = (): Environment => ({
        angleUnit: recalled?.unit ?? session.angleUnit,
        ans: recalled?.usesAns === true ? recalled.environment.ans : session.ans,
        variables,
    });

    // --- Aufbau ---

    const store = h('div', {
        class: 'std-store',
        role: 'group',
        'aria-label': 'Gespeicherte Werte',
    });
    const { tablist, tabs, panels, select, selected } = createTabbedReport(
        'std',
        'Verlauf, Details und Rechenweg',
        TABS,
        (name) => {
            if (name === 'tape') showLatest();
            if (name === 'steps') renderPath();
        },
    );
    const showLatest = (): void => {
        panels.tape.scrollTop = panels.tape.scrollHeight;
    };
    const tape = h('div', {
        class: 'std-tape',
        role: 'log',
        'aria-label': 'Rechenverlauf',
        'aria-live': 'off',
    });
    // Vorgelesen wird nur das neue Ergebnis, und zwar in jedem Reiter.
    const announcement = h('p', { class: 'sr-only', role: 'status' });
    const examples = renderExamples(
        'Rechne los oder starte mit einem Beispiel:',
        EXAMPLES.map(([source, note]) => ({
            source,
            note,
            onChoose: () => {
                keepFocus(
                    () => {
                        setText(display, source);
                        execute();
                    },
                    () => panels.tape,
                );
            },
        })),
    );
    const clearKey = button(
        'Verlauf leeren',
        () => {
            keepFocus(clearTape, () => panels[selected()]);
            announcement.textContent = 'Verlauf geleert';
        },
        {
            class: 'std-clear',
            title: 'Alle Zeilen löschen; ANS und Variablen bleiben',
            'data-std-clear': true,
        },
    );
    panels.tape.append(examples, tape);
    const message = createReportMessage();
    const preview = h('div', { class: 'std-preview', 'data-std-preview': true });

    display.before(
        h(
            'div',
            { class: 'std-shell' },
            tablist,
            h('div', { class: 'std-status' }, store, clearKey),
            ...Object.values(panels),
            message.element,
            announcement,
            preview,
        ),
    );

    // --- Meldungen und Vorschau ---

    /** Winkelmaß und Werte, mit denen die gezeigte Meldung zustande kam */
    let stated = environmentOf();
    const showStatus = (content: string): void => {
        stated = environmentOf();
        message.show(content);
        // Die Meldung nimmt der Vorschau Platz.
        markScrolling();
    };

    /** Hohe Brüche rollen in der Vorschau, breite Zahlen in ihrer eigenen Zeile. */
    const markScrolling = (): void => {
        setScrollable(preview, 'Vorschau', preview.scrollHeight > preview.clientHeight);
        Array.from(preview.children).forEach((line, index) => {
            const label = index === 0 ? 'Vorschau der Eingabe' : 'Vorschau des Ergebnisses';
            setScrollable(line, label, line.scrollWidth > line.clientWidth);
        });
    };
    window.addEventListener('resize', markScrolling);

    const isAtLatest = (): boolean => {
        const { scrollHeight, scrollTop, clientHeight } = panels.tape;
        return scrollHeight - scrollTop - clientHeight < 2;
    };
    /** Meldet, warum es noch kein Ergebnis gibt; beim Tippen ist das normal und kein Fehler. */
    const renderPreview = (): CalculatorError | null => {
        const wasAtLatest = isAtLatest();
        const error = writePreview();
        markScrolling();
        // Die Vorschau nimmt dem Verlauf Platz; die letzte Zeile bleibt trotzdem zu sehen.
        if (wasAtLatest) showLatest();
        return error;
    };
    const writePreview = (): CalculatorError | null => {
        const input = display.value.trim();
        preview.replaceChildren();
        preview.hidden = true;
        if (isFresh || input === '') return null;
        try {
            const environment = environmentOf();
            const statement = readStatement(continueInput(input, environment), environment);
            preview.append(renderFormula(writeStatement(statement, environment)));
            preview.hidden = false;
            if (statement.type === 'equation') return null;
            const result = writeResult(createEntry(input, environment, entries));
            preview.append(renderFormula(result, 'formula std-preview-result'));
            return null;
        } catch (error) {
            if (error instanceof CalculatorError) return error;
            throw error;
        }
    };

    const renderStore = (): void => {
        const { ans, angleUnit } = environmentOf();
        const chip = (name: string, value: Value, inserted = name): HTMLElement =>
            button(
                writeStored(name, value),
                () => {
                    insert(inserted);
                },
                { title: `${name} einfügen`, 'data-std-value': name },
            );
        const answer = ans === null ? h('span', {}, 'ANS: –') : chip('ANS', ans, 'Ans');
        answer.dataset['stdAns'] = '';
        const hasVariables = [...variables.keys()].some((name) => name !== MEMORY);
        store.replaceChildren(
            h('span', { class: 'std-unit', 'data-std-unit': true }, angleUnit),
            answer,
            ...Array.from(variables, ([name, value]) => chip(nameOf(name), value)),
            ...(hasVariables ? [forgetKey] : []),
        );
        unitKey.textContent = angleUnit;
        unitKey.setAttribute('aria-label', `Winkelmaß umschalten: ${angleUnit}`);
    };

    /** Nach einem neuen Winkelmaß oder Speicherwert: Alles Sichtbare gehört zum neuen Stand. */
    const refresh = (): void => {
        const { angleUnit, ans } = environmentOf();
        const isCurrent =
            stated.angleUnit === angleUnit && stated.ans === ans && stated.variables === variables;
        renderStore();
        const error = renderPreview();
        if (message.element.hidden || isCurrent) return;
        showStatus(error === null ? '' : session.explain(error));
    };

    const setVariables = (next: ReadonlyMap<string, Value>): void => {
        variables = next;
        refresh();
    };
    const forgetKey = button(
        'Variablen löschen',
        () => {
            keepFocus(
                () => {
                    setVariables(new Map([...variables].filter(([name]) => name === MEMORY)));
                },
                () => store.querySelector('button') ?? tabs.tape,
            );
        },
        { title: 'Alle Variablen löschen; der Speicher M bleibt', 'data-std-forget': true },
    );

    // --- Rechnen ---

    const execute = (): void => {
        const input = display.value.trim();
        if (input === '' || isFresh) return;
        let entry: Entry;
        try {
            entry = createEntry(input, environmentOf(), entries);
        } catch (error) {
            // Die Eingabe bleibt stehen, damit sie korrigiert werden kann.
            showStatus(session.explain(error));
            return;
        }
        const { statement, value, answer, plain } = entry;
        recalled = null;
        session.ans = answer;
        shownResult = session.resultCount;
        if (statement.type === 'assignment' && value !== null) {
            variables = new Map(variables).set(statement.name, value);
        }
        append(entry);
        choose(entry);
        renderStore();
        announcement.textContent = toText(writeLine(entry, false));
        setText(display, plain);
        // Anders als `select()` gibt das dem Feld nicht den Fokus, der auf Telefonen stört.
        display.setSelectionRange(0, plain.length);
        isFresh = plain !== '';
        renderPreview();
    };

    /** M+ und M− verrechnen die aktuelle Eingabe oder, wenn sie leer ist, ANS. */
    const addToMemory = (key: keyof typeof MEMORY_KEYS): void => {
        try {
            const input = display.value.trim();
            const environment = environmentOf();
            const entry = input === '' || isFresh ? null : createEntry(input, environment, entries);
            const value = entry === null ? environment.ans : entry.value;
            if (value === null) {
                const code = entry === null ? 'ans-unavailable' : 'input';
                throw new CalculatorError(code, 'Noch kein Wert für den Speicher');
            }
            const stored = variables.get(MEMORY) ?? EMPTY_MEMORY;
            const operands = new Map([
                [MEMORY, stored],
                ['v', value],
            ]);
            const total = evaluateResult(MEMORY_KEYS[key], {
                ...environment,
                variables: operands,
            });
            showStatus('');
            setVariables(new Map(variables).set(MEMORY, total));
        } catch (error) {
            showStatus(session.explain(error));
        }
    };

    // --- Verlauf ---

    /**
     * Stellt eine Zeile zum Bearbeiten ein. Variablen behalten ihren heutigen Wert; die damaligen
     * stehen im Verlauf daneben.
     */
    const reopen = (entry: Entry): void => {
        const { angleUnit, resultCount } = session;
        // Neuer Text beendet erst, was zur vorigen Zeile gehörte.
        setText(display, entry.source);
        recalled = { ...entry, own: { angleUnit, resultCount } };
        refresh();
    };
    /** Was inzwischen umgestellt oder gerechnet wurde, gilt auch für eine wieder geöffnete Zeile. */
    const stillValid = (line: Recalled | null): Recalled | null =>
        line && {
            ...line,
            unit: line.own.angleUnit === session.angleUnit ? line.unit : null,
            usesAns: line.usesAns && line.own.resultCount === session.resultCount,
        };
    /** Die wieder geöffnete Zeile hat das Feld verlassen. */
    const release = (): void => {
        if (recalled === null) return;
        recalled = null;
        renderStore();
    };

    /** Zeile, bei der das Blättern gerade steht */
    let browsing: number | null = null;
    /** Angefangene Eingabe, zu der ↓ hinter der letzten Zeile zurückführt */
    let draft: { readonly text: string; readonly recalled: Recalled | null } | null = null;
    const browse = (step: -1 | 1): void => {
        if (browsing === null) draft = { text: isFresh ? '' : display.value, recalled };
        const index = Math.max(0, (browsing ?? entries.length) + step);
        const entry = entries[index];
        if (entry !== undefined) {
            reopen(entry);
            browsing = index;
            return;
        }
        browsing = null;
        setText(display, draft?.text ?? '');
        recalled = stillValid(draft?.recalled ?? null);
        refresh();
    };
    /** Ob der Pfeil im Feld noch eine Textzeile weiterführt. Der Rand ist schmaler als eine Zeile. */
    const hasTextLine = (isUp: boolean): boolean => {
        const { top, height } = measureSelection(display);
        return isUp ? top > height : top + 2 * height < display.scrollHeight;
    };

    const renderEntry = (entry: Entry): HTMLElement => {
        const { formula, approximation, insertion } = entry;
        const notes = writeNotes(entry);
        const expression = createFormulaButton(
            `${toText(writeInput(entry))}, erneut bearbeiten`,
            [formula, notes],
            () => {
                reopen(entry);
                choose(entry);
            },
            { class: 'std-expression', title: 'Rechnung erneut bearbeiten' },
        );
        const rounded = approximation === null ? null : markRounded(approximation);
        const written = [writeResult(entry), ...(rounded === null ? [] : [rounded])]
            .map(toText)
            .join(' ');
        const result = createFormulaButton(
            insertion === '' ? written : `${written}, einsetzen`,
            [writeResult(entry), rounded],
            () => {
                const isReplacing = isFresh || display.value.trim() === '';
                const isSimple = /^[\d.E+]*$/.test(insertion);
                if (isReplacing) setText(display, insertion);
                else insert(isSimple ? insertion : `(${insertion})`);
                choose(entry);
            },
            { class: 'std-result', title: 'Ergebnis einsetzen', disabled: insertion === '' },
        );
        return h('div', { class: 'std-entry' }, expression, result);
    };

    const append = (entry: Entry): void => {
        entries = [...entries, entry];
        tape.append(renderEntry(entry));
        if (entries.length > MAX_ENTRIES) {
            entries = entries.slice(1);
            tape.firstElementChild?.remove();
        }
        showTape();
        showLatest();
    };
    /** Beispiele stehen nur da, solange es keine Zeilen gibt. */
    const showTape = (): void => {
        examples.hidden = entries.length > 0;
        clearKey.hidden = entries.length === 0;
    };
    /** Löscht nur die Zeilen; Eingabe, ANS und Variablen gehören nicht dazu. */
    const clearTape = (): void => {
        entries = [];
        browsing = null;
        tape.replaceChildren();
        choose(null);
        showTape();
    };

    /** Rechnung, die Details und Rechenweg zeigen */
    let chosen: Entry | null = null;
    const choose = (next: Entry | null): void => {
        chosen = next;
        entries.forEach((entry, index) => {
            tape.children[index]?.classList.toggle('is-selected', entry === chosen);
        });
        panels.details.replaceChildren(
            ...(chosen === null ? [renderEmpty('Noch kein Ergebnis.')] : renderDetails(chosen)),
        );
        panels.steps.replaceChildren();
        if (selected() === 'steps') renderPath();
    };

    const renderDetails = (entry: Entry): HTMLElement[] => {
        const line = writeLine(entry);
        return [
            h('div', { class: 'std-summary' }, renderFormula(line, 'formula is-result')),
            renderFacts(
                describeEntry(entry).map(({ label, content }) => [label, renderFormula(content)]),
            ),
            renderExport(line),
        ];
    };

    /** Der Rechenweg entsteht erst im offenen Reiter; ein langer bremste sonst jede Rechnung. */
    const renderPath = (): void => {
        if (panels.steps.childElementCount > 0) return;
        panels.steps.replaceChildren(
            ...(chosen === null ? [renderEmpty('Noch kein Rechenweg.')] : describePath(chosen)),
        );
    };
    const describePath = (entry: Entry): HTMLElement[] => {
        const { statement, environment } = entry;
        if (statement.type === 'equation') {
            const hint = 'Gleichungen werden als Ganzes gelöst und durch Einsetzen geprüft.';
            return [renderEmpty(hint)];
        }
        const steps = explain(statement.expression, environment);
        if (steps.length === 0) return [renderEmpty('Noch kein Rechenweg.')];
        return [
            h('div', { class: 'std-summary' }, renderFormula(writeInput(entry))),
            renderSteps(
                steps.map(({ rule, formula }) => [rule, renderFormula(chain(row(), formula))]),
            ),
        ];
    };

    // --- Eingaben ---

    const isWholeSelected = (): boolean =>
        display.selectionStart === 0 && display.selectionEnd === display.value.length;
    /** Nach „=“ knüpft ein Rechenzeichen an ANS an, auch das Minus. */
    const continues = (key: string): boolean =>
        isFresh && isWholeSelected() && CONTINUING_KEYS.has(key);

    /** Ein Rechenzeichen von einer Tottaste oder Eingabehilfe ersetzt gerade das Ergebnis. */
    let isComposingOperator = false;
    display.addEventListener('beforeinput', (event) => {
        if (!isActive()) return;
        // Wer die ganze Zeile überschreibt, beginnt eine neue Rechnung.
        if (isWholeSelected()) release();
        if (event.data === null || !continues(event.data)) return;
        // Eine laufende Eingabehilfe lässt sich nicht aufhalten; „Ans“ kommt danach dazu.
        isComposingOperator = !event.cancelable;
        if (isComposingOperator) return;
        event.preventDefault();
        insertText(display, `Ans${event.data}`);
    });
    display.addEventListener('compositionend', () => {
        const { value } = display;
        if (isComposingOperator && CONTINUING_KEYS.has(value.charAt(0))) {
            setText(display, `Ans${value}`);
        }
        isComposingOperator = false;
    });
    display.addEventListener('input', () => {
        // In BIN hat die Zeile einen eigenen Text; Meldung und Ergebnis von hier gelten weiter.
        if (!isActive()) return;
        browsing = null;
        isFresh = false;
        if (display.value.trim() === '') release();
        showStatus('');
        renderPreview();
    });
    display.addEventListener('keydown', (event) => {
        // Eine Eingabehilfe wählt mit den Pfeilen Vorschläge aus.
        if (!isActive() || event.isComposing || event.shiftKey || isBrowserShortcut(event)) return;
        const isBack = event.key === 'ArrowUp';
        if (!isBack && (event.key !== 'ArrowDown' || browsing === null)) return;
        if (entries.length === 0) return;
        // Hinter einer gerade geholten Zeile geht das Blättern weiter, auch wenn sie umbricht.
        const isUntouched = browsing !== null && display.selectionStart === display.value.length;
        if (!isUntouched && !isWholeSelected() && hasTextLine(isBack)) return;
        event.preventDefault();
        browse(isBack ? -1 : 1);
    });

    /** Fügt wie die Tastatur ein: Wer die ganze Zeile überschreibt, beginnt eine neue Rechnung. */
    const insert = (value: string): void => {
        if (isWholeSelected()) release();
        insertText(display, value);
    };
    const memoryKey = (label: string, title: string, onClick: () => void): HTMLElement =>
        button(
            label,
            () => {
                onClick();
                showLayer(0);
            },
            { title, 'aria-label': `${title}: ${label}`, 'data-std-memory': label },
        );
    const unitKey = button(
        'DEG',
        () => {
            const next = ANGLE_UNITS.indexOf(environmentOf().angleUnit) + 1;
            session.angleUnit = ANGLE_UNITS[next % ANGLE_UNITS.length] ?? 'DEG';
            // Ausdrücklich gewählt gilt es auch für eine wieder geöffnete Zeile.
            if (recalled !== null) recalled = { ...recalled, unit: null };
            refresh();
        },
        { title: 'Zwischen Grad, Bogenmaß und Gon umschalten', 'data-std-angle': true },
    );
    const shiftKey = button(
        '2nd',
        () => {
            showLayer(layer === 0 ? 1 : 0);
        },
        {
            title: 'Zweite Belegung für die nächste Taste',
            'aria-label': 'Zweite Belegung: 2nd',
            'data-std-shift': true,
        },
    );
    const memoryKeys = [
        [
            memoryKey('M+', 'Zum Speicher addieren', () => {
                addToMemory('M+');
            }),
            memoryKey('MR', 'Speicher einfügen', () => {
                insert('M');
            }),
        ],
        [
            memoryKey('M−', 'Vom Speicher abziehen', () => {
                addToMemory('M−');
            }),
            memoryKey('MC', 'Speicher löschen', () => {
                setVariables(new Map([...variables].filter(([name]) => name !== MEMORY)));
            }),
        ],
    ] as const;
    const layerKeys = LAYERS.map((insertions) =>
        createInsertKeys('std', insertions, (value) => {
            insert(continues(value) ? `Ans${value}` : value);
            showLayer(0);
        }),
    );
    const controls = h(
        'div',
        { class: 'submenu-keys' },
        h('div', { role: 'group', 'aria-label': 'Funktionen' }),
        h('div', { role: 'group', 'aria-label': 'Winkelmaß, Speicher und Zeichen' }),
    );
    let layer: 0 | 1 = 0;
    const showLayer = (next: 0 | 1): void => {
        layer = next;
        const keys = layerKeys[next] ?? [];
        const [first, second] = controls.children;
        // Die gedrückte Taste kann beim Umschalten verschwinden, der Fokus soll es nicht.
        keepFocus(
            () => {
                first?.replaceChildren(shiftKey, ...keys.slice(0, 5));
                second?.replaceChildren(unitKey, ...memoryKeys[next], ...keys.slice(5));
            },
            () => shiftKey,
        );
        setFlag(shiftKey, 'aria-pressed', next === 1);
    };

    /** AC: Gespeicherte Werte und Verlauf bleiben, sie gehören nicht zur laufenden Rechnung. */
    const clear = (): void => {
        browsing = null;
        recalled = null;
        isFresh = false;
        showStatus('');
        // Unsichtbar bliebe das gelöschte Ergebnis sonst für den Lesecursor stehen.
        announcement.textContent = '';
        choose(null);
        renderStore();
        renderPreview();
        select('tape');
    };
    const reset = (): void => {
        clearTape();
        variables = new Map();
        showLayer(0);
        clear();
    };
    reset();

    return {
        field: () => display,
        // Nur die echte Tastatur meldet vorher, dass sie die ganze Zeile überschreibt.
        handleKey: () => {
            if (isWholeSelected()) release();
            return false;
        },
        translateKey: (value) => (continues(value) ? `Ans${value}` : value),
        activate: () => {
            submenu.replaceChildren(controls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            // Nach einem Ausflug knüpfen Rechenzeichen weiter an, solange ANS noch von hier stammt.
            isFresh &&= shownResult === session.resultCount;
            if (isFresh) display.setSelectionRange(0, display.value.length);
            recalled = stillValid(recalled);
            refresh();
        },
        execute,
        clear,
        reset,
    };
}
