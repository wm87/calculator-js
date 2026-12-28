import type { InputBase } from '../core/radix/bases.ts';
import {
    explainConversion,
    explainRounding,
    type DerivationTable,
} from '../core/radix/derivation.ts';
import { roundForDisplay } from '../core/radix/inspect.ts';
import { h } from '../ui/dom.ts';
import { renderEmpty } from '../ui/report.ts';
import type { Shown } from './number-panel.ts';

const renderTable = ({ title, rows, result }: DerivationTable): HTMLElement =>
    h(
        'section',
        { class: 'radix-steps' },
        h('h2', {}, title),
        h('ol', {}, ...rows.map((row) => h('li', {}, row))),
        h('p', {}, result),
    );

/** Reiter „Rechenweg“ */
export function renderConversion(shown: Shown | null, base: InputBase): HTMLElement[] {
    if (shown === null) return [renderEmpty('Noch kein Rechenweg.')];
    const { answer, format, pattern } = shown;
    const value = roundForDisplay(answer);
    return [
        ...(answer.error === null ? [] : [explainRounding(value)]),
        ...explainConversion(value, base, format, pattern),
    ].map(renderTable);
}
