import { INPUT_BASE_NAMES, INPUT_BASES, type InputBase } from '../core/radix/bases.ts';
import {
    describeInteger,
    displayInBase,
    formatInBase,
    longestValue,
    writeSource,
    type BitPattern,
} from '../core/radix/inspect.ts';
import type { WordFormat } from '../core/radix/word.ts';
import type { Answer } from '../core/radix/answer.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, h, setFlag } from '../ui/dom.ts';
import { renderHistory, type HistoryItem } from '../ui/report.ts';
import { createBitField } from './bit-field.ts';
import { renderCodes } from './codes.ts';

const PLACEHOLDER = '–';

/** Zahl in der Anzeige mit allem, was ihre Schreibweise bestimmt */
export interface Shown {
    readonly answer: Answer;
    readonly format: WordFormat;
    /** Bitmuster; fehlt bei Brüchen, sehr großen und gerundeten Zahlen. */
    readonly pattern: BitPattern | null;
}

export interface NumberPanel {
    readonly show: (shown: Shown | null, base: InputBase, isEmpty: boolean) => void;
    readonly showHistory: (items: readonly HistoryItem[]) => void;
    /** Führt eine Änderung aus, bei der das Bitfeld unter dem Finger stehen bleibt. */
    readonly keepScroll: (change: () => void) => void;
}

interface Handlers {
    readonly onBase: (base: InputBase) => void;
    readonly onToggle: (bit: number) => void;
}

/** Reiter „Zahl“: der Wert in allen Basen, Bitfeld, Kennwerte und Verlauf */
export function createNumberPanel(
    panel: HTMLElement,
    examples: HTMLElement,
    { onBase, onToggle }: Handlers,
): NumberPanel {
    const clipboard = createClipboard();
    let current: Shown | null = null;

    const outputs = INPUT_BASE_NAMES.map((name) => ({
        name,
        select: button(
            name,
            () => {
                onBase(name);
            },
            {
                'data-base-mode': name,
                title: `Eingabe ${INPUT_BASES[name].label.toLowerCase()}`,
                'aria-label': `Eingabebasis: ${name}`,
            },
        ),
        value: h('output', { 'data-base-out': name, 'aria-live': 'off' }, PLACEHOLDER),
        frame: h('div', { class: 'radix-value' }),
        copy: button(
            '',
            () => {
                if (current === null) return;
                void clipboard.copy(writeSource(current.answer, name, current.format));
            },
            { class: 'copy-button', 'aria-label': `${name} kopieren`, title: `${name} kopieren` },
        ),
    }));
    const bitField = createBitField(onToggle);
    const facts = h('div', {});
    const history = h('div', { class: 'radix-history' });
    panel.append(
        h(
            'div',
            { class: 'radix-outputs', 'data-base-converter': true },
            ...outputs.flatMap(({ select, value, frame, copy }) => {
                frame.append(value);
                return [select, frame, copy];
            }),
        ),
        clipboard.feedback,
        bitField.element,
        examples,
        facts,
        history,
    );

    const showOutputs = (base: InputBase): void => {
        for (const { name, select, value, frame, copy } of outputs) {
            setFlag(select, 'aria-pressed', name === base);
            value.textContent =
                current === null
                    ? PLACEHOLDER
                    : // Sonst stünde das Zeichen vor einer langen Ziffernfolge allein in seiner Zeile.
                      displayInBase(current.answer, name, current.format).replace('≈ ', '≈\u00a0');
            // Hält den Platz der längsten Zahl frei, damit das Bitfeld beim Umschalten nicht springt.
            frame.dataset['longest'] =
                current?.pattern == null
                    ? ''
                    : formatInBase(longestValue(current.pattern), name, current.format, true);
            copy.disabled = current === null;
        }
    };

    return {
        show: (shown, base, isEmpty) => {
            current = shown;
            history.style.paddingBottom = '';
            showOutputs(base);
            bitField.show(shown?.pattern ?? null);
            examples.hidden = !isEmpty;
            // Ob eine gerundete Zahl ganz oder gerade ist, steht nicht fest.
            const isInteger = shown?.answer.error === null && shown.answer.value.d === 1n;
            facts.replaceChildren(
                ...(isInteger
                    ? [renderCodes(describeInteger(shown.answer.value.n, shown.pattern))]
                    : []),
            );
        },
        showHistory: (items) => {
            history.replaceChildren(...renderHistory(items));
        },
        /**
         * Verschwindet beim Umschalten die Meldung oder ein Kennwert, reicht der Inhalt nicht mehr bis
         * zum alten Rollstand; Leerraum füllt ihn auf.
         */
        keepScroll: (change) => {
            const { scrollTop } = panel;
            change();
            if (scrollTop === 0) return;
            const { clientHeight } = panel;
            // Erst mit reichlich Leerraum zeigt die Rollhöhe, wie lang der Inhalt wirklich ist.
            history.style.paddingBottom = `${clientHeight}px`;
            const missing = scrollTop + 2 * clientHeight - panel.scrollHeight;
            history.style.paddingBottom = `${Math.max(0, Math.ceil(missing))}px`;
            panel.scrollTop = scrollTop;
        },
    };
}
