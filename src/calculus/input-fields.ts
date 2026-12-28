import { h, setFlag } from '../ui/dom.ts';
import { createExpressionField } from '../ui/report.ts';
import { focusField, replaceText, setTexts } from '../ui/text-field.ts';
import { DEFAULTS, OPERATIONS, type InputName, type Inputs, type Operation } from './operations.ts';

/** Die vier Felder von ANA: Funktionsterm, Stelle und Grenzen */
export interface InputFields {
    readonly elements: readonly HTMLElement[];
    readonly read: () => Inputs;
    /** Ersetzt den Text ohne Schritt für Strg+Z, etwa durch ein Beispiel. */
    readonly write: (inputs: Inputs) => void;
    /** Setzt den Text auf den Anfang zurück; das macht Strg+Z auf Wunsch rückgängig. */
    readonly clear: () => void;
    /** Feld, in das Tastenfeld und Bausteine schreiben */
    readonly active: () => HTMLInputElement;
    readonly isExpressionActive: () => boolean;
    readonly focusExpression: () => void;
    /** Rechnung, die zum zuletzt bearbeiteten Feld gehört, solange keine andere gelaufen ist */
    readonly intended: () => Operation | undefined;
    /** Vergisst das zuletzt bearbeitete Feld; danach wiederholt `=` die letzte Rechnung. */
    readonly forgetEdit: () => void;
    /** Einschaltzustand; anders als `clear` lässt er sich nicht zurücknehmen. */
    readonly reset: () => void;
    /** Kennzeichnet ein fehlerhaftes Feld und wechselt dorthin; `null` nimmt das zurück. */
    readonly markInvalid: (name: InputName | null) => void;
}

interface Events {
    readonly onEdit: () => void;
    readonly onEnter: (operation: Operation | undefined) => void;
}

/** In den Feldern für Stelle und Grenzen meinen Enter und = die Rechnung, die sie braucht. */
const operationFor = (name: InputName): Operation | undefined =>
    name === 'expression' ? undefined : OPERATIONS.find(({ fields }) => fields.includes(name));

type Fields = Readonly<Record<InputName, HTMLInputElement>>;

function createFields(): Fields {
    const createField = (name: InputName, label: string): HTMLInputElement =>
        createExpressionField(label, { value: DEFAULTS[name], [`data-calculus-${name}`]: true });
    const fields = {
        expression: createField('expression', 'Funktionsterm f(x)'),
        position: createField('position', 'Stelle x₀ der Tangente'),
        from: createField('from', 'Untere Grenze a'),
        to: createField('to', 'Obere Grenze b'),
    };
    fields.expression.placeholder = 'z. B. x²·sin(x)';
    return fields;
}

const arrange = ({ expression, position, from, to }: Fields): readonly HTMLElement[] => [
    h(
        'label',
        { class: 'calculus-term' },
        h('span', { 'aria-hidden': 'true' }, 'f(x) ='),
        expression,
    ),
    h(
        'div',
        { class: 'calculus-bounds' },
        h('label', {}, 'x₀', position),
        h('label', {}, 'a', from),
        h('label', {}, 'b', to),
    ),
];

export function createInputFields({ onEdit, onEnter }: Events): InputFields {
    const fields = createFields();
    const { expression, position, from, to } = fields;
    const names: readonly InputName[] = ['expression', 'position', 'from', 'to'];
    let active = expression;
    let intended: Operation | undefined;

    const markInvalid = (name: InputName | null): void => {
        for (const each of names) setFlag(fields[each], 'aria-invalid', each === name);
        if (name === null) return;
        // Auf Telefonen bekommt es keinen Fokus; das Tastenfeld soll trotzdem dorthin schreiben.
        active = fields[name];
        focusField(active);
    };

    for (const name of names) {
        const field = fields[name];
        const noteEdit = (): void => {
            intended = operationFor(name);
        };
        field.addEventListener('focus', () => {
            active = field;
            noteEdit();
        });
        field.addEventListener('input', () => {
            markInvalid(null);
            noteEdit();
            onEdit();
        });
        field.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.isComposing) onEnter(operationFor(name));
        });
    }

    const startOver = (): void => {
        active = expression;
        intended = undefined;
    };
    const write = (inputs: Inputs): void => {
        for (const name of names) replaceText(fields[name], inputs[name]);
        markInvalid(null);
    };

    return {
        elements: arrange(fields),
        read: () => ({
            expression: expression.value,
            position: position.value,
            from: from.value,
            to: to.value,
        }),
        write,
        clear: () => {
            setTexts([
                [to, DEFAULTS.to],
                [from, DEFAULTS.from],
                [position, DEFAULTS.position],
                [expression, DEFAULTS.expression],
            ]);
            startOver();
        },
        active: () => active,
        isExpressionActive: () => active === expression,
        focusExpression: () => {
            active = expression;
            focusField(expression);
        },
        intended: () => intended,
        forgetEdit: () => {
            intended = undefined;
        },
        reset: () => {
            write(DEFAULTS);
            startOver();
        },
        markInvalid,
    };
}
