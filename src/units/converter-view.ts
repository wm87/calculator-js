import type { Value } from '../core/calculus/value.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import {
    DEFAULT_DIGITS,
    toValue,
    writeForField,
    writePlain,
    type Answer,
    type Precision,
} from '../core/units/answer.ts';
import { findCategory, UNIT_CATEGORIES } from '../core/units/categories.ts';
import { parseRequest } from '../core/units/parse.ts';
import { button, h, requireElement, setFlag } from '../ui/dom.ts';
import { createInsertKeys, type Insertion } from '../ui/insert-keys.ts';
import {
    createExpressionField,
    createReportMessage,
    createTabbedReport,
    remember,
    renderEmpty,
    renderExamples,
    renderHistory,
    toneOf,
} from '../ui/report.ts';
import { focusField, insertText, replaceText, setText, setTexts } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import { createAnswerPanel, renderConversionSteps } from './answer-panel.ts';
import { calculate, NOTHING } from './calculation.ts';
import { createComparisonTable } from './comparison-table.ts';
import {
    createUnitChoice,
    CUSTOM,
    tryOrNull,
    type SavedChoice,
    type Side,
    type UnitChoice,
} from './unit-choice.ts';

type TabName = 'result' | 'steps' | 'table';

interface HistoryEntry {
    readonly source: string;
    readonly choice: SavedChoice;
    readonly precision: string;
    readonly label: string;
    readonly result: string;
}

const INITIAL_VALUE = '1';

const PRECISIONS: readonly (readonly [value: string, label: string])[] = [
    ['input', 'Ziffern wie Eingabe'],
    ['3', '3 Ziffern'],
    ['6', '6 Ziffern'],
    [String(DEFAULT_DIGITS), '12 Ziffern'],
    ['20', '20 Ziffern'],
    ['40', '40 Ziffern'],
];

/** Einstieg für das leere Feld: je ein typischer Fall */
const EXAMPLES: readonly (readonly [source: string, note: string])[] = [
    ['5 ft 11 in → cm', 'gemischte Angabe'],
    ['100 km/h in mph', 'in Worten'],
    ['7 l/100 km → mi/gal', 'Kehrwert'],
    ['1 J/(kg·K) → cal/(g·K)', 'zusammengesetzt'],
];

const INSERTIONS: readonly Insertion[] = [
    ['→', ' → ', 'Umrechnen nach'],
    ['·', '·', 'Mal zwischen Einheiten'],
    ['/', '/', 'Geteilt durch'],
    ['x²', '²', 'Hoch zwei'],
    ['x³', '³', 'Hoch drei'],
    ['°', '°', 'Grad'],
];

/** Tasten, die zwischen Einheiten anders heißen */
const KEYS: Readonly<Record<string, string>> = { '÷': '/', '×': '·' };

/** Zeichen des Tastenfelds, die weder in Zahlen noch in Einheiten vorkommen */
const UNREADABLE_KEYS: ReadonlySet<string> = new Set(['√(', 'log(', 'ln(', 'x']);

interface Fields {
    readonly units: UnitChoice;
    readonly precision: HTMLSelectElement;
    readonly input: HTMLInputElement;
}

/** Untermenü: Größe und Genauigkeit, Wert, Einheiten und Tasten für fehlende Zeichen */
const renderControls = (
    { units: { category, from, to }, precision, input }: Fields,
    onAns: () => void,
    onSwap: () => void,
    onInsert: (value: string) => void,
): readonly HTMLElement[] => [
    h('div', { class: 'conv-options' }, category, precision),
    h(
        'div',
        { class: 'conv-value' },
        input,
        button('ANS', onAns, { 'data-conv-ans': true, title: 'Letztes Ergebnis übernehmen' }),
    ),
    h(
        'div',
        { class: 'conv-units' },
        from.select,
        from.custom,
        button('⇄', onSwap, {
            'data-conv-swap': true,
            title: 'Einheiten tauschen',
            'aria-label': 'Einheiten tauschen',
        }),
        to.select,
        to.custom,
    ),
    h(
        'div',
        { class: 'conv-keys', role: 'group', 'aria-label': 'Einfügen' },
        ...createInsertKeys('conv', INSERTIONS, onInsert),
    ),
];

export function createConverterView({ submenu, session }: ViewContext): View {
    const root = requireElement('#view5', HTMLElement);
    let history: readonly HistoryEntry[] = [];
    let current: Answer | null = null;

    // --- Eingaben ---

    const precision = h(
        'select',
        { 'data-conv-digits': true, 'aria-label': 'Genauigkeit', title: 'Genauigkeit' },
        ...PRECISIONS.map(([value, label]) => h('option', { value }, label)),
    );
    const input = createExpressionField('Wert, auch mit Einheit', {
        placeholder: 'z. B. 5 ft 11 in → cm',
        'data-conv-input': true,
    });
    const units = createUnitChoice();
    const { from, to } = units;
    const fields = [input, from.custom, to.custom];
    let active = input;

    const readPrecision = (): Precision =>
        precision.value === 'input' ? 'input' : Number(precision.value);

    const choose = (category: string, source: string, target: string): void => {
        units.choose(category, source, target, input.value);
    };

    /**
     * Ersetzt eine Angabe mit Einheiten durch die bloße Zahl in der Einheit „Von“, denn Einheiten im
     * Eingabefeld hätten Vorrang vor einer neuen Wahl. Das gilt auch nach einer Fehlermeldung,
     * gerade dann wählt man andere Einheiten.
     */
    const setPlainValue = (): void => {
        const request = tryOrNull(() => parseRequest(input.value));
        if (request === null) return;
        const { quantity, target } = request;
        if (quantity.unit === null && target === null) return;
        // Die Schreibweise bleibt, sonst verlöre 5.00 seine geltenden Ziffern.
        const plain = `${quantity.isRounded ? '≈' : ''}${writePlain(quantity.value)}`;
        replaceText(input, quantity.numberText ?? plain);
    };

    // --- Ausgabe ---

    const message = createReportMessage('status', { 'data-conv-status': true });
    const answerPanel = createAnswerPanel();
    const examples = renderExamples(
        'Gib einen Wert ein, gern auch mit Einheiten:',
        EXAMPLES.map(([source, note]) => ({
            source,
            note,
            onChoose: () => {
                replaceText(input, source);
                update();
                // Das Beispiel verschwindet mit dem Klick, der Fokus soll es nicht.
                focusField(input);
            },
        })),
    );
    const historyPanel = h('div', {});

    const report = createTabbedReport<TabName>('conv', 'Ergebnis, Tabelle und Rechenweg', [
        { name: 'result', label: 'Ergebnis' },
        { name: 'table', label: 'Tabelle' },
        { name: 'steps', label: 'Rechenweg' },
    ]);
    const { panels } = report;
    panels.result.append(examples, answerPanel.element, historyPanel);

    const table = createComparisonTable(panels.table, (unit, category, isListed) => {
        if (current === null) return;
        const source = current.conversion.from.text;
        setPlainValue();
        // „Von“ kann eine freie Einheit sein, die es in dieser Größe nicht gibt.
        choose(isListed ? category.id : CUSTOM, source, unit);
        update();
    });

    const showHistory = (): void => {
        historyPanel.replaceChildren(
            ...renderHistory(
                history.map((entry) => ({
                    title: entry.label,
                    result: entry.result,
                    onChoose: () => {
                        replaceText(input, entry.source);
                        precision.value = entry.precision;
                        units.restore(entry.choice, entry.source);
                        update();
                    },
                })),
            ),
        );
    };

    /** `null` nimmt alle Fehler zurück. */
    const showError = (error: unknown, side: Side | null, isTyping: boolean): void => {
        const tone = toneOf(error, isTyping);
        const text = error === null ? '' : toUserMessage(error);
        message.show(side === null ? text : `${side.label}: ${text}`, tone);
        const wrong = side?.custom ?? input;
        for (const field of fields) {
            setFlag(field, 'aria-invalid', error !== null && tone === 'error' && field === wrong);
        }
    };

    // --- Rechnen ---

    /** Rechnet live nach; Fehler ersetzen das Ergebnis durch eine Meldung. */
    const update = (isTyping = true): void => {
        units.follow(input.value);
        const isEmpty = input.value.trim() === '';
        const outcome = isEmpty ? NOTHING : calculate(units, input.value, readPrecision());
        current = outcome.answer;
        showError(outcome.error, outcome.side, isTyping);
        examples.hidden = !isEmpty;
        answerPanel.show(current);
        if (current === null) {
            table.clear();
            panels.steps.replaceChildren(renderEmpty('Noch kein Rechenweg.'));
            return;
        }
        units.keep(input.value);
        const { conversion } = current;
        const compared =
            findCategory(conversion.to, units.selected()) ?? findCategory(conversion.from);
        table.show(current, compared, readPrecision());
        panels.steps.replaceChildren(renderConversionSteps(current));
    };

    const record = (): void => {
        update(false);
        if (current === null) return;
        const { question, relation, text, conversion } = current;
        history = remember(history, {
            source: input.value.trim(),
            choice: units.save(),
            precision: precision.value,
            label: `${question} → ${conversion.to.text}`,
            result: `${relation === '=' ? '' : '≈ '}${text}`,
        });
        session.storeNumber(toValue(conversion));
        showHistory();
    };

    // --- ANS ---

    /** Schreibweise des letzten Ergebnisses; ausgerechnet wird sie nur einmal. */
    let written: { readonly ans: Value | null; readonly text: string | null } = {
        ans: null,
        text: null,
    };
    const writeAns = (): string | null => {
        const { ans } = session;
        if (ans !== written.ans) written = { ans, text: ans === null ? null : writeForField(ans) };
        return written.text;
    };

    /** Ersetzt die ganze Eingabe. Angehängt würde aus 1 und ANS = 42 unbemerkt 142. */
    const adoptAns = (): void => {
        const text = writeAns();
        if (text !== null) {
            active = input;
            setText(input, text);
            return;
        }
        const { ans } = session;
        const reason =
            ans === null || Number.isNaN(ans.value)
                ? session.explain(
                      new CalculatorError('ans-unavailable', 'Noch kein ANS-Ergebnis vorhanden.'),
                  )
                : 'ANS hat zu viele Stellen für dieses Feld.';
        message.show(reason, 'info');
    };

    // --- Bedienelemente ---

    /** Nur eine neue Zahl ersetzt den Startwert; Einheiten und Rechenzeichen gehören hinter ihn. */
    const continueInitialValue = (key: string): void => {
        const isUntouched =
            input.value === INITIAL_VALUE &&
            input.selectionStart === 0 &&
            input.selectionEnd === INITIAL_VALUE.length;
        if (!isUntouched || /^[\d.−]/.test(key)) return;
        input.setSelectionRange(INITIAL_VALUE.length, INITIAL_VALUE.length);
    };

    const swap = (): void => {
        setPlainValue();
        choose(units.category.value, units.read(to), units.read(from));
        update();
    };

    const controls = renderControls({ units, precision, input }, adoptAns, swap, (value) => {
        continueInitialValue(value);
        insertText(active, value);
    });

    units.category.addEventListener('change', () => {
        const [source, target] = units.selected()?.initial ?? [from.select.value, to.select.value];
        setPlainValue();
        choose(units.category.value, source, target);
        update();
    });
    precision.addEventListener('change', () => {
        update();
    });
    for (const { select, custom } of [from, to]) {
        select.addEventListener('change', () => {
            const [source, target] = [units.read(from), units.read(to)];
            setPlainValue();
            choose(units.category.value, source, target);
            update();
        });
        custom.addEventListener('input', () => {
            setPlainValue();
            units.chooseCustom(input.value);
            update();
        });
    }
    input.addEventListener('input', () => {
        update();
    });
    for (const field of fields) {
        field.addEventListener('focus', () => {
            active = field;
        });
        field.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.isComposing) record();
        });
    }

    requireElement('#view5 > [role="status"]', HTMLElement).before(
        report.tablist,
        message.element,
        ...Object.values(panels),
    );

    const reset = (): void => {
        const [first] = UNIT_CATEGORIES;
        replaceText(input, INITIAL_VALUE);
        input.setSelectionRange(0, INITIAL_VALUE.length);
        if (first !== undefined) choose(first.id, ...first.initial);
        precision.value = String(DEFAULT_DIGITS);
        active = input;
        history = [];
        showHistory();
        report.select('result');
        update();
    };
    reset();

    return {
        field: () => (active.hidden ? input : active),
        accepts: (value) => (value === 'Ans' ? writeAns() !== null : !UNREADABLE_KEYS.has(value)),
        handleKey: (value) => {
            if (value !== 'Ans') {
                continueInitialValue(value);
                return false;
            }
            adoptAns();
            return true;
        },
        translateKey: (value) => KEYS[value] ?? value,
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            update();
        },
        execute: record,
        // Die Einheiten sind eine Wahl wie Größe und Genauigkeit und bleiben stehen.
        clearFields: () => {
            setTexts([[input, '']]);
            active = input;
            return true;
        },
        clear: () => {
            update();
        },
        reset: () => {
            reset();
            root.scrollTop = 0;
        },
    };
}
