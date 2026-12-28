import type { CalculusReport, Fact } from '../core/calculus/reports.ts';
import { h } from '../ui/dom.ts';
import { createFormulaExport } from '../ui/formula-export.ts';
import { renderFormula } from '../ui/mathml.ts';
import { renderEmpty, renderFacts, renderSteps } from '../ui/report.ts';

/** Ergebnis, Angaben und Rechenweg eines Berichts */

const TONE_LABELS: Readonly<Record<Fact['tone'], string>> = {
    neutral: '',
    proof: 'Bewiesen: ',
    warning: 'Achtung: ',
};

/** Angaben mit ihrem Ton: Bewiesenes und Einschränkungen erkennt man auch ohne Farbe. */
function renderReportFacts(facts: readonly Fact[]): HTMLElement {
    const list = renderFacts(facts.map(({ label, content }) => [label, renderFormula(content)]));
    list.querySelectorAll('dt').forEach((term, index) => {
        const { label = '', tone = 'neutral' } = facts[index] ?? {};
        term.className = `is-${tone}`;
        const spoken = label.startsWith('Bewiesen') ? '' : TONE_LABELS[tone];
        term.prepend(h('span', { class: 'sr-only' }, spoken));
    });
    return list;
}

/** Ergebnis mit Angaben und Tasten zum Kopieren */
export function createResultRenderer(): (report: CalculusReport) => HTMLElement[] {
    const renderExport = createFormulaExport();
    return ({ result, facts }) => [
        h('div', { class: 'calculus-result' }, renderFormula(result, 'formula is-result')),
        renderReportFacts(facts),
        renderExport(result),
    ];
}

export const renderReportSteps = ({ steps }: CalculusReport): HTMLElement =>
    steps.length === 0
        ? renderEmpty('Zu diesem Ergebnis gibt es keinen Rechenweg.')
        : renderSteps(steps.map(({ rule, formula }) => [rule, renderFormula(formula)]));
