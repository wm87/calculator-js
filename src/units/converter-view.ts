import { toCsv } from '../core/csv.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import { displayRational, formatRational, isExactWith } from '../core/exact/decimal.ts';
import { toNumber } from '../core/exact/rational.ts';
import { formatNumber } from '../core/number-format.ts';
import {
    findCategory,
    getCategory,
    UNIT_CATEGORIES,
    type UnitCategory,
} from '../core/units/categories.ts';
import {
    convert,
    conversionFacts,
    conversionSteps,
    type Conversion,
} from '../core/units/convert.ts';
import { isReciprocal, isSameDimension } from '../core/units/dimension.ts';
import { parseRequest, parseUnit, type Unit } from '../core/units/parse.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, downloadCsv, h, requireElement } from '../ui/dom.ts';
import { enableTabKeys, markSelectedTab } from '../ui/tabs.ts';
import { insertText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';

type TabName = 'result' | 'steps' | 'table';

interface Entry {
    readonly source: string;
    readonly category: string;
    readonly from: string;
    readonly to: string;
}
interface HistoryEntry extends Entry {
    readonly label: string;
    readonly result: string;
}
interface Result {
    /** Umzurechnende Größe, wie sie über dem Ergebnis steht */
    readonly question: string;
    readonly conversion: Conversion;
    readonly digits: number;
    readonly text: string;
}

const MAX_HISTORY = 30;
const INITIAL_VALUE = '1';
/** Frei geschriebene Einheiten wie kg·m/s² statt einer Auswahl */
const CUSTOM = 'custom';
const DEFAULT_DIGITS = 12;
const MIN_INPUT_DIGITS = 2;

const TABS: readonly (readonly [name: TabName, label: string])[] = [
    ['result', 'Ergebnis'],
    ['table', 'Tabelle'],
    ['steps', 'Rechenweg'],
];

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

/** Tasten, die zwischen Einheiten anders heißen */
const KEYS: Readonly<Record<string, string>> = { '÷': '/', '×': '·' };

export function createConverterView({ submenu, session }: ViewContext): View {
    const root = requireElement('#view5', HTMLElement);
    const clipboard = createClipboard();
    let history: readonly HistoryEntry[] = [];
    let current: Result | null = null;

    // --- Eingaben ---

    const category = h(
        'select',
        { 'data-conv-cat': true, 'aria-label': 'Größe', title: 'Größe' },
        ...UNIT_CATEGORIES.map(({ id, label }) => h('option', { value: id }, label)),
        h('option', { value: CUSTOM }, 'Freie Einheiten'),
    );
    const precision = h(
        'select',
        { 'data-conv-digits': true, 'aria-label': 'Genauigkeit', title: 'Genauigkeit' },
        ...PRECISIONS.map(([value, label]) => h('option', { value }, label)),
    );
    const createField = (name: string, label: string, placeholder: string): HTMLInputElement =>
        h('input', {
            type: 'text',
            autocomplete: 'off',
            autocapitalize: 'none',
            spellcheck: 'false',
            placeholder,
            'aria-label': label,
            [`data-conv-${name}`]: true,
        });
    const input = createField('input', 'Wert, auch mit Einheit', 'z. B. 5 ft 11 in → cm');
    const createChoice = (name: string, label: string, placeholder: string) => ({
        select: h('select', { [`data-conv-${name}`]: true, 'aria-label': label }),
        custom: createField(`custom-${name}`, `${label}, frei geschrieben`, placeholder),
    });
    const from = createChoice('from', 'Von', 'z. B. kg·m/s²');
    const to = createChoice('to', 'Nach', 'z. B. N');
    let active = input;

    const isCustom = (): boolean => category.value === CUSTOM;
    const selectedCategory = (): UnitCategory | undefined => getCategory(category.value);
    const readChoice = ({ select, custom }: typeof from): string =>
        isCustom() ? custom.value : select.value;

    /** Stellt Größe und Einheiten ein; unbekannte Einheiten wechseln zu den freien. */
    const setUnits = (id: string, source: string, target: string): void => {
        const next = getCategory(id);
        category.value = next === undefined ? CUSTOM : id;
        for (const [choice, unit] of [
            [from, source],
            [to, target],
        ] as const) {
            choice.select.replaceChildren(
                ...(next?.units ?? []).map(({ unit: value, name }) =>
                    h('option', { value }, `${name} (${value})`),
                ),
            );
            choice.select.value = unit;
            choice.custom.value = unit;
            choice.select.hidden = next === undefined;
            choice.custom.hidden = next !== undefined;
        }
    };

    /** Übernimmt Einheiten aus dem Eingabefeld in die Auswahl darunter. */
    const adoptUnits = (source: Unit, target: Unit | null): void => {
        const isCompatible = (unit: Unit): boolean =>
            isSameDimension(unit.dimension, source.dimension) ||
            isReciprocal(unit.dimension, source.dimension);
        const chosen = findCategory(source, selectedCategory());
        const offers = (unit: Unit): boolean =>
            chosen?.units.some((choice) => choice.unit === unit.text) === true;
        const previous = target ?? tryParse(readChoice(to));
        const fallback = chosen?.initial.find((unit) => unit !== source.text) ?? source.text;
        const keepsTarget = previous !== null && (target !== null || isCompatible(previous));
        const goal = keepsTarget ? previous.text : fallback;
        const isListed = chosen !== undefined && (!keepsTarget || offers(previous));
        const id = isListed ? chosen.id : CUSTOM;
        if (id === category.value && readChoice(from) === source.text && readChoice(to) === goal) {
            return;
        }
        setUnits(id, source.text, goal);
    };

    const tryParse = (source: string): Unit | null => {
        try {
            return parseUnit(source);
        } catch {
            return null;
        }
    };

    // --- Ausgabe ---

    const message = h('p', { class: 'report-message', 'data-conv-status': true, role: 'status' });
    const showMessage = (text: string, tone: 'error' | 'info'): void => {
        message.textContent = text;
        message.className = `report-message is-${tone}`;
        message.hidden = text === '';
    };
    const question = h('p', { class: 'conv-question' });
    const output = h('output', { class: 'conv-output', 'data-conv-output': true });
    const facts = h('dl', { class: 'report-facts' });
    const answer = h(
        'div',
        { class: 'conv-answer' },
        h('div', { class: 'conv-result' }, question, output),
        facts,
        h(
            'div',
            { class: 'report-export', role: 'group', 'aria-label': 'Ergebnis weitergeben' },
            button(
                'Zahl kopieren',
                () => {
                    if (current === null) return;
                    const { conversion, digits } = current;
                    void clipboard.copy(formatRational(conversion.result, digits));
                },
                { title: 'Nur die Zahl kopieren' },
            ),
            button(
                'Gleichung kopieren',
                () => {
                    void clipboard.copy(`${question.textContent} ${output.textContent}`);
                },
                { title: 'Mit Einheiten kopieren' },
            ),
            clipboard.feedback,
        ),
    );
    const examples = h(
        'div',
        { class: 'report-examples' },
        h('p', { class: 'report-empty' }, 'Gib unten einen Wert ein, gern auch mit Einheiten:'),
        ...EXAMPLES.map(([source, note]) => {
            const item = button('', () => {
                input.value = source;
                update();
            });
            item.append(h('span', {}, source), h('small', {}, note));
            return item;
        }),
    );
    const historyPanel = h('div', {});

    const createPanel = (name: TabName, ...children: readonly HTMLElement[]): HTMLElement =>
        h(
            'div',
            {
                id: `conv-panel-${name}`,
                class: 'report-panel report-result',
                role: 'tabpanel',
                'aria-labelledby': `conv-tab-${name}`,
                tabindex: 0,
            },
            ...children,
        );
    const panels: Readonly<Record<TabName, HTMLElement>> = {
        result: createPanel('result', examples, answer, historyPanel),
        table: createPanel('table'),
        steps: createPanel('steps'),
    };
    const tabs = TABS.map(([name, label]) =>
        button(
            label,
            () => {
                select(name);
            },
            { id: `conv-tab-${name}`, role: 'tab', 'aria-controls': `conv-panel-${name}` },
        ),
    );
    enableTabKeys(tabs);
    const select = (name: TabName): void => {
        const tab = tabs[TABS.findIndex(([candidate]) => candidate === name)];
        if (tab !== undefined) markSelectedTab(tabs, tab);
        for (const [candidate] of TABS) panels[candidate].hidden = candidate !== name;
    };

    const renderEmpty = (text: string): HTMLElement => h('p', { class: 'report-empty' }, text);

    const renderFacts = ({ conversion, digits }: Result): void => {
        facts.replaceChildren(
            ...conversionFacts(conversion, digits).flatMap(({ label, text, tone }) => [
                h(
                    'dt',
                    { class: `is-${tone}` },
                    ...(tone === 'warning' ? [h('span', { class: 'sr-only' }, 'Hinweis: ')] : []),
                    label,
                ),
                h('dd', {}, text),
            ]),
        );
    };

    const renderTable = ({ question: title, conversion, digits }: Result): void => {
        const { value, from: source, to: target } = conversion;
        const listed = findCategory(target, selectedCategory()) ?? findCategory(source);
        if (listed === undefined) {
            panels.table.replaceChildren(
                renderEmpty('Zu diesen Einheiten gibt es keine Vergleichstabelle.'),
            );
            return;
        }
        const rows = listed.units.map(({ unit, name }) => {
            const { result } = convert(value, source, parseUnit(unit));
            return { unit, name, result };
        });
        panels.table.replaceChildren(
            h(
                'div',
                { class: 'report-header' },
                h('h2', {}, title),
                button(
                    'CSV',
                    () => {
                        downloadCsv(
                            toCsv([
                                ['Wert', 'Einheit', 'Name'],
                                ...rows.map(({ unit, name, result }) => [
                                    formatRational(result, digits),
                                    unit,
                                    name,
                                ]),
                            ]),
                            'umrechnung.csv',
                        );
                    },
                    { title: 'Tabelle als CSV speichern', 'data-conv-csv': true },
                ),
            ),
            h(
                'table',
                { class: 'conv-table' },
                h('caption', { class: 'sr-only' }, `${title} in allen Einheiten: ${listed.label}`),
                h(
                    'thead',
                    {},
                    h(
                        'tr',
                        {},
                        h('th', { scope: 'col' }, 'Einheit'),
                        h('th', { scope: 'col' }, 'Wert'),
                    ),
                ),
                h(
                    'tbody',
                    {},
                    ...rows.map(({ unit, name, result }) =>
                        h(
                            'tr',
                            { class: unit === target.text ? 'is-target' : '' },
                            h(
                                'th',
                                { scope: 'row' },
                                button(
                                    unit,
                                    () => {
                                        setPlainValue();
                                        setUnits(listed.id, source.text, unit);
                                        update();
                                    },
                                    {
                                        title: `Nach ${name} umrechnen`,
                                        'aria-label': `Nach ${name} umrechnen: ${unit}`,
                                        'aria-pressed': unit === target.text,
                                    },
                                ),
                                h('span', {}, name),
                            ),
                            h('td', {}, displayRational(result, digits)),
                        ),
                    ),
                ),
            ),
        );
    };

    const renderSteps = ({ conversion }: Result): void => {
        panels.steps.replaceChildren(
            h(
                'ol',
                { class: 'report-steps' },
                ...conversionSteps(conversion).map(({ rule, lines }) =>
                    h('li', {}, h('p', {}, rule), ...lines.map((line) => h('div', {}, line))),
                ),
            ),
        );
    };

    const renderHistory = (): void => {
        historyPanel.replaceChildren(
            ...(history.length === 0
                ? []
                : [
                      h(
                          'details',
                          { class: 'report-details' },
                          h('summary', {}, `Verlauf (${history.length})`),
                          h(
                              'ul',
                              {},
                              ...history.map((entry) => {
                                  const item = button(
                                      '',
                                      () => {
                                          input.value = entry.source;
                                          setUnits(entry.category, entry.from, entry.to);
                                          update();
                                      },
                                      { class: 'conv-history-item' },
                                  );
                                  item.append(
                                      h('span', {}, entry.label),
                                      h('strong', {}, entry.result),
                                  );
                                  return h('li', {}, item);
                              }),
                          ),
                      ),
                  ]),
        );
    };

    const digitsFor = (significant: number): number => {
        if (precision.value !== 'input') return Number(precision.value);
        return Number.isFinite(significant)
            ? Math.max(significant, MIN_INPUT_DIGITS)
            : DEFAULT_DIGITS;
    };

    const compute = (): Result => {
        const { quantity, target } = parseRequest(input.value);
        if (quantity.unit !== null) adoptUnits(quantity.unit, target);
        const source = quantity.unit ?? parseUnit(readChoice(from));
        const goal = target ?? parseUnit(readChoice(to));
        const conversion = convert(quantity.value, source, goal);
        const digits = digitsFor(quantity.significantDigits);
        const isExact = conversion.exact.pi === 0 && isExactWith(conversion.result, digits);
        const text = `${isExact ? '' : '≈ '}${displayRational(conversion.result, digits)}`;
        const { value, mixedText } = quantity;
        const isPrecise = isExactWith(value, DEFAULT_DIGITS);
        const number = `${isPrecise ? '' : '≈ '}${displayRational(value)} ${source.text}`;
        const question = mixedText?.replace('-', '−') ?? number;
        return { question, conversion, digits, text: `${text} ${goal.text}` };
    };

    /** Rechnet live nach; Fehler ersetzen das Ergebnis durch eine Meldung. */
    const update = (): void => {
        current = null;
        const isEmpty = input.value.trim() === '';
        try {
            if (!isEmpty) current = compute();
            showMessage('', 'info');
        } catch (error) {
            const isIncomplete = error instanceof CalculatorError && error.code === 'incomplete';
            showMessage(toUserMessage(error), isIncomplete ? 'info' : 'error');
        }
        examples.hidden = !isEmpty;
        answer.hidden = current === null;
        if (current === null) {
            output.textContent = '–';
            panels.table.replaceChildren(renderEmpty('Noch keine Tabelle.'));
            panels.steps.replaceChildren(renderEmpty('Noch kein Rechenweg.'));
            return;
        }
        question.textContent = `${current.question} =`;
        output.textContent = current.text;
        renderFacts(current);
        renderTable(current);
        renderSteps(current);
    };

    /** Ersetzt eine Angabe mit Einheiten durch die bloße Zahl in der Einheit „Von“. */
    const setPlainValue = (): void => {
        if (current === null) return;
        const { value } = current.conversion;
        const { quantity, target } = parseRequest(input.value);
        if (quantity.unit === null && target === null) return;
        input.value = isExactWith(value, 40)
            ? formatRational(value, 40)
            : `${value.n}/${value.d}`.replace(/^-(.*)$/, '-$1');
    };

    const record = (): void => {
        update();
        if (current === null) return;
        const { to: target, result } = current.conversion;
        history = [
            {
                source: input.value.trim(),
                category: category.value,
                from: readChoice(from),
                to: readChoice(to),
                label: `${current.question} → ${target.text}`,
                result: current.text,
            },
            ...history,
        ].slice(0, MAX_HISTORY);
        const number = toNumber(result);
        if (Number.isFinite(number)) session.ans = number;
        renderHistory();
    };

    const controls = [
        h('div', { class: 'conv-options' }, category, precision),
        h(
            'div',
            { class: 'conv-value' },
            input,
            button(
                'ANS',
                () => {
                    if (session.ans === null) {
                        showMessage('Noch kein ANS-Ergebnis vorhanden.', 'info');
                        return;
                    }
                    input.value = formatNumber(session.ans, 17);
                    update();
                },
                { 'data-conv-ans': true, title: 'Letztes Ergebnis übernehmen' },
            ),
        ),
        h(
            'div',
            { class: 'conv-units' },
            from.select,
            from.custom,
            button(
                '⇄',
                () => {
                    setPlainValue();
                    setUnits(category.value, readChoice(to), readChoice(from));
                    update();
                },
                {
                    'data-conv-swap': true,
                    title: 'Einheiten tauschen',
                    'aria-label': 'Einheiten tauschen',
                },
            ),
            to.select,
            to.custom,
        ),
        h(
            'div',
            { class: 'conv-keys', role: 'group', 'aria-label': 'Einfügen' },
            ...(
                [
                    ['→', ' → ', 'Umrechnen nach'],
                    ['·', '·', 'Mal zwischen Einheiten'],
                    ['/', '/', 'Geteilt durch'],
                    ['x²', '²', 'Hoch zwei'],
                    ['x³', '³', 'Hoch drei'],
                    ['°', '°', 'Grad'],
                ] as const
            ).map(([label, value, title]) =>
                button(
                    label,
                    () => {
                        insertText(active, value);
                    },
                    { title, 'aria-label': `${title}: ${label}`, 'data-conv-insert': value.trim() },
                ),
            ),
        ),
    ];

    category.addEventListener('change', () => {
        const next = selectedCategory();
        const [source, target] = next?.initial ?? [from.select.value, to.select.value];
        setPlainValue();
        setUnits(category.value, source, target);
        update();
    });
    precision.addEventListener('change', update);
    for (const { select: list, custom } of [from, to]) {
        list.addEventListener('change', () => {
            // Einheiten im Eingabefeld hätten sonst Vorrang vor der neuen Auswahl.
            const [source, target] = [readChoice(from), readChoice(to)];
            setPlainValue();
            setUnits(category.value, source, target);
            update();
        });
        custom.addEventListener('input', update);
    }
    input.addEventListener('input', update);
    for (const field of [input, from.custom, to.custom]) {
        field.addEventListener('focus', () => {
            active = field;
        });
        field.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.isComposing) record();
        });
    }

    requireElement('#view5 > [role="status"]', HTMLElement).before(
        h(
            'div',
            {
                class: 'report-tabs',
                role: 'tablist',
                'aria-label': 'Ergebnis, Tabelle und Rechenweg',
            },
            ...tabs,
        ),
        message,
        ...Object.values(panels),
    );

    const reset = (): void => {
        const [first] = UNIT_CATEGORIES;
        if (first !== undefined) setUnits(first.id, ...first.initial);
        input.value = INITIAL_VALUE;
        precision.value = String(DEFAULT_DIGITS);
        active = input;
        history = [];
        renderHistory();
        select('result');
        update();
    };
    reset();

    return {
        field: () => (active.hidden ? input : active),
        translateKey: (value) => KEYS[value] ?? value,
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            update();
        },
        execute: record,
        clear: update,
        reset: () => {
            reset();
            root.scrollTop = 0;
        },
    };
}
