import { toUserMessage } from '../core/errors.ts';
import {
    formatInteger,
    NUMBER_BASES,
    NUMBER_BASE_NAMES,
    parseInteger,
    type NumberBase,
} from '../core/number-base.ts';
import { button, h, requireElement } from '../ui/dom.ts';
import { setText } from '../ui/text-field.ts';
import type { View, ViewContext } from './view.ts';

export function createNumberBaseView({ display, submenu }: ViewContext): View {
    const root = requireElement('#view2', HTMLElement);
    let base: NumberBase = 'DEC';

    const outputs = new Map(
        NUMBER_BASE_NAMES.map((name) => [name, h('div', { 'data-base-out': name }, '–')]),
    );
    const status = h('div', { class: 'base-status', 'data-base-status': true, role: 'status' });
    root.replaceChildren(
        h(
            'div',
            { class: 'base-grid', 'data-base-converter': true },
            ...Array.from(outputs, ([name, output]) =>
                h('div', { class: 'base-card' }, h('strong', {}, name), output),
            ),
            status,
        ),
    );

    const show = (value: bigint | null, message: string): void => {
        for (const [name, output] of outputs) {
            output.textContent = value === null ? '–' : formatInteger(value, name);
        }
        status.textContent = message;
    };

    const convert = (): bigint | null => {
        try {
            const value = parseInteger(display.value, base);
            show(
                value,
                value === null
                    ? `Aktive Basis: ${NUMBER_BASES[base].label}`
                    : `Eingabe (${base}) umgerechnet.`,
            );
            return value;
        } catch (error) {
            show(null, toUserMessage(error));
            return null;
        }
    };

    const buttons = NUMBER_BASE_NAMES.map((name) =>
        button(
            name,
            () => {
                const value = convert();
                base = name;
                updateButtons();
                if (value === null) convert();
                else setText(display, formatInteger(value, base));
                display.focus();
            },
            { class: 'sub-btn', 'data-base-mode': name },
        ),
    );

    const updateButtons = (): void => {
        for (const element of buttons) {
            element.setAttribute('aria-pressed', String(element.dataset['baseMode'] === base));
        }
    };

    display.addEventListener('input', () => {
        if (!root.hidden) convert();
    });

    return {
        field: () => display,
        activate: () => {
            submenu.replaceChildren(...buttons);
            submenu.hidden = false;
            updateButtons();
            convert();
        },
        execute: () => {
            const value = convert();
            if (value !== null) setText(display, formatInteger(value, base));
        },
        clear: () => {
            convert();
        },
        reset: () => {
            base = 'DEC';
        },
    };
}
