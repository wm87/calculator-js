import type { RadixFact } from '../core/radix/inspect.ts';
import { renderFacts } from '../ui/report.ts';

/** Kennwerte aus Ziffern und Bitmustern */
export const renderCodes = (facts: readonly RadixFact[]): HTMLElement =>
    renderFacts(
        facts.map(({ label, text }) => [label, text]),
        'report-facts is-code',
    );
