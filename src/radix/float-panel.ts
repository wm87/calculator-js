import { CalculatorError, toUserMessage } from '../core/errors.ts';
import type { Answer } from '../core/radix/answer.ts';
import {
    decodeFloat,
    describeFloat,
    encodeFloat,
    FLOAT_FORMATS,
    widthOf,
    type FloatFormat,
    type FloatNumber,
} from '../core/radix/float.ts';
import { add, negate } from '../core/exact/rational.ts';
import { groupDigits } from '../core/radix/positional.ts';
import { h } from '../ui/dom.ts';
import { renderEmpty } from '../ui/report.ts';
import { renderCodes } from './codes.ts';

const DEFAULT_FORMAT = 'binary64';

export interface FloatPanel {
    readonly show: (answer: Answer | null) => void;
    /** Stellt auf „Wert speichern“ um, auch wenn zuletzt Bits gedeutet wurden. */
    readonly chooseEncoding: () => void;
    readonly reset: () => void;
}

function renderFields({ bits, format }: FloatNumber): HTMLElement {
    const { exponentBits, fractionBits } = format;
    const digits = bits.toString(2).padStart(widthOf(format), '0');
    const fields = [
        ['Vorzeichen', 'sign', digits.slice(0, 1)],
        [`Exponent (${exponentBits})`, 'exponent', digits.slice(1, 1 + exponentBits)],
        [`Mantisse (${fractionBits})`, 'fraction', groupDigits(digits.slice(1 + exponentBits), 4)],
    ] as const;
    return h(
        'div',
        { class: 'radix-fields' },
        ...fields.map(([label, name, content]) =>
            h('div', { class: `is-${name}` }, h('small', {}, label), h('code', {}, content)),
        ),
    );
}

/** Speichert einen Wert. Ist er nur gerundet bekannt, müssen beide Ränder dasselbe Muster ergeben. */
function encode({ value, error }: Answer, format: FloatFormat): readonly HTMLElement[] {
    if (error === null) {
        const number = encodeFloat(value, format);
        return [renderFields(number), renderCodes(describeFloat(number, value))];
    }
    const number = encodeFloat(add(value, error), format);
    if (number.bits !== encodeFloat(add(value, negate(error)), format).bits) {
        const message = `Für ${format.label} ist der gerundete Wert nicht genau genug bekannt`;
        throw new CalculatorError('undecided', message);
    }
    // Wie weit die gespeicherte Zahl danebenliegt, weiß nur, wer den Wert genau kennt.
    return [renderFields(number), renderCodes(describeFloat(number, null))];
}

/** Deutet eine ganze Zahl als Bitmuster, auch eine negative im Zweierkomplement. */
function decode({ value, error }: Answer, format: FloatFormat): readonly HTMLElement[] {
    const width = widthOf(format);
    const bits = BigInt.asUintN(width, value.n);
    const isInRange = bits === value.n || BigInt.asIntN(width, bits) === value.n;
    if (error !== null || value.d !== 1n || !isInRange) {
        throw new CalculatorError('domain', `Kein Bitmuster mit ${width} Bit`);
    }
    const number = decodeFloat(bits, format);
    return [renderFields(number), renderCodes(describeFloat(number, null))];
}

/** Reiter „IEEE 754“ */
export function createFloatPanel(panel: HTMLElement): FloatPanel {
    const formats = h(
        'select',
        { 'data-radix-float': true },
        ...FLOAT_FORMATS.map(({ id, label }) => h('option', { value: id }, label)),
    );
    const reading = h(
        'select',
        { 'data-radix-reading': true },
        h('option', { value: 'encode' }, 'Wert speichern'),
        h('option', { value: 'decode' }, 'Bits deuten'),
    );
    const result = h('div', { class: 'radix-float' });
    let current: Answer | null = null;

    const render = (): void => {
        const format = FLOAT_FORMATS.find(({ id }) => id === formats.value);
        if (current === null || format === undefined) {
            result.replaceChildren(renderEmpty('Noch keine Zahl.'));
            return;
        }
        try {
            const read = reading.value === 'encode' ? encode : decode;
            result.replaceChildren(...read(current, format));
        } catch (error) {
            result.replaceChildren(renderEmpty(toUserMessage(error)));
        }
    };
    const chooseEncoding = (): void => {
        reading.value = 'encode';
    };
    const reset = (): void => {
        formats.value = DEFAULT_FORMAT;
        chooseEncoding();
    };
    reset();

    formats.addEventListener('change', render);
    reading.addEventListener('change', render);
    panel.append(
        h(
            'div',
            { class: 'radix-float-options' },
            h('label', {}, 'Format', formats),
            h('label', {}, 'Eingabe', reading),
        ),
        result,
    );
    return {
        show: (answer) => {
            current = answer;
            render();
        },
        chooseEncoding,
        reset,
    };
}
