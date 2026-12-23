import { toUserMessage } from '../core/errors.ts';
import { formatNumber, parseDecimal } from '../core/number-format.ts';
import {
    convertUnit,
    getUnit,
    isUnitCategoryName,
    UNIT_CATEGORIES,
    UNIT_CATEGORY_NAMES,
    type UnitCategory,
    type UnitCategoryName,
} from '../core/units.ts';
import { button, h, requireElement } from '../ui/dom.ts';
import { setText } from '../ui/text-field.ts';
import type { View, ViewContext } from './view.ts';

interface Conversion {
    readonly label: string;
    readonly result: string;
}

const MAX_HISTORY = 20;
const INITIAL_VALUE = '1';

function options(entries: readonly (readonly [string, { readonly label: string }])[]) {
    return entries.map(([value, { label }]) => h('option', { value }, label));
}

export function createConverterView({ session }: ViewContext): View {
    const root = requireElement('#view5', HTMLElement);
    let history: Conversion[] = [];

    const category = h(
        'select',
        { 'data-conv-cat': true },
        ...options(UNIT_CATEGORY_NAMES.map((name) => [name, UNIT_CATEGORIES[name]])),
    );
    const from = h('select', { 'data-conv-from': true });
    const to = h('select', { 'data-conv-to': true });
    const input = h('input', {
        type: 'text',
        inputmode: 'decimal',
        autocomplete: 'off',
        placeholder: 'Wert eingeben',
        'aria-label': 'Wert',
        'data-conv-input': true,
        value: INITIAL_VALUE,
    });
    const status = h('span', { class: 'conv-status', 'data-conv-status': true });
    const output = h('strong', { class: 'conv-output', 'data-conv-output': true });
    const historyList = h('div', {
        class: 'conv-history',
        'data-conv-history': true,
        role: 'group',
        'aria-label': 'Umrechnungsverlauf',
        tabindex: 0,
    });

    const selectedCategory = (): UnitCategoryName =>
        isUnitCategoryName(category.value) ? category.value : 'length';

    const show = (text: string, message: string): void => {
        output.textContent = text;
        status.textContent = message;
    };

    const convert = (): Conversion | null => {
        if (input.value.trim() === '') {
            show('–', 'Wert eingeben oder ANS übernehmen.');
            return null;
        }
        const value = parseDecimal(input.value);
        if (value === null) {
            show('Fehler', 'Ungültige Zahl.');
            return null;
        }
        const name = selectedCategory();
        try {
            const result = formatNumber(convertUnit(value, name, from.value, to.value));
            const source = getUnit(name, from.value).symbol;
            const target = getUnit(name, to.value).symbol;
            show(`${result} ${target}`, `${UNIT_CATEGORIES[name].label} · Live`);
            return { label: `${formatNumber(value)} ${source} → ${target}`, result };
        } catch (error) {
            show('Fehler', toUserMessage(error));
            return null;
        }
    };

    const renderHistory = (): void => {
        historyList.replaceChildren(
            ...(history.length === 0
                ? [h('div', { class: 'history-empty' }, 'Noch keine Umrechnungen.')]
                : history.map(({ label, result }) => {
                      const item = button(
                          '',
                          () => {
                              setText(input, result);
                          },
                          { class: 'conv-history-item', title: 'Ergebnis als Eingabe übernehmen' },
                      );
                      item.append(h('span', {}, label), h('strong', {}, result));
                      return item;
                  })),
        );
    };

    const convertAndRecord = (): void => {
        const conversion = convert();
        if (conversion === null) return;
        history = [conversion, ...history].slice(0, MAX_HISTORY);
        renderHistory();
    };

    const populateUnits = (): void => {
        const { units }: UnitCategory = UNIT_CATEGORIES[selectedCategory()];
        from.replaceChildren(...options(Object.entries(units)));
        to.replaceChildren(...options(Object.entries(units)));
        to.selectedIndex = 1;
    };

    const clearHistory = (): void => {
        history = [];
        renderHistory();
    };

    root.replaceChildren(
        h(
            'div',
            { 'data-conv-elite': true },
            h('h1', {}, 'Konverter Elite'),
            h(
                'div',
                { class: 'box-mat' },
                h('label', { class: 'conv-category' }, 'Kategorie', category),
                h(
                    'div',
                    { class: 'conv-units' },
                    h('label', {}, 'Von', from),
                    button(
                        '⇄',
                        () => {
                            [from.value, to.value] = [to.value, from.value];
                            convertAndRecord();
                        },
                        {
                            'data-conv-swap': true,
                            title: 'Einheiten tauschen',
                            'aria-label': 'Einheiten tauschen',
                        },
                    ),
                    h('label', {}, 'Nach', to),
                ),
                h(
                    'div',
                    { class: 'conv-value' },
                    input,
                    button(
                        'ANS',
                        () => {
                            if (session.ans === null) {
                                status.textContent = 'Noch kein ANS-Ergebnis vorhanden.';
                                return;
                            }
                            setText(input, formatNumber(session.ans));
                            convertAndRecord();
                        },
                        { 'data-conv-ans': true },
                    ),
                ),
                h('div', { class: 'conv-result', role: 'status' }, status, output),
            ),
            h('div', { class: 'box-mat' }, h('h2', {}, 'Verlauf'), historyList),
        ),
    );

    category.addEventListener('change', () => {
        populateUnits();
        convert();
    });
    from.addEventListener('change', convert);
    to.addEventListener('change', convert);
    input.addEventListener('input', convert);
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') convertAndRecord();
    });
    populateUnits();
    renderHistory();

    return {
        field: () => input,
        activate: convert,
        execute: convertAndRecord,
        clear: clearHistory,
        reset: () => {
            category.value = 'length';
            populateUnits();
            input.value = INITIAL_VALUE;
            clearHistory();
        },
    };
}
