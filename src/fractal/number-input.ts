import { formatFixed, type Fixed } from '../core/fractal/fixed.ts';
import { createExpressionField } from '../ui/report.ts';

/** Textfeld für eine Zahl, das auch das Tastenfeld beschreibt */
export const numberInput = (name: string, label: string): HTMLInputElement =>
    createExpressionField(label, { inputmode: 'decimal', [`data-fractal-${name}`]: true });

/** Dezimalzahl ohne Rundung, für die Eingabefelder */
export const toInput = (value: Fixed, decimals: number): string =>
    formatFixed(value, decimals).replace('-', '−');
