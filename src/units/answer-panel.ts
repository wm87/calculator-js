import { formatRational } from '../core/exact/decimal.ts';
import type { Answer } from '../core/units/answer.ts';
import { conversionFacts, conversionSteps, writeResult } from '../core/units/convert.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, h } from '../ui/dom.ts';
import { renderSteps } from '../ui/report.ts';

const equationOf = ({ question, relation, text }: Answer): string =>
    `${question} ${relation} ${text}`;

const renderConversionFacts = ({ conversion, digits }: Answer): HTMLElement[] =>
    conversionFacts(conversion, digits).flatMap(({ label, text, tone }) => [
        h(
            'dt',
            { class: `is-${tone}` },
            ...(tone === 'warning' ? [h('span', { class: 'sr-only' }, 'Hinweis: ')] : []),
            label,
        ),
        h('dd', {}, text),
    ]);

export const renderConversionSteps = ({ conversion }: Answer): HTMLElement =>
    renderSteps(
        conversionSteps(conversion).map(({ rule, lines }) => [
            rule,
            ...lines.map((line) => h('div', {}, line)),
        ]),
    );

export interface AnswerPanel {
    readonly element: HTMLElement;
    readonly show: (shown: Answer | null) => void;
}

/** Ergebnis mit Kennwerten und den Tasten zum Kopieren */
export function createAnswerPanel(): AnswerPanel {
    let current: Answer | null = null;
    const clipboard = createClipboard();
    const question = h('span', { class: 'conv-question' });
    const output = h('span', { class: 'conv-output', 'data-conv-output': true });
    const facts = h('dl', { class: 'report-facts' });
    const copy = (label: string, title: string, write: (answer: Answer) => string) =>
        button(
            label,
            () => {
                if (current !== null) void clipboard.copy(write(current));
            },
            { title },
        );
    const element = h(
        'div',
        { class: 'conv-answer' },
        // Vorgelesen wird die ganze Gleichung, sonst fehlte das ≈ vor gerundeten Werten.
        h('output', { class: 'conv-result' }, question, ' ', output),
        facts,
        h(
            'div',
            { class: 'report-export', role: 'group', 'aria-label': 'Ergebnis weitergeben' },
            copy('Zahl kopieren', 'Nur die Zahl kopieren', ({ conversion, digits }) =>
                writeResult(conversion, digits, formatRational),
            ),
            copy('Gleichung kopieren', 'Mit Einheiten kopieren', equationOf),
            clipboard.feedback,
        ),
    );
    return {
        element,
        show: (shown) => {
            current = shown;
            element.hidden = shown === null;
            output.textContent = shown?.text ?? '–';
            if (shown === null) return;
            question.textContent = `${shown.question} ${shown.relation}`;
            facts.replaceChildren(...renderConversionFacts(shown));
        },
    };
}
