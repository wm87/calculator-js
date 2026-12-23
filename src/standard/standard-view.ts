import {
    operator,
    row,
    subscript,
    symbol,
    text,
    toLatex,
    toText,
    type Notation,
} from '../core/calculus/notation.ts';
import { negate, number, sum } from '../core/calculus/term.ts';
import type { Value } from '../core/calculus/value.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import { fromDecimal, rational } from '../core/exact/rational.ts';
import { continueFromAns, describeWithAns } from '../core/expression/ans.ts';
import { ANGLE_UNITS } from '../core/expression/evaluator.ts';
import { evaluateExactly, type Environment } from '../core/standard/exact.ts';
import { chain, describe, present, type Presentation } from '../core/standard/result.ts';
import { parseStatement, solve, type Statement } from '../core/standard/solve.ts';
import { explain } from '../core/standard/steps.ts';
import { writeExpression } from '../core/standard/write.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, h } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { enableTabKeys, markSelectedTab } from '../ui/tabs.ts';
import { insertText, setText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';

type TabName = 'details' | 'steps' | 'tape';

interface Entry {
    readonly source: string;
    readonly statement: Statement;
    /** Werte von ANS und Variablen zum Zeitpunkt der Rechnung, für den Rechenweg */
    readonly environment: Environment;
    readonly formula: Notation;
    readonly result: Notation;
    readonly approximation: Notation | null;
    /** Einzelner Zahlenwert; fehlt bei Gleichungen mit mehreren Lösungen */
    readonly value: Value | null;
    /** Schreibweise zum Einsetzen in eine neue Rechnung, wenn möglich exakt */
    readonly insertion: string;
    readonly plain: string;
}

const MAX_ENTRIES = 50;
const MEMORY = 'm';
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
/** So kurze Dezimalzahlen aus anderen Modi gelten als exakt gemeint. */
const MAX_DECIMAL_LENGTH = 12;

const TABS: readonly (readonly [name: TabName, label: string])[] = [
    ['tape', 'Verlauf'],
    ['details', 'Details'],
    ['steps', 'Rechenweg'],
];

type Insertion = readonly [label: string, value: string, title: string];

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

const labelOf = (name: string): string => (name === MEMORY ? 'M' : name);

function writeStatement(statement: Statement): Notation {
    switch (statement.type) {
        case 'calculation':
            return writeExpression(statement.expression);
        case 'assignment':
            return row(
                symbol(labelOf(statement.name)),
                operator(' = '),
                writeExpression(statement.expression),
            );
        case 'equation':
            return row(
                writeExpression(statement.left),
                operator(' = '),
                writeExpression(statement.right),
            );
    }
}

/** Zum Einsetzen: `1/3` oder `3·√(2)` statt einer gerundeten Dezimalzahl */
function insertionOf({ main, approximation, plain }: Presentation): string {
    if (approximation === null) return plain;
    return toText(main).replaceAll('−', '-');
}

export function createStandardView({ display, submenu, session }: ViewContext): View {
    const clipboard = createClipboard();
    let entries: readonly Entry[] = [];
    let selected: Entry | null = null;
    let cursor: number | null = null;
    let variables: ReadonlyMap<string, Value> = new Map();
    /** ANS mit exaktem Wert; gilt, solange die Sitzung noch den Wert von damals führt. */
    let exactAns: { readonly value: Value; readonly shared: number | null } | null = null;
    /** Das Eingabefeld zeigt das letzte Ergebnis; die nächste Eingabe ersetzt es. */
    let isFresh = false;

    // --- Aufbau ---

    const store = h('div', {
        class: 'std-store',
        role: 'group',
        'aria-label': 'Gespeicherte Werte',
    });
    const createPanel = (name: TabName): HTMLElement =>
        h('div', {
            id: `std-panel-${name}`,
            class: 'report-panel report-result',
            role: 'tabpanel',
            'aria-labelledby': `std-tab-${name}`,
            tabindex: 0,
        });
    const panels: Readonly<Record<TabName, HTMLElement>> = {
        tape: createPanel('tape'),
        details: createPanel('details'),
        steps: createPanel('steps'),
    };
    const tape = h('div', { class: 'std-tape', role: 'log', 'aria-label': 'Rechenverlauf' });
    const examples = h(
        'div',
        { class: 'report-examples' },
        h('p', { class: 'report-empty' }, 'Rechne los oder starte mit einem Beispiel:'),
        ...EXAMPLES.map(([source, note]) => {
            const item = button('', () => {
                setText(display, source);
                execute();
            });
            item.append(h('span', {}, source), h('small', {}, note));
            return item;
        }),
    );
    panels.tape.append(examples, tape);
    const status = h('p', { class: 'report-message', role: 'alert', hidden: true });
    const preview = h('div', { class: 'std-preview', 'data-std-preview': true });

    const tabs = TABS.map(([name, label]) =>
        button(
            label,
            () => {
                select(name);
            },
            { id: `std-tab-${name}`, role: 'tab', 'aria-controls': `std-panel-${name}` },
        ),
    );
    enableTabKeys(tabs);
    const select = (name: TabName): void => {
        const tab = tabs[TABS.findIndex(([candidate]) => candidate === name)];
        if (tab !== undefined) markSelectedTab(tabs, tab);
        for (const [candidate] of TABS) panels[candidate].hidden = candidate !== name;
        if (name === 'tape') panels.tape.scrollTop = panels.tape.scrollHeight;
    };

    display.before(
        h(
            'div',
            { class: 'std-shell' },
            h(
                'div',
                {
                    class: 'report-tabs',
                    role: 'tablist',
                    'aria-label': 'Verlauf, Details und Rechenweg',
                },
                ...tabs,
            ),
            store,
            ...Object.values(panels),
            status,
            preview,
        ),
    );

    const isActive = (): boolean => display.closest('[data-layout="tape"]') !== null;
    const showStatus = (message: string): void => {
        status.textContent = message;
        status.hidden = message === '';
    };

    // --- Werte ---

    const readAns = (): Value | null => {
        if (exactAns?.shared === session.ans) return exactAns.value;
        if (session.ans === null) return null;
        const isShort = String(session.ans).length <= MAX_DECIMAL_LENGTH;
        return {
            value: session.ans,
            exact: isShort ? number(fromDecimal(session.ans)) : null,
        };
    };
    const saveAns = (value: Value): void => {
        // 200! ist hier exakt bekannt, für die anderen Modi aber zu groß.
        session.ans = Number.isFinite(value.value) ? value.value : null;
        exactAns = { value, shared: session.ans };
    };
    const environmentOf = (): Environment => ({
        angleUnit: session.angleUnit,
        ans: readAns(),
        variables,
    });
    const setVariable = (name: string, value: Value | null): void => {
        const next = new Map(variables);
        if (value === null) next.delete(name);
        else next.set(name, value);
        variables = next;
        renderStore();
    };

    const renderStore = (): void => {
        const ans = readAns();
        const chip = (name: string, value: Value): HTMLElement =>
            button(
                `${name} = ${present(value).plain}`,
                () => {
                    insertText(display, name === 'ANS' ? 'Ans' : name);
                },
                { title: `${name} einfügen`, 'data-std-value': name },
            );
        store.replaceChildren(
            h('span', { class: 'std-unit', 'data-std-unit': true }, session.angleUnit),
            ...(ans === null ? [h('span', {}, 'ANS: –')] : [chip('ANS', ans)]),
            ...Array.from(variables, ([name, value]) => chip(labelOf(name), value)),
        );
        const badge = store.children[1];
        badge?.setAttribute('data-std-ans', '');
        unitKey.textContent = session.angleUnit;
        unitKey.setAttribute('aria-label', `Winkelmaß umschalten: ${session.angleUnit}`);
    };

    // --- Rechnen ---

    const readStatement = (source: string): Statement =>
        parseStatement(source, new Set(variables.keys()));

    const compute = (source: string): Entry => {
        const statement = readStatement(source);
        const environment = environmentOf();
        const ans = readAns();
        // Im Verlauf steht der Wert von damals; „Ans“ hieße später etwas anderes.
        const described = describeWithAns(source, ans === null ? null : insertionOf(present(ans)));
        const formula = writeStatement(readStatement(described));
        const base = { source: described, statement, environment, formula };
        if (statement.type === 'equation') {
            const { values, unknown, period, isIdentity } = solve(statement, environment);
            const solutions = values.map((value) => present(value));
            const parts = solutions.flatMap(({ main, approximation }, index): Notation[] => {
                const name =
                    values.length === 1
                        ? symbol(unknown)
                        : subscript(symbol(unknown), { type: 'number', text: String(index + 1) });
                return [
                    ...(index === 0 ? [] : [operator(', ')]),
                    name,
                    ...(toText(main).startsWith('≈') ? [text(' ')] : [operator(' = ')]),
                    main,
                    ...(approximation === null ? [] : [operator(' ≈ '), approximation]),
                ];
            });
            if (period !== null && values.length > 0) {
                const multiple = row(symbol('k'), operator('·'), present(period).main);
                parts.push(text(', jeweils '), operator('+ '), multiple);
            }
            const none = isIdentity ? 'gilt für jede Zahl' : 'keine reelle Lösung';
            const [only] = values.length === 1 ? values : [];
            return {
                ...base,
                result: parts.length === 0 ? text(none) : row(...parts),
                approximation: null,
                value: only ?? null,
                insertion: solutions[0] === undefined ? '' : insertionOf(solutions[0]),
                plain: solutions[0]?.plain ?? '',
            };
        }
        const value = evaluateExactly(statement.expression, environment);
        const presentation = present(value);
        const { main, approximation, plain } = presentation;
        // √2 = √2 sagt nichts; dann zählt nur der Dezimalwert.
        const isEcho =
            approximation !== null &&
            toText(main) === toText(writeExpression(statement.expression));
        return {
            ...base,
            result: isEcho ? row(operator('≈ '), approximation) : main,
            approximation: isEcho ? null : approximation,
            value,
            insertion: insertionOf(presentation),
            plain,
        };
    };

    const writeResult = ({ result }: Entry): Notation => {
        const written = toText(result);
        // „≈“ und Lösungen von Gleichungen bringen ihr Zeichen schon mit.
        const isPlain = !written.startsWith('≈') && !/^(?:gilt|keine|\S+ [=≈])/.test(written);
        return isPlain ? row(operator('= '), result) : result;
    };

    const renderPreview = (): void => {
        const source = display.value.trim();
        preview.replaceChildren();
        preview.hidden = true;
        if (isFresh || source === '') return;
        try {
            const statement = readStatement(continueFromAns(source, session.ans));
            preview.append(renderFormula(writeStatement(statement)));
            preview.hidden = false;
            if (statement.type === 'equation') return;
            const entry = compute(continueFromAns(source, session.ans));
            preview.append(renderFormula(writeResult(entry), 'formula std-preview-result'));
        } catch (error) {
            if (!(error instanceof CalculatorError)) throw error;
            // Während des Tippens ist ein unfertiger Ausdruck normal und kein Fehler.
        }
    };

    const execute = (): void => {
        const input = display.value.trim();
        if (input === '' || isFresh) return;
        try {
            const source = continueFromAns(input, session.ans);
            const entry = compute(source);
            entries = [...entries, entry].slice(-MAX_ENTRIES);
            if (entry.value !== null) saveAns(entry.value);
            if (entry.statement.type === 'assignment' && entry.value !== null) {
                setVariable(entry.statement.name, entry.value);
            }
            showStatus('');
            choose(entry);
            renderTape();
            setText(display, entry.plain);
            display.select();
            isFresh = entry.plain !== '';
            renderPreview();
        } catch (error) {
            // Die Eingabe bleibt stehen, damit sie korrigiert werden kann.
            showStatus(toUserMessage(error));
        }
    };

    // --- Ausgabe ---

    const renderEntry = (entry: Entry): HTMLElement => {
        const expression = button(
            '',
            () => {
                setText(display, entry.source);
                choose(entry);
            },
            { class: 'std-expression', title: 'Rechnung erneut bearbeiten' },
        );
        expression.append(renderFormula(entry.formula));
        const result = button(
            '',
            () => {
                const isReplacing = isFresh || display.value.trim() === '';
                const isSimple = /^[\d.E+]*$/.test(entry.insertion);
                if (isReplacing) setText(display, entry.insertion);
                else insertText(display, isSimple ? entry.insertion : `(${entry.insertion})`);
                choose(entry);
            },
            { class: 'std-result', title: 'Ergebnis einsetzen' },
        );
        result.append(renderFormula(writeResult(entry)));
        if (entry.approximation !== null) {
            result.append(h('small', {}, renderFormula(row(operator('≈ '), entry.approximation))));
        }
        result.disabled = entry.insertion === '';
        return h(
            'div',
            { class: `std-entry${entry === selected ? ' is-selected' : ''}` },
            expression,
            result,
        );
    };

    const renderTape = (): void => {
        examples.hidden = entries.length > 0;
        tape.replaceChildren(...entries.map(renderEntry));
        panels.tape.scrollTop = panels.tape.scrollHeight;
        renderStore();
    };

    /** Wählt die Rechnung, die Details und Rechenweg zeigen. */
    const choose = (entry: Entry | null): void => {
        selected = entry;
        entries.forEach((candidate, index) => {
            tape.children[index]?.classList.toggle('is-selected', candidate === entry);
        });
        renderDetails();
        renderSteps();
    };

    const renderEmpty = (content: string): HTMLElement =>
        h('p', { class: 'report-empty' }, content);

    const renderDetails = (): void => {
        const { details: panel } = panels;
        if (selected === null) {
            panel.replaceChildren(renderEmpty('Noch kein Ergebnis.'));
            return;
        }
        const { formula, value, approximation } = selected;
        const equation =
            selected.statement.type === 'equation'
                ? selected.result
                : row(formula, operator(' '), writeResult(selected));
        const full =
            approximation === null ? equation : row(equation, operator(' ≈ '), approximation);
        const facts = value === null ? [] : describe(value);
        panel.replaceChildren(
            h('div', { class: 'std-summary' }, renderFormula(full, 'formula is-result')),
            h(
                'dl',
                { class: 'report-facts' },
                ...facts.flatMap(({ label, content }) => [
                    h('dt', {}, label),
                    h('dd', {}, renderFormula(content)),
                ]),
            ),
            h(
                'div',
                { class: 'report-export', role: 'group', 'aria-label': 'Ergebnis weitergeben' },
                button('Text', () => void clipboard.copy(toText(full)), {
                    title: 'Als Text kopieren',
                }),
                button('LaTeX', () => void clipboard.copy(toLatex(full)), {
                    title: 'Als LaTeX kopieren',
                }),
                clipboard.feedback,
            ),
        );
    };

    const renderSteps = (): void => {
        const { steps: panel } = panels;
        const statement = selected?.statement;
        const steps =
            selected === null || statement === undefined || statement.type === 'equation'
                ? []
                : explain(statement.expression, selected.environment);
        if (selected === null || steps.length === 0) {
            const isEquation = statement?.type === 'equation';
            panel.replaceChildren(
                renderEmpty(
                    isEquation
                        ? 'Gleichungen werden als Ganzes gelöst und durch Einsetzen geprüft.'
                        : 'Noch kein Rechenweg.',
                ),
            );
            return;
        }
        panel.replaceChildren(
            h('div', { class: 'std-summary' }, renderFormula(selected.formula)),
            h(
                'ol',
                { class: 'report-steps' },
                ...steps.map(({ rule, formula }) =>
                    h('li', {}, h('p', {}, rule), renderFormula(chain(row(), formula))),
                ),
            ),
        );
    };

    // --- Eingaben ---

    const isWholeSelected = (): boolean =>
        display.selectionStart === 0 && display.selectionEnd === display.value.length;
    /** Nach „=“ knüpft ein Rechenzeichen an ANS an, auch das Minus. */
    const continues = (key: string): boolean =>
        isFresh && isWholeSelected() && CONTINUING_KEYS.has(key);

    const recall = (next: number | null): void => {
        const entry = next === null ? undefined : entries[next];
        setText(display, entry?.source ?? '');
        cursor = next;
    };

    display.addEventListener('beforeinput', (event) => {
        if (!isActive() || event.data === null || !continues(event.data)) return;
        event.preventDefault();
        insertText(display, `Ans${event.data}`);
    });
    display.addEventListener('input', () => {
        cursor = null;
        isFresh = false;
        if (!isActive()) return;
        showStatus('');
        renderPreview();
    });
    display.addEventListener('keydown', (event) => {
        if (!isActive() || entries.length === 0) return;
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            recall(cursor === null ? entries.length - 1 : Math.max(0, cursor - 1));
        } else if (event.key === 'ArrowDown' && cursor !== null) {
            event.preventDefault();
            recall(cursor + 1 < entries.length ? cursor + 1 : null);
        }
    });

    /** M+ und M− verrechnen die aktuelle Eingabe oder, wenn sie leer ist, ANS. */
    const addToMemory = (sign: -1 | 1): void => {
        try {
            const input = display.value.trim();
            const entry = input === '' || isFresh ? null : compute(input);
            const value = entry === null ? readAns() : entry.value;
            if (value === null) {
                throw new CalculatorError('ans-unavailable', 'Noch kein Wert für den Speicher');
            }
            const stored = variables.get(MEMORY) ?? { value: 0, exact: number(rational(0n)) };
            const signed = value.exact === null || sign > 0 ? value.exact : negate(value.exact);
            setVariable(MEMORY, {
                value: stored.value + sign * value.value,
                exact: stored.exact === null || signed === null ? null : sum(stored.exact, signed),
            });
            showStatus('');
        } catch (error) {
            showStatus(toUserMessage(error));
        }
    };

    const insertKey = ([label, value, title]: Insertion): HTMLElement =>
        button(
            label,
            () => {
                insertText(display, continues(value) ? `Ans${value}` : value);
                showLayer(0);
            },
            { title, 'aria-label': `${title}: ${label}`, 'data-std-insert': value.trim() },
        );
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
            const next = ANGLE_UNITS.indexOf(session.angleUnit) + 1;
            session.angleUnit = ANGLE_UNITS[next % ANGLE_UNITS.length] ?? 'DEG';
            renderStore();
            renderPreview();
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
                addToMemory(1);
            }),
            memoryKey('MR', 'Speicher einfügen', () => {
                insertText(display, 'M');
            }),
        ],
        [
            memoryKey('M−', 'Vom Speicher abziehen', () => {
                addToMemory(-1);
            }),
            memoryKey('MC', 'Speicher löschen', () => {
                setVariable(MEMORY, null);
            }),
        ],
    ] as const;
    const layerKeys = LAYERS.map((insertions) => insertions.map(insertKey));
    const controls = h(
        'div',
        { class: 'submenu-keys' },
        h('div', { role: 'group', 'aria-label': 'Funktionen' }),
        h('div', { role: 'group', 'aria-label': 'Winkelmaß, Speicher und Zeichen' }),
    );
    let layer: 0 | 1 = 0;
    const showLayer = (next: 0 | 1): void => {
        const hadFocus = controls.contains(document.activeElement);
        layer = next;
        const keys = layerKeys[next] ?? [];
        const [first, second] = controls.children;
        first?.replaceChildren(shiftKey, ...keys.slice(0, 5));
        second?.replaceChildren(unitKey, ...memoryKeys[next], ...keys.slice(5));
        shiftKey.setAttribute('aria-pressed', String(next === 1));
        // Die gedrückte Taste kann beim Umschalten verschwinden, der Fokus soll es nicht.
        if (hadFocus && !controls.contains(document.activeElement)) shiftKey.focus();
    };
    showLayer(0);

    const clear = (): void => {
        entries = [];
        cursor = null;
        isFresh = false;
        exactAns = null;
        session.ans = null;
        const memory = variables.get(MEMORY);
        variables = memory === undefined ? new Map() : new Map([[MEMORY, memory]]);
        showStatus('');
        choose(null);
        renderTape();
        renderPreview();
        select('tape');
    };
    clear();

    return {
        field: () => display,
        translateKey: (value) => (continues(value) ? `Ans${value}` : value),
        activate: () => {
            submenu.replaceChildren(controls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            isFresh = false;
            renderStore();
            renderPreview();
        },
        execute,
        clear,
        reset: () => {
            variables = new Map();
            clear();
        },
    };
}
