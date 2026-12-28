import type { BitPattern } from '../core/radix/inspect.ts';
import { button, h, isBrowserShortcut } from '../ui/dom.ts';

const BITS_PER_BYTE = 8;

export interface BitField {
    readonly element: HTMLElement;
    /** Zeigt ein Muster; ohne Muster wird das Feld ausgeblendet. */
    readonly show: (pattern: BitPattern | null) => void;
}

/**
 * Feld aus umschaltbaren Bits, nach Bytes gruppiert. Nur ein Bit ist mit der Tabulatortaste
 * erreichbar, die Pfeiltasten führen zu den übrigen.
 */
export function createBitField(onToggle: (index: number) => void): BitField {
    const element = h('div', { class: 'radix-bits', role: 'group', 'aria-label': 'Bitfeld' });
    /** Vom höchstwertigen zum niederwertigsten Bit, also in Leserichtung */
    let bits: readonly HTMLButtonElement[] = [];

    /** Bits je Zeile. Wie viele Bytes nebeneinanderstehen, richtet sich nach der Breite der Anzeige. */
    const rowLength = (): number => {
        const [first, ...others] = Array.from(element.children) as HTMLElement[];
        const next = others.filter(({ offsetTop }) => offsetTop === first?.offsetTop);
        // Ohne Layout stehen alle auf derselben Höhe.
        const columns = first?.offsetParent == null ? 1 : 1 + next.length;
        return columns * BITS_PER_BYTE;
    };

    /** Vor dem ersten und hinter dem letzten Bit geht es nicht weiter. */
    const focusBit = (position: number, options?: FocusOptions): void => {
        const target = bits[position];
        if (target === undefined) return;
        for (const bit of bits) bit.tabIndex = bit === target ? 0 : -1;
        target.focus(options);
    };

    const createBit = (index: number, position: number): HTMLButtonElement => {
        const bit = button(
            '',
            () => {
                // Ein angeschnittenes Bit rollte sonst unter dem Finger weg.
                focusBit(position, { preventScroll: true });
                onToggle(index);
            },
            { tabindex: position === 0 ? 0 : -1, 'data-bit': index },
        );
        bit.addEventListener('keydown', (event) => {
            if (isBrowserShortcut(event)) return;
            const target = {
                ArrowLeft: position - 1,
                ArrowRight: position + 1,
                ArrowUp: position - rowLength(),
                ArrowDown: position + rowLength(),
                Home: 0,
                End: bits.length - 1,
            }[event.key];
            if (target === undefined) return;
            event.preventDefault();
            focusBit(target);
        });
        return bit;
    };

    const build = (width: number): void => {
        bits = Array.from({ length: width }, (_, position) =>
            createBit(width - 1 - position, position),
        );
        const bytes = Array.from({ length: width / BITS_PER_BYTE }, (_, byte) => {
            const start = byte * BITS_PER_BYTE;
            const top = width - 1 - start;
            return h(
                'div',
                { class: 'radix-byte' },
                h('small', { 'aria-hidden': 'true' }, String(top)),
                h('small', { 'aria-hidden': 'true' }, String(top - BITS_PER_BYTE + 1)),
                ...bits.slice(start, start + BITS_PER_BYTE),
            );
        });
        element.replaceChildren(...bytes);
    };

    return {
        element,
        show: (pattern) => {
            element.hidden = pattern === null;
            if (pattern === null) return;
            // Die Tasten bleiben stehen, damit der Fokus beim Umschalten nicht verloren geht.
            if (bits.length !== pattern.width) build(pattern.width);
            element.classList.toggle('is-signed', pattern.isSigned);
            for (const bit of bits) {
                const index = Number(bit.dataset['bit']);
                const digit = String((pattern.bits >> BigInt(index)) & 1n);
                bit.textContent = digit;
                bit.classList.toggle('is-set', digit === '1');
                bit.setAttribute('aria-label', `Bit ${index}: ${digit}`);
            }
        },
    };
}
