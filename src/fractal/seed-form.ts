import { decimalsOf } from '../core/fractal/exact-orbit.ts';
import { parseFixed } from '../core/fractal/fixed.ts';
import type { FixedPoint } from '../core/fractal/reference.ts';
import { h } from '../ui/dom.ts';
import { replaceText, setTexts } from '../ui/text-field.ts';
import { numberInput, toInput } from './number-input.ts';
import { describeInvalid, type ProblemList } from './problems.ts';

/** Eine Zahl, die noch getippt wird, ist kein Fehler: `−`, `.` oder `1e-` */
const UNFINISHED = /^\s*[+−-]?(\d*[.,]?\d*e[+−-]?|[.,]?)\s*$/i;

export interface SeedForm {
    readonly element: HTMLElement;
    /** Feld, in das das Tastenfeld schreibt */
    readonly field: () => HTMLInputElement;
    /** Zeigt eine Konstante und verwirft eigene Eingaben mit ihren Fehlern. */
    readonly fill: (seed: FixedPoint) => void;
    /** Schreibt dasselbe wie `fill` so, dass Strg+Z die eigenen Eingaben zurückholt. */
    readonly restore: (seed: FixedPoint) => void;
}

/** Felder für die Konstante c einer Julia-Menge; `onChange` meldet jeden neuen lesbaren Wert. */
export function createSeedForm(
    problems: ProblemList,
    onChange: (part: Partial<FixedPoint>) => void,
): SeedForm {
    const seedInput = (part: keyof FixedPoint, label: string): HTMLInputElement => {
        const input = numberInput(`seed-${part}`, label);
        input.addEventListener('input', () => {
            const value = parseFixed(input.value);
            const isWrong = value === null && !UNFINISHED.test(input.value);
            const text = isWrong ? describeInvalid(input, 'gültige Zahl') : '';
            problems.setInput(input, value === null, text);
            if (value !== null) onChange({ [part]: value });
        });
        input.addEventListener('focus', () => {
            active = input;
        });
        return input;
    };
    const re = seedInput('re', 'Julia-Konstante, Realteil');
    const im = seedInput('im', 'Julia-Konstante, Imaginärteil');
    let active = re;
    const textsOf = (seed: FixedPoint) => {
        const decimals = decimalsOf(seed);
        return [
            [im, toInput(seed.im, decimals)],
            [re, toInput(seed.re, decimals)],
        ] as const;
    };

    return {
        element: h(
            'div',
            { class: 'fractal-seed' },
            h('span', {}, 'c ='),
            re,
            h('span', {}, '+'),
            im,
            h('span', {}, 'i'),
        ),
        field: () => active,
        fill: (seed) => {
            for (const [input, text] of textsOf(seed)) {
                replaceText(input, text);
                problems.setInput(input, false);
            }
        },
        restore: (seed) => {
            setTexts(textsOf(seed));
            active = re;
        },
    };
}
