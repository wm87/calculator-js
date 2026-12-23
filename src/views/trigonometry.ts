import { CalculatorError, toUserMessage } from '../core/errors.ts';
import { evaluate, type AngleUnit } from '../core/expression/evaluator.ts';
import { formatNumber } from '../core/number-format.ts';
import { button, h, requireElement } from '../ui/dom.ts';
import { insertText, setText } from '../ui/text-field.ts';
import type { View, ViewContext } from './view.ts';

const ANGLE_UNITS: readonly AngleUnit[] = ['DEG', 'RAD'];
const FUNCTIONS = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh'] as const;

export function createTrigonometryView({ display, submenu, session }: ViewContext): View {
    const root = requireElement('#view4', HTMLElement);

    const unitBadge = h('strong', { 'data-trig-unit-badge': true });
    const expression = h('div', { class: 'trig-expression', 'data-trig-expr': true });
    const result = h('div', { class: 'trig-result', 'data-trig-result': true, role: 'status' });
    root.replaceChildren(
        h(
            'div',
            { class: 'trig-panel', 'data-trig-panel': true },
            h('div', { class: 'trig-panel-header' }, h('span', {}, 'Winkelmodus'), unitBadge),
            expression,
            result,
        ),
    );

    const showResult = (text: string, isError = false): void => {
        result.textContent = text;
        result.classList.toggle('is-error', isError);
    };

    const refresh = (): void => {
        const { angleUnit } = session;
        const input = display.value.trim();
        unitBadge.textContent = angleUnit;
        for (const element of unitButtons) {
            element.setAttribute('aria-pressed', String(element.dataset['trigUnit'] === angleUnit));
        }
        expression.textContent = input === '' ? `Modus: ${angleUnit}` : `${input} (${angleUnit})`;
        if (input === '') {
            showResult('Bereit für Eingabe');
            return;
        }
        try {
            showResult(`= ${formatNumber(evaluate(input, session))}`);
        } catch (error) {
            // Während des Tippens ist ein unfertiger Ausdruck normal und kein Fehler.
            const isIncomplete = error instanceof CalculatorError && error.code === 'incomplete';
            showResult(toUserMessage(error), !isIncomplete);
        }
    };

    const unitButtons = ANGLE_UNITS.map((unit) =>
        button(
            unit,
            () => {
                session.angleUnit = unit;
                refresh();
                display.focus();
            },
            { class: 'sub-btn', 'data-trig-unit': unit },
        ),
    );
    const functionButtons = FUNCTIONS.map((name) =>
        button(
            `${name}(`,
            () => {
                insertText(display, `${name}(`);
            },
            { class: 'sub-btn', 'data-value': `${name}(` },
        ),
    );

    display.addEventListener('input', () => {
        if (!root.hidden) refresh();
    });

    return {
        field: () => display,
        activate: () => {
            submenu.replaceChildren(...unitButtons, ...functionButtons);
            submenu.hidden = false;
            refresh();
        },
        execute: () => {
            const input = display.value.trim();
            if (input === '') return;
            try {
                const value = formatNumber(evaluate(input, session));
                setText(display, value);
                expression.textContent = `${input} (${session.angleUnit})`;
                showResult(`= ${value}`);
            } catch (error) {
                showResult(toUserMessage(error), true);
            }
        },
        clear: refresh,
        reset: () => {
            session.angleUnit = 'DEG';
        },
    };
}
