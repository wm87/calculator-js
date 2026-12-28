import type { InputBase } from '../core/radix/bases.ts';
import { WORD_WIDTHS, type WordFormat, type WordWidth } from '../core/radix/word.ts';
import { button, h, setFlag } from '../ui/dom.ts';
import { createInsertKeys, type Insertion } from '../ui/insert-keys.ts';

const WIDTHS: readonly (WordWidth | null)[] = [...WORD_WIDTHS, null];

/** Tasten, die auf dem Tastenfeld fehlen; Leerzeichen trennen Wörter von Ziffern wie A bis F. */
const HEX_DIGITS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
const OPERATIONS: readonly Insertion[] = [
    ['AND', ' AND ', 'Bitweises Und'],
    ['OR', ' OR ', 'Bitweises Oder'],
    ['XOR', ' XOR ', 'Exklusives Oder'],
    ['NOT', 'NOT ', 'Alle Bits umkehren'],
    ['<<', ' << ', 'Nach links schieben'],
    ['>>', ' >> ', 'Nach rechts schieben, Vorzeichen bleibt'],
    ['>>>', ' >>> ', 'Nach rechts schieben, mit Nullen auffüllen'],
    ['ROL', 'rol(', 'Nach links rotieren: rol(Wert; Stellen)'],
    ['ROR', 'ror(', 'Nach rechts rotieren: ror(Wert; Stellen)'],
    ['MOD', ' MOD ', 'Rest der Division, Vorzeichen des Dividenden wie in C'],
    ['POP', 'popcnt(', 'Gesetzte Bits zählen'],
    [';', '; ', 'Trennt die Argumente einer Funktion'],
];

export interface RadixKeys {
    readonly elements: readonly HTMLElement[];
    /** Zeigt an den Tasten, was eingestellt ist. */
    readonly show: (base: InputBase, format: WordFormat) => void;
}

interface Handlers {
    readonly onWidth: (width: WordWidth | null) => void;
    readonly onSign: () => void;
    readonly onInsert: (text: string) => void;
}

/** Untermenü: Wortbreiten und Vorzeichen, Hexadezimalziffern und Operationen */
export function createRadixKeys({ onWidth, onSign, onInsert }: Handlers): RadixKeys {
    const widthKeys = WIDTHS.map((width) => ({
        width,
        key: button(
            width === null ? '∞' : String(width),
            () => {
                onWidth(width);
            },
            {
                'data-radix-width': width ?? 'free',
                title: width === null ? 'Unbegrenzt und exakt, auch Brüche' : `${width} Bit`,
                'aria-label': width === null ? 'Unbegrenzt: ∞' : `Wortbreite: ${width}`,
            },
        ),
    }));
    const signKey = button('±', onSign, {
        'data-radix-signed': true,
        title: 'Mit Vorzeichen (Zweierkomplement)',
        'aria-label': 'Mit Vorzeichen: ±',
    });
    const hexKeys = HEX_DIGITS.map((digit) =>
        button(
            digit,
            () => {
                onInsert(digit);
            },
            { 'data-radix-digit': digit, 'aria-label': `Hexadezimalziffer: ${digit}` },
        ),
    );
    const elements = [
        h(
            'div',
            { class: 'radix-format', role: 'group', 'aria-label': 'Wortbreite in Bit' },
            ...widthKeys.map(({ key }) => key),
            signKey,
        ),
        h(
            'div',
            { class: 'submenu-keys' },
            h('div', { role: 'group', 'aria-label': 'Hexadezimalziffern' }, ...hexKeys),
            h(
                'div',
                { role: 'group', 'aria-label': 'Operationen' },
                ...createInsertKeys('radix', OPERATIONS, onInsert),
            ),
        ),
    ];
    return {
        elements,
        show: (base, format) => {
            for (const key of hexKeys) key.disabled = base !== 'HEX';
            for (const { width, key } of widthKeys) {
                setFlag(key, 'aria-pressed', width === format.width);
            }
            signKey.disabled = format.width === null;
            setFlag(signKey, 'aria-pressed', format.isSigned);
        },
    };
}
