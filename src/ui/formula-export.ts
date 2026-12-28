import { toLatex, toText, type Notation } from '../core/calculus/notation.ts';
import { createClipboard } from './clipboard.ts';
import { button, h } from './dom.ts';

/** Tasten, die eine Formel als Text und als LaTeX in die Zwischenablage legen */
export function createFormulaExport(): (formula: Notation) => HTMLElement {
    const clipboard = createClipboard();
    const key = (label: string, write: () => string): HTMLButtonElement =>
        button(label, () => void clipboard.copy(write()), { title: `Als ${label} kopieren` });
    return (formula) =>
        h(
            'div',
            { class: 'report-export', role: 'group', 'aria-label': 'Ergebnis weitergeben' },
            key('Text', () => toText(formula)),
            key('LaTeX', () => toLatex(formula)),
            clipboard.feedback,
        );
}
