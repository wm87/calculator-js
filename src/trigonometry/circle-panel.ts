import { row, text, toText, type Notation } from '../core/calculus/notation.ts';
import { convertAngle, quadrantName, type AngleReport } from '../core/trigonometry/angle.ts';
import type { Analysis } from '../core/trigonometry/analysis.ts';
import { shortenAngle, shortenFunction } from '../core/trigonometry/overview.ts';
import { solutionsInTurn } from '../core/trigonometry/solutions.ts';
import { h } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { renderEmpty } from '../ui/report.ts';
import { createUnitCircle } from './unit-circle.ts';

export interface CirclePanel {
    readonly elements: readonly HTMLElement[];
    /** Ohne Winkel stehen bei leerem Feld die Beispiele da, sonst ein Hinweis. */
    readonly show: (analysis: Analysis | null, isEmpty: boolean) => void;
}

export const describePlace = ({ quadrant }: AngleReport): string =>
    quadrant === null ? 'auf einer Achse' : `${quadrantName(quadrant)}. Quadrant`;

const describeValue = (
    name: 'cos' | 'sin' | 'tan',
    { functions }: AngleReport,
): readonly HTMLElement[] => {
    const { main, approximation } = shortenFunction(functions[name]);
    const rounded = approximation === null ? [] : [h('small', {}, renderFormula(approximation))];
    return [h('dt', { class: `is-${name}` }, name), h('dd', {}, renderFormula(main), ...rounded)];
};

/** Einheitskreis mit den Werten daneben; `onTurn` meldet jeden neuen Winkel in ganzen Grad. */
export function createCirclePanel(
    examples: HTMLElement,
    onTurn: (degrees: number) => void,
    onFocus: (isFocused: boolean) => void,
): CirclePanel {
    const circle = createUnitCircle(onTurn);
    const values = h('dl', { class: 'trig-values' });
    const view = h('div', { class: 'trig-circle' }, circle.element, values);
    // Am SVG selbst machten diese Ereignisse in Chromium das ganze Bild zu einem Tabulatorhalt.
    view.addEventListener('focusin', () => {
        onFocus(true);
    });
    view.addEventListener('focusout', () => {
        onFocus(false);
    });
    const noAngle = renderEmpty('Kein Winkel für den Einheitskreis.');

    const showAngle = ({ answer, shownName, unit }: Analysis, report: AngleReport): void => {
        const written = shortenAngle(report.principal, unit);
        const place = describePlace(report);
        const lines: readonly Notation[] =
            shownName === null ? [text(place)] : [row(text('Lösung '), shownName), text(place)];
        circle.show(
            convertAngle(report.principal, unit, 'DEG').value,
            `${toText(written)}, ${place}`,
            answer === null ? [] : solutionsInTurn(answer.solution, unit),
        );
        values.replaceChildren(
            h('dt', { class: 'is-angle' }, 'φ'),
            h(
                'dd',
                {},
                renderFormula(written),
                ...lines.map((line) => h('small', {}, renderFormula(line))),
            ),
            ...describeValue('sin', report),
            ...describeValue('cos', report),
            ...describeValue('tan', report),
        );
    };

    return {
        elements: [examples, noAngle, view],
        show: (analysis, isEmpty) => {
            const report = analysis?.report ?? null;
            examples.hidden = !isEmpty;
            noAngle.hidden = report !== null || isEmpty;
            view.hidden = report === null;
            if (analysis !== null && report !== null) showAngle(analysis, report);
        },
    };
}
