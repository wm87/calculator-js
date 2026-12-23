import { CalculatorError, toUserMessage } from '../core/errors.ts';
import { formatRational } from '../core/exact/decimal.ts';
import { fromDecimal, rational, toNumber, type Rational } from '../core/exact/rational.ts';
import {
    explainDivision,
    explainMultiplication,
    explainPlaceValues,
    explainTwosComplement,
    type DerivationTable,
} from '../core/radix/derivation.ts';
import {
    evaluateRadix,
    INPUT_BASE_NAMES,
    INPUT_BASES,
    type InputBase,
    type RadixResult,
} from '../core/radix/evaluate.ts';
import {
    decodeFloat,
    describeFloat,
    encodeFloat,
    FLOAT_FORMATS,
    widthOf,
    type FloatNumber,
} from '../core/radix/float.ts';
import {
    describeInteger,
    formatInBase,
    patternOf,
    toggleBit,
    type RadixFact,
} from '../core/radix/inspect.ts';
import { groupDigits } from '../core/radix/positional.ts';
import { WORD_WIDTHS, wrap, type WordFormat, type WordWidth } from '../core/radix/word.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, h, requireElement } from '../ui/dom.ts';
import { enableTabKeys, markSelectedTab } from '../ui/tabs.ts';
import { insertText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import { createBitField } from './bit-field.ts';

type TabName = 'float' | 'number' | 'steps';

/** Eingabe samt allem, was ihre Bedeutung bestimmt */
interface Entry {
    readonly source: string;
    readonly base: InputBase;
    readonly format: WordFormat;
}
interface HistoryEntry extends Entry {
    readonly result: string;
}

const MAX_HISTORY = 30;
const UNBOUNDED: WordFormat = { width: null, isSigned: true };
const PLACEHOLDER = '–';

const TABS: readonly (readonly [name: TabName, label: string])[] = [
    ['number', 'Zahl'],
    ['float', 'IEEE 754'],
    ['steps', 'Rechenweg'],
];

const WIDTHS: readonly (WordWidth | null)[] = [...WORD_WIDTHS, null];

/** Tasten, die auf dem Tastenfeld fehlen; Leerzeichen trennen Wörter von Ziffern wie A bis F. */
const HEX_DIGITS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
const OPERATIONS: readonly (readonly [label: string, value: string, title: string])[] = [
    ['AND', ' AND ', 'Bitweises Und'],
    ['OR', ' OR ', 'Bitweises Oder'],
    ['XOR', ' XOR ', 'Exklusives Oder'],
    ['NOT', 'NOT ', 'Alle Bits umkehren'],
    ['<<', ' << ', 'Nach links schieben'],
    ['>>', ' >> ', 'Nach rechts schieben, Vorzeichen bleibt'],
    ['>>>', ' >>> ', 'Nach rechts schieben, mit Nullen auffüllen'],
    ['ROL', 'rol(', 'Nach links rotieren: rol(Wert; Stellen)'],
    ['ROR', 'ror(', 'Nach rechts rotieren: ror(Wert; Stellen)'],
    ['MOD', ' MOD ', 'Rest der Division'],
    ['POP', 'popcnt(', 'Gesetzte Bits zählen'],
    [';', '; ', 'Trennt die Argumente einer Funktion'],
];

/** Einstieg für den leeren Zustand: je ein typischer Fall */
const EXAMPLES: readonly (Entry & { readonly note: string; readonly tab: TabName })[] = [
    {
        source: '0xF0 OR 0b1010',
        base: 'DEC',
        format: UNBOUNDED,
        note: 'Basen mischen',
        tab: 'number',
    },
    {
        source: '-42',
        base: 'DEC',
        format: { width: 8, isSigned: true },
        note: 'Zweierkomplement',
        tab: 'steps',
    },
    {
        source: '127 + 1',
        base: 'DEC',
        format: { width: 8, isSigned: true },
        note: 'Überlauf in 8 Bit',
        tab: 'number',
    },
    { source: '0.1', base: 'DEC', format: UNBOUNDED, note: 'als Gleitkommazahl', tab: 'float' },
];

function renderFacts(facts: readonly RadixFact[]): HTMLElement {
    return h(
        'dl',
        { class: 'report-facts is-code' },
        ...facts.flatMap(({ label, text }) => [h('dt', {}, label), h('dd', {}, text)]),
    );
}

function renderTable({ title, rows, result }: DerivationTable): HTMLElement {
    return h(
        'section',
        { class: 'radix-steps' },
        h('h3', {}, title),
        h('ol', {}, ...rows.map((row) => h('li', {}, row))),
        h('p', {}, result),
    );
}

const nameOf = ({ width, isSigned }: WordFormat): string =>
    width === null ? 'unbegrenzt' : `${isSigned ? 'int' : 'uint'}${width}`;

export function createRadixView({ display, submenu, session }: ViewContext): View {
    const root = requireElement('#view2', HTMLElement);
    const clipboard = createClipboard();
    let base: InputBase = 'DEC';
    let format = UNBOUNDED;
    let history: readonly HistoryEntry[] = [];
    /** ANS mit voller Genauigkeit; gilt, solange die Sitzung noch den Wert von damals führt. */
    let exactAns: { readonly value: Rational; readonly shared: number | null } | null = null;
    let current: RadixResult | null = null;

    const message = h('p', { class: 'report-message', 'data-base-status': true, role: 'status' });
    const showMessage = (text: string, tone: 'error' | 'info' | 'warning'): void => {
        message.textContent = text;
        message.className = `report-message is-${tone}`;
        message.hidden = text === '';
    };

    // --- Zahl in allen Basen ---

    const outputs = INPUT_BASE_NAMES.map((name) => ({
        name,
        select: button(
            name,
            () => {
                changeBase(name);
            },
            {
                'data-base-mode': name,
                title: `Eingabe ${INPUT_BASES[name].label.toLowerCase()}`,
                'aria-label': `Eingabebasis: ${name}`,
            },
        ),
        value: h('output', { 'data-base-out': name, 'aria-live': 'off' }, PLACEHOLDER),
        copy: button(
            '',
            () => {
                if (current !== null) {
                    void clipboard.copy(formatInBase(current.value, name, format));
                }
            },
            { class: 'copy-button', 'aria-label': `${name} kopieren`, title: `${name} kopieren` },
        ),
    }));

    const bitField = createBitField((index) => {
        const pattern = current === null ? null : patternOf(current.value, format);
        if (pattern === null) return;
        const value = rational(wrap(toggleBit(pattern, index), format));
        writeSource(formatInBase(value, base, format));
    });
    const facts = h('div', {});
    const historyPanel = h('div', {});
    const examples = h(
        'div',
        { class: 'report-examples' },
        h('p', { class: 'report-empty' }, 'Gib unten eine Zahl oder einen Ausdruck ein:'),
        ...EXAMPLES.map(({ note, tab, ...entry }) => {
            const item = button('', () => {
                restore(entry);
                select(tab);
            });
            item.append(h('span', {}, entry.source), h('small', {}, note));
            return item;
        }),
    );

    // --- IEEE 754 ---

    const floatFormat = h(
        'select',
        { 'data-radix-float': true },
        ...FLOAT_FORMATS.map(({ id, label }) => h('option', { value: id }, label)),
    );
    floatFormat.value = 'binary64';
    const floatReading = h(
        'select',
        { 'data-radix-reading': true },
        h('option', { value: 'encode' }, 'Wert speichern'),
        h('option', { value: 'decode' }, 'Bits deuten'),
    );
    const floatResult = h('div', { class: 'radix-float' });

    // --- Reiter ---

    const createPanel = (name: TabName, ...children: readonly HTMLElement[]): HTMLElement =>
        h(
            'div',
            {
                id: `radix-panel-${name}`,
                class: 'report-panel report-result',
                role: 'tabpanel',
                'aria-labelledby': `radix-tab-${name}`,
                tabindex: 0,
            },
            ...children,
        );
    const panels: Readonly<Record<TabName, HTMLElement>> = {
        number: createPanel(
            'number',
            h(
                'div',
                { class: 'radix-outputs', 'data-base-converter': true },
                ...outputs.flatMap(({ select, value, copy }) => [select, value, copy]),
            ),
            clipboard.feedback,
            bitField.element,
            examples,
            facts,
            historyPanel,
        ),
        float: createPanel(
            'float',
            h(
                'div',
                { class: 'radix-float-options' },
                h('label', {}, 'Format', floatFormat),
                h('label', {}, 'Eingabe', floatReading),
            ),
            floatResult,
        ),
        steps: createPanel('steps'),
    };
    const tabs = TABS.map(([name, label]) =>
        button(
            label,
            () => {
                select(name);
            },
            { id: `radix-tab-${name}`, role: 'tab', 'aria-controls': `radix-panel-${name}` },
        ),
    );
    enableTabKeys(tabs);
    const select = (name: TabName): void => {
        const tab = tabs[TABS.findIndex(([candidate]) => candidate === name)];
        if (tab !== undefined) markSelectedTab(tabs, tab);
        for (const [candidate] of TABS) panels[candidate].hidden = candidate !== name;
    };

    // --- Ausgabe ---

    const readFloat = (value: Rational): readonly [FloatNumber, Rational | null] => {
        const target = FLOAT_FORMATS.find(({ id }) => id === floatFormat.value) ?? FLOAT_FORMATS[0];
        if (target === undefined) throw new Error('Kein Gleitkommaformat');
        if (floatReading.value === 'encode') return [encodeFloat(value, target), value];
        const width = widthOf(target);
        const bits = BigInt.asUintN(width, value.n);
        const isPattern =
            value.d === 1n && (bits === value.n || BigInt.asIntN(width, bits) === value.n);
        if (!isPattern) {
            throw new CalculatorError('domain', `Kein Bitmuster mit ${width} Bit`);
        }
        return [decodeFloat(bits, target), null];
    };

    const renderFloat = (): void => {
        if (current === null) {
            floatResult.replaceChildren(h('p', { class: 'report-empty' }, 'Noch keine Zahl.'));
            return;
        }
        try {
            const [number, wanted] = readFloat(current.value);
            const { exponentBits, fractionBits } = number.format;
            const digits = number.bits.toString(2).padStart(1 + exponentBits + fractionBits, '0');
            const fields = [
                ['Vorzeichen', 'sign', digits.slice(0, 1)],
                [`Exponent (${exponentBits})`, 'exponent', digits.slice(1, 1 + exponentBits)],
                [`Mantisse (${fractionBits})`, 'fraction', digits.slice(1 + exponentBits)],
            ] as const;
            floatResult.replaceChildren(
                h(
                    'div',
                    { class: 'radix-fields' },
                    ...fields.map(([label, name, bits]) =>
                        h(
                            'div',
                            { class: `is-${name}` },
                            h('small', {}, label),
                            h('code', {}, name === 'fraction' ? groupDigits(bits, 4) : bits),
                        ),
                    ),
                ),
                renderFacts(describeFloat(number, wanted)),
            );
        } catch (error) {
            floatResult.replaceChildren(h('p', { class: 'report-empty' }, toUserMessage(error)));
        }
    };

    const renderSteps = (): void => {
        if (current === null) {
            panels.steps.replaceChildren(h('p', { class: 'report-empty' }, 'Noch kein Rechenweg.'));
            return;
        }
        const { value } = current;
        const pattern = patternOf(value, format);
        const tables: DerivationTable[] = [];
        if (value.n < 0n && pattern !== null) {
            tables.push(explainTwosComplement(value.n, pattern.width));
        }
        if (base !== 'DEC') tables.push(explainPlaceValues(value, INPUT_BASES[base].radix));
        const targets = base === 'DEC' ? [2, 16] : [10, base === 'BIN' ? 16 : 2];
        for (const radix of targets) {
            if (radix === 10) continue;
            const whole = value.n / value.d;
            if (whole !== 0n || value.d === 1n) tables.push(explainDivision(whole, radix));
            if (value.d !== 1n) tables.push(explainMultiplication(value, radix));
        }
        panels.steps.replaceChildren(...tables.map(renderTable));
    };

    const renderNumber = (): void => {
        const value = current?.value ?? null;
        for (const { name, select: selector, value: output, copy } of outputs) {
            selector.setAttribute('aria-pressed', String(name === base));
            output.textContent =
                value === null ? PLACEHOLDER : formatInBase(value, name, format, true);
            copy.disabled = value === null;
        }
        const pattern = value === null ? null : patternOf(value, format);
        bitField.show(pattern);
        examples.hidden = display.value.trim() !== '';
        facts.replaceChildren(
            ...(value?.d === 1n ? [renderFacts(describeInteger(value.n, pattern))] : []),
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
                                  const item = button('', () => {
                                      restore(entry);
                                  });
                                  item.append(
                                      h('span', {}, `${entry.source}  (${nameOf(entry.format)})`),
                                      h('strong', {}, entry.result),
                                  );
                                  return h('li', {}, item);
                              }),
                          ),
                      ),
                  ]),
        );
    };

    const readAns = (): Rational | null => {
        if (exactAns?.shared === session.ans) return exactAns.value;
        return session.ans === null ? null : fromDecimal(session.ans);
    };

    const describe = ({ value, text, overflow }: RadixResult): void => {
        if (overflow !== null) {
            const { operation, exact } = overflow;
            const [left, right] = [operation, String(exact).replace('-', '−')];
            const sum = left === right ? left : `${left} = ${right}`;
            showMessage(`Überlauf: ${sum} passt nicht in ${nameOf(format)}.`, 'warning');
            return;
        }
        // Nur wiederholen, was sich von der bloßen Zahl unterscheidet.
        const isPlain = !/[\s(²³√]|\*\*/.test(text);
        showMessage(isPlain ? '' : `${text} = ${formatRational(value)}`, 'info');
    };

    /** Rechnet die Eingabezeile live nach. */
    const update = (): void => {
        current = null;
        try {
            current = evaluateRadix(display.value, { base, format, ans: readAns() });
            if (current === null) showMessage('', 'info');
            else describe(current);
        } catch (error) {
            const isIncomplete = error instanceof CalculatorError && error.code === 'incomplete';
            showMessage(toUserMessage(error), isIncomplete ? 'info' : 'error');
        }
        renderNumber();
        renderFloat();
        renderSteps();
        for (const key of hexKeys) key.disabled = base !== 'HEX';
        for (const key of widthKeys) {
            const isActive = key.dataset['radixWidth'] === String(format.width ?? 'free');
            key.setAttribute('aria-pressed', String(isActive));
        }
        signKey.disabled = format.width === null;
        signKey.setAttribute('aria-pressed', String(format.isSigned));
    };

    // --- Eingaben ---

    /** Schreibt ohne den Fokus zu versetzen; sonst öffnet sich auf Telefonen die Tastatur. */
    const writeSource = (source: string): void => {
        display.value = source;
        update();
    };
    const restore = (entry: Entry): void => {
        ({ base, format } = entry);
        writeSource(entry.source);
    };
    const changeBase = (next: InputBase): void => {
        const value = current?.value;
        base = next;
        if (value === undefined) update();
        else writeSource(toSource(value));
    };
    const changeFormat = (next: WordFormat): void => {
        format = next;
        update();
    };

    /** Periodische Brüche lassen sich nicht als Ziffernfolge eingeben, aber als Quotient. */
    const toSource = (value: Rational): string => {
        const text = formatInBase(value, base, format);
        if (!/[(…]/.test(text)) return text;
        return `${formatInBase(rational(value.n), base, format)}/${formatInBase(rational(value.d), base, format)}`;
    };

    const widthKeys = WIDTHS.map((width) =>
        button(
            width === null ? '∞' : String(width),
            () => {
                changeFormat({ ...format, width });
            },
            {
                'data-radix-width': width ?? 'free',
                title: width === null ? 'Unbegrenzt und exakt, auch Brüche' : `${width} Bit`,
                'aria-label': width === null ? 'Unbegrenzt: ∞' : `Wortbreite: ${width}`,
            },
        ),
    );
    const signKey = button(
        '±',
        () => {
            changeFormat({ ...format, isSigned: !format.isSigned });
        },
        {
            'data-radix-signed': true,
            title: 'Mit Vorzeichen (Zweierkomplement)',
            'aria-label': 'Mit Vorzeichen: ±',
        },
    );
    const hexKeys = HEX_DIGITS.map((digit) =>
        button(
            digit,
            () => {
                insertText(display, digit);
            },
            { 'data-radix-digit': digit, 'aria-label': `Hexadezimalziffer: ${digit}` },
        ),
    );
    const controls = [
        h(
            'div',
            { class: 'radix-format', role: 'group', 'aria-label': 'Wortbreite in Bit' },
            ...widthKeys,
            signKey,
        ),
        h(
            'div',
            { class: 'submenu-keys' },
            h('div', { role: 'group', 'aria-label': 'Hexadezimalziffern' }, ...hexKeys),
            h(
                'div',
                { role: 'group', 'aria-label': 'Operationen' },
                ...OPERATIONS.map(([label, value, title]) =>
                    button(
                        label,
                        () => {
                            insertText(display, value);
                        },
                        {
                            title,
                            'aria-label': `${title.split(':')[0] ?? ''}: ${label}`,
                            'data-radix-insert': value.trim(),
                        },
                    ),
                ),
            ),
        ),
    ];

    requireElement('#view2 > [role="status"]', HTMLElement).before(
        h(
            'div',
            {
                class: 'report-tabs',
                role: 'tablist',
                'aria-label': 'Zahl, Gleitkommadarstellung und Rechenweg',
            },
            ...tabs,
        ),
        message,
        ...Object.values(panels),
    );
    floatFormat.addEventListener('change', renderFloat);
    floatReading.addEventListener('change', renderFloat);
    display.addEventListener('input', () => {
        if (!root.hidden) update();
    });
    select('number');

    return {
        field: () => display,
        // Wie in Programmiersprachen steht `^` hier für XOR.
        translateKey: (value) => (value === '^' ? '**' : value),
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            update();
        },
        execute: () => {
            update();
            if (current === null) return;
            const { value } = current;
            const result = toSource(value);
            history = [{ source: display.value.trim(), base, format, result }, ...history].slice(
                0,
                MAX_HISTORY,
            );
            // Zahlen jenseits von 10³⁰⁸ kennt nur BIN; die anderen Modi haben dann kein ANS.
            const number = toNumber(value);
            session.ans = Number.isFinite(number) ? number : null;
            exactAns = { value, shared: session.ans };
            renderHistory();
            const hasOverflow = current.overflow !== null;
            const notice = message.textContent;
            writeSource(result);
            // Der Hinweis gehört zum Ergebnis und bleibt bis zur nächsten Eingabe stehen.
            if (hasOverflow) showMessage(notice, 'warning');
        },
        clear: update,
        reset: () => {
            base = 'DEC';
            format = UNBOUNDED;
            history = [];
            exactAns = null;
            floatFormat.value = 'binary64';
            floatReading.value = 'encode';
            renderHistory();
            select('number');
            update();
        },
    };
}
