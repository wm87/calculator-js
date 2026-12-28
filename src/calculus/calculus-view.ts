import type { Value } from '../core/calculus/value.ts';
import { CalculatorError } from '../core/errors.ts';
import { button, h, requireElement } from '../ui/dom.ts';
import { createInsertKeys, type Insertion } from '../ui/insert-keys.ts';
import { remember } from '../ui/report.ts';
import { insertText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import { createInputFields } from './input-fields.ts';
import {
    calculate,
    describeInvalid,
    findInvalidInput,
    OPERATIONS,
    type HistoryEntry,
    type Operation,
} from './operations.ts';
import { createReportPanels } from './report-panels.ts';

const [FIRST_OPERATION] = OPERATIONS;

const UNEXPECTED = 'Diese Rechnung ist an einem unerwarteten Fehler gescheitert.';

/** Bausteine, die auf dem Tastenfeld fehlen */
const INSERTIONS: readonly Insertion[] = [
    ['sin', 'sin(', 'Sinus einfügen'],
    ['cos', 'cos(', 'Kosinus einfügen'],
    ['tan', 'tan(', 'Tangens einfügen'],
    ['eˣ', 'e^(', 'Exponentialfunktion einfügen'],
    ['|x|', '|', 'Betragsstrich einfügen'],
    ['∞', '∞', 'Unendlich einfügen'],
];

/** Tasten für Operationen und Bausteine */
function createKeys(
    run: (operation: Operation) => void,
    insert: (value: string) => void,
): HTMLElement {
    const operations = OPERATIONS.map((operation) =>
        button(
            operation.label,
            () => {
                run(operation);
            },
            {
                title: operation.title,
                'aria-label': `${operation.title}: ${operation.label}`,
                'data-calculus-operation': operation.id,
            },
        ),
    );
    const insertions = createInsertKeys('calculus', INSERTIONS, insert);
    return h(
        'div',
        { class: 'submenu-keys' },
        h('div', { role: 'group', 'aria-label': 'Operationen' }, ...operations),
        h('div', { role: 'group', 'aria-label': 'Einfügen' }, ...insertions),
    );
}

/**
 * Das ANS, mit dem gerechnet wird. Solange eine Rechnung aus dem Verlauf unverändert in den Feldern
 * steht, gilt ihr ANS; das der Sitzung bleibt unberührt und gilt danach wieder.
 */
function createAnsSource(session: ViewContext['session']) {
    let recalled: { readonly ans: Value; readonly resultCount: number } | null = null;
    return {
        recall: ({ ans }: HistoryEntry): void => {
            recalled = ans === null ? null : { ans, resultCount: session.resultCount };
        },
        forget: (): void => {
            recalled = null;
        },
        // Was inzwischen anderswo gerechnet wurde, gilt auch für eine Rechnung aus dem Verlauf.
        current: (): Value | null =>
            recalled?.resultCount === session.resultCount ? recalled.ans : session.ans,
    };
}

export function createCalculusView({ submenu, session }: ViewContext): View {
    const root = requireElement('#view7', HTMLElement);
    let history: readonly HistoryEntry[] = [];
    let last: Operation | undefined = FIRST_OPERATION;
    const ansSource = createAnsSource(session);

    const fields = createInputFields({
        onEdit: () => {
            output.showMessage('');
            ansSource.forget();
        },
        onEnter: (operation) => {
            run(operation ?? last);
        },
    });
    const output = createReportPanels({
        onExample: ({ inputs, operation }) => {
            fields.write({ ...fields.read(), ...inputs });
            run(OPERATIONS.find(({ id }) => id === operation));
            fields.focusExpression();
        },
        onRecall: (entry) => {
            fields.write(entry.inputs);
            fields.forgetEdit();
            last = entry.operation;
            ansSource.recall(entry);
            show(entry);
        },
    });

    const show = (entry: HistoryEntry | null): void => {
        fields.markInvalid(null);
        output.show(entry?.report ?? null, history);
    };

    const run = (operation: Operation | undefined): void => {
        if (operation === undefined) return;
        last = operation;
        fields.forgetEdit();
        const [ans, inputs] = [ansSource.current(), fields.read()];
        try {
            const entry = calculate(operation, inputs, ans);
            history = remember(history, entry);
            // Ein divergentes Integral oder eine senkrechte Tangente ist ein Ergebnis ohne Zahl.
            if (operation.isNumeric === true) session.ans = entry.report.value;
            show(entry);
        } catch (error) {
            if (!(error instanceof CalculatorError)) {
                // Das vorige Ergebnis sähe sonst aus wie das zur neuen Eingabe.
                show(null);
                output.showMessage(UNEXPECTED);
                throw error;
            }
            const invalid = findInvalidInput(operation, inputs, ans);
            output.showMessage(describeInvalid(invalid, session.explain(error)));
            fields.markInvalid(invalid);
        }
    };

    const clear = (): void => {
        ansSource.forget();
        show(null);
    };

    const keys = createKeys(run, (value) => {
        insertText(fields.active(), value);
    });
    requireElement('#view7 > [role="status"]', HTMLElement).before(...output.elements);
    clear();

    return {
        field: fields.active,
        // Stelle und Grenzen sind Zahlen; nur die Funktion darf ein x enthalten.
        accepts: (value) => value !== 'x' || fields.isExpressionActive(),
        activate: () => {
            submenu.replaceChildren(...fields.elements, keys);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
        },
        execute: () => {
            run(fields.intended() ?? last);
        },
        clearFields: () => {
            fields.clear();
            return true;
        },
        clear,
        reset: () => {
            fields.reset();
            history = [];
            last = FIRST_OPERATION;
            clear();
            root.scrollTop = 0;
        },
    };
}
