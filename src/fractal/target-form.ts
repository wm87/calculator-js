import { parseDecimal, parseFixed, toDouble, type Fixed } from '../core/fractal/fixed.ts';
import type { FractalName } from '../core/fractal/kinds.ts';
import type { FixedPoint } from '../core/fractal/reference.ts';
import {
    createRegion,
    decimalsFor,
    magnification,
    spanOf,
    writeZoom,
    type Region,
} from '../core/fractal/region.ts';
import { button, h } from '../ui/dom.ts';
import { focusField, replaceText, setTexts } from '../ui/text-field.ts';
import { numberInput, toInput } from './number-input.ts';
import { describeInvalid, describeLimit, type ProblemList } from './problems.ts';

export interface TargetForm {
    readonly element: HTMLElement;
    /** Feld, in das das Tastenfeld schreibt */
    readonly field: () => HTMLInputElement;
    /** Zeigt Mitte und Vergrößerung des Bildes und verwirft eigene Eingaben mit ihren Fehlern. */
    readonly fill: (region: Region, zoom: number) => void;
    /** Schreibt dasselbe wie `fill` so, dass Strg+Z die eigenen Eingaben zurückholt. */
    readonly restore: (region: Region, zoom: number) => void;
    /** Wie `fill`, lässt aber eigene Eingaben stehen. */
    readonly refresh: (region: Region, zoom: number) => void;
    /** Prüft die Felder und fährt hin; sonst wird jedes falsche erklärt und das erste aktiv. */
    readonly submit: () => void;
}

/** Felder für Mittelpunkt und Vergrößerung im Reiter „Daten“ */
export function createTargetForm(
    problems: ProblemList,
    fractal: () => FractalName,
    onSubmit: (target: Region) => void,
): TargetForm {
    const re = numberInput('target-re', 'Mittelpunkt, Realteil');
    const im = numberInput('target-im', 'Mittelpunkt, Imaginärteil');
    const zoom = numberInput('target-zoom', 'Vergrößerung');
    const inputs = [re, im, zoom];
    let active = re;
    let isEdited = false;

    /** Der Ausschnitt lässt sich nicht beliebig wählen; wohin er stattdessen geriete, sagt das Feld. */
    const readCoordinate = (input: HTMLInputElement, part: keyof FixedPoint): Fixed | null => {
        const value = parseFixed(input.value);
        let text = value === null ? describeInvalid(input, 'gültige Zahl') : '';
        if (value !== null) {
            const reached = createRegion({ re: 0n, im: 0n, [part]: value }, 1)[part];
            const limit = String(toDouble(reached)).replace('-', '−');
            if (reached !== value) text = describeLimit(input, value > reached, limit);
        }
        problems.setInput(input, text !== '', text);
        return text === '' ? value : null;
    };
    const readSpan = (): number | null => {
        const factor = parseDecimal(zoom.value);
        const isPositive = factor !== null && factor > 0;
        const wanted = spanOf(fractal(), factor ?? 1);
        const region = createRegion({ re: 0n, im: 0n }, wanted);
        let text = isPositive ? '' : describeInvalid(zoom, 'positive Zahl');
        if (isPositive && region.span !== wanted) {
            // Die Grenze selbst schreiben Feld und Meldung gerundet, also oft knapp jenseits von ihr.
            const reached = writeZoom(magnification(fractal(), region));
            if (reached !== writeZoom(factor)) text = describeLimit(zoom, factor > 1, reached);
        }
        problems.setInput(zoom, text !== '', text);
        return text === '' ? region.span : null;
    };

    const textsOf = (region: Region, factor: number) => {
        const decimals = decimalsFor(region.span);
        return [
            [zoom, String(Number(factor.toPrecision(4))).replace('e+', 'E')],
            [im, toInput(region.im, decimals)],
            [re, toInput(region.re, decimals)],
        ] as const;
    };
    const fill = (region: Region, factor: number): void => {
        for (const [input, text] of textsOf(region, factor)) replaceText(input, text);
        isEdited = false;
        for (const input of inputs) problems.setInput(input, false);
    };
    const submit = (): void => {
        const [x, y, span] = [readCoordinate(re, 're'), readCoordinate(im, 'im'), readSpan()];
        if (x !== null && y !== null && span !== null) {
            isEdited = false;
            onSubmit(createRegion({ re: x, im: y }, span));
            return;
        }
        active = inputs.find((input) => input.hasAttribute('aria-invalid')) ?? active;
        focusField(active);
    };

    for (const input of inputs) {
        input.addEventListener('focus', () => {
            active = input;
        });
        input.addEventListener('input', () => {
            isEdited = true;
            problems.setInput(input, false);
        });
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.isComposing) submit();
        });
    }

    return {
        element: h(
            'div',
            { class: 'fractal-target' },
            h('label', {}, 'Re', re),
            h('label', {}, 'Im', im),
            h('label', {}, 'Zoom', zoom),
            button('Hinfahren', submit, { 'data-fractal-go': true }),
        ),
        field: () => active,
        fill,
        restore: (region, factor) => {
            setTexts(textsOf(region, factor));
            active = re;
        },
        refresh: (region, factor) => {
            if (!isEdited) fill(region, factor);
        },
        submit,
    };
}
