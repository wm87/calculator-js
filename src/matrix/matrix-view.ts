import { CalculatorError } from '../core/errors.ts';
import { ANGLE_UNITS, type AngleUnit } from '../core/expression/evaluator.ts';
import { evaluate, parseEntry, type Scope } from '../core/matrix/evaluate.ts';
import type { Matrix } from '../core/matrix/field.ts';
import { MATRIX_NAMES, type MatrixName } from '../core/matrix/syntax.ts';
import { button, h, requireElement, setFlag } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import {
    createReportMessage,
    createTabbedReport,
    remember,
    type MessageTone,
    type ReportTab,
} from '../ui/report.ts';
import { focusField } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import { MatrixAns } from './ans.ts';
import type { Texts } from './content.ts';
import {
    changedMatrices,
    describeAns,
    headingOf,
    titleOf,
    usesAns,
    type HistoryEntry,
    type Inputs,
} from './entry.ts';
import { createExpressionInput } from './expression.ts';
import { createOperationKeys } from './operations.ts';
import { createResultView } from './result-view.ts';
import { MatrixSheet, type SheetHandlers } from './sheet.ts';
import { requestedStep } from './undo.ts';

type TabName = MatrixName | 'result';

const [FIRST_NAME, ...OTHER_NAMES] = MATRIX_NAMES;
const sheetTab = (name: MatrixName): ReportTab<TabName> => ({
    name,
    label: name,
    className: 'report-panel',
});
const EMPTY_EXPRESSION = 'Bitte einen Ausdruck eingeben, z. B. 2A + B⁻¹.';
const MESSAGE_ID = 'matrix-message';
/** Zeichen des Tastenfelds, die nur in Zellen erlaubt sind; x gibt es auch dort nicht. */
const CELL_KEYS: ReadonlySet<string> = new Set(['log(', 'ln(']);

export function createMatrixView({ submenu, session }: ViewContext): View {
    const root = requireElement('#view1', HTMLElement);
    const ans = new MatrixAns(session);
    let activeName: MatrixName = FIRST_NAME;
    let isExpressionActive = false;
    let history: readonly HistoryEntry[] = [];

    // --- Meldungen ---

    const message = createReportMessage('alert', { id: MESSAGE_ID });
    const announcement = h('p', { class: 'sr-only', role: 'status' });

    /**
     * Zeigt eine Meldung und kennzeichnet den Ausdruck, wenn sie von ihm handelt. Ein leerer Text
     * nimmt beides zurück.
     */
    const showMessage = (text: string, tone: MessageTone = 'error', isAboutExpression = false) => {
        setFlag(expression.field, 'aria-invalid', isAboutExpression);
        if (isAboutExpression) expression.field.setAttribute('aria-describedby', MESSAGE_ID);
        else expression.field.removeAttribute('aria-describedby');
        message.show(text, tone);
    };
    const clearMessage = (): void => {
        showMessage('');
    };
    /** Welches ANS gilt, sieht man einem Ausdruck aus dem Verlauf nicht an. */
    const hintAtAns = (): void => {
        const recalled = expression.recalledAns();
        const hint = recalled === null ? '' : `${recalled.text} wie in der früheren Rechnung`;
        // Unverändert würde der Hinweis sonst mit jedem Tastendruck noch einmal vorgelesen.
        if (hint === '' || message.element.textContent !== hint) showMessage(hint, 'info');
    };

    // --- Winkelmaß ---

    const unitKeys: HTMLButtonElement[] = [];
    /** Winkelmaß, zu dem Tasten und Prüfung der Zellen gehören; STD und TRIG ändern es auch. */
    let shownUnit: AngleUnit | null = null;
    const setUnit = (unit: AngleUnit): void => {
        session.angleUnit = unit;
        shownUnit = unit;
        for (const key of unitKeys) {
            key.textContent = unit;
            key.setAttribute('aria-label', `Winkelmaß umschalten: ${unit}`);
        }
        for (const sheet of Object.values(sheets)) sheet.validate();
        clearMessage();
    };
    /** STD, TRIG und MAT teilen sich das Winkelmaß; jedes Blatt zeigt es und schaltet es um. */
    const createUnitKey = (): HTMLButtonElement => {
        const key = button(
            '',
            () => {
                const next = ANGLE_UNITS.indexOf(session.angleUnit) + 1;
                setUnit(ANGLE_UNITS[next % ANGLE_UNITS.length] ?? 'DEG');
            },
            {
                title: 'Winkel in Zellen wie sin(30) in Grad, Bogenmaß oder Gon',
                'data-matrix-angle': true,
            },
        );
        unitKeys.push(key);
        return key;
    };

    // --- Eingaben ---

    const expression = createExpressionInput({
        history: () => history,
        onSubmit: (source) => {
            compute(source);
        },
        onChange: hintAtAns,
    });

    const createSheet = (name: MatrixName): MatrixSheet => {
        const handlers: SheetHandlers = {
            parse: (source) => parseEntry(source, session.angleUnit),
            // Eine Meldung gilt nur für den Inhalt, zu dem sie erschienen ist.
            onChange: clearMessage,
            onResize: () => {
                labelTabs();
            },
            onFocus: () => {
                isExpressionActive = false;
            },
            onMessage: (text) => {
                showMessage(text);
            },
            onRestore: (direction) => {
                const outcome = direction === 'undo' ? 'zurückgenommen' : 'wiederholt';
                announcement.textContent = `Änderung an ${name} ${outcome}`;
            },
        };
        return new MatrixSheet(name, handlers, createUnitKey());
    };
    const sheets = Object.fromEntries(
        MATRIX_NAMES.map((name) => [name, createSheet(name)]),
    ) as Record<MatrixName, MatrixSheet>;
    const inputs = (): Inputs => ({
        unit: session.angleUnit,
        textsOf: (name) => sheets[name].texts,
    });

    const operations = createOperationKeys((source) => {
        expression.show(source);
        compute(source);
    });

    // --- Reiter ---

    const { panels, select, selected, tablist, tabs } = createTabbedReport<TabName>(
        'matrix',
        'Matrizen und Ergebnis',
        [sheetTab(FIRST_NAME), ...OTHER_NAMES.map(sheetTab), { name: 'result', label: 'Ergebnis' }],
        (name) => {
            clearMessage();
            isExpressionActive = name === 'result';
            if (name === 'result') result.refresh();
            else {
                activeName = name;
                operations.label(name);
            }
        },
    );
    for (const name of MATRIX_NAMES) panels[name].append(...sheets[name].elements);
    const labelTabs = (): void => {
        for (const name of MATRIX_NAMES) {
            tabs[name].replaceChildren(name, h('small', {}, sheets[name].size));
        }
    };

    // --- Rechnen ---

    /** Liest eine Matrix. Eine fehlerhafte Zelle soll zu sehen sein, bevor die Meldung erscheint. */
    const readMatrix = (name: MatrixName): Matrix => {
        try {
            return sheets[name].read();
        } catch (error) {
            select(name);
            sheets[name].focusCell();
            throw error;
        }
    };

    const calculate = (source: string): HistoryEntry => {
        const matrices = new Map<MatrixName, Texts>();
        const recalled = expression.recalledAns();
        const known = recalled?.value ?? ans.value;
        const scope: Scope = {
            ans: known,
            matrix: (name) => {
                matrices.set(name, sheets[name].texts);
                return readMatrix(name);
            },
        };
        const report = evaluate(source, scope);
        const usesAngle = [...matrices.keys()].some((name) => sheets[name].usesAngle);
        return {
            source,
            report,
            matrices,
            unit: usesAngle ? session.angleUnit : null,
            ans: known === null || !usesAns(report) ? null : (recalled ?? describeAns(known)),
        };
    };

    const compute = (source: string): void => {
        if (source.trim() === '') {
            showMessage(EMPTY_EXPRESSION, 'error', true);
            return;
        }
        try {
            const entry = calculate(source);
            expression.release();
            history = remember(history, entry);
            ans.save(entry.report.value);
            show(entry, headingOf(entry));
        } catch (error) {
            // Fehler dieser Art stammen aus einer Zelle; sie ist dann schon gekennzeichnet.
            const isInCell = error instanceof CalculatorError && error.code === 'input';
            showMessage(session.explain(error), 'error', !isInCell);
        }
    };

    // --- Ergebnis ---

    const show = (entry: HistoryEntry, heading: string): void => {
        result.show(entry);
        select('result');
        announcement.textContent = `${heading}: ${result.summarize(entry)}`;
    };

    const result = createResultView(panels.result, {
        history: () => history,
        inputs,
        onStore: (name, rows) => {
            keepFocus(
                () => {
                    sheets[name].write(rows);
                    select(name);
                },
                () => tabs[name],
            );
            announcement.textContent = `In ${name} gespeichert`;
        },
        onChoose: (entry) => {
            keepFocus(
                () => {
                    show(entry, titleOf(entry, inputs()));
                    expression.show(entry.source, entry.ans);
                },
                () => panels.result,
            );
        },
        onRestore: (entry) => {
            keepFocus(
                () => {
                    for (const [name, texts] of changedMatrices(entry, inputs())) {
                        sheets[name].replace(texts);
                    }
                    if (entry.unit !== null) setUnit(entry.unit);
                    result.refresh();
                },
                () => panels.result,
            );
            announcement.textContent = 'Damalige Eingaben eingesetzt';
        },
    });

    /** Verwirft das Ergebnis; unsichtbar bliebe es sonst für den Lesecursor stehen. */
    const discardResult = (): void => {
        result.show(null);
        announcement.textContent = '';
        if (selected() === 'result') select(activeName);
        else clearMessage();
    };

    // --- Aufbau ---

    requireElement('#view1 > [role="status"]', HTMLElement).before(
        tablist,
        message.element,
        ...Object.values(panels),
        announcement,
    );
    const nameKeys = [...MATRIX_NAMES, 'E'].map((name) =>
        button(
            name,
            () => {
                isExpressionActive = true;
                expression.insert(name);
            },
            {
                class: 'matrix-name-key',
                title: name === 'E' ? 'Einheitsmatrix einfügen' : `Matrix ${name} einfügen`,
            },
        ),
    );
    const controls = [
        h('div', { class: 'matrix-expression' }, expression.field, ...nameKeys),
        operations.element,
    ];

    expression.field.addEventListener('focus', () => {
        isExpressionActive = true;
        for (const sheet of Object.values(sheets)) sheet.forgetBrowserHistory();
    });
    /** Strg+Z wirkt auf das offene Blatt, auch wenn gerade eine Taste oder nichts den Fokus hat. */
    const handleUndo = (event: InputEvent | KeyboardEvent): void => {
        const direction = requestedStep(event);
        const { target } = event;
        const isHere =
            target === document.body || (target instanceof Node && root.contains(target));
        if (direction === null || root.hidden || !isHere || selected() === 'result') return;
        event.preventDefault();
        sheets[activeName][direction]();
    };
    window.addEventListener('keydown', handleUndo);
    window.addEventListener('beforeinput', handleUndo);

    labelTabs();
    operations.label(activeName);
    result.show(null);

    return {
        field: () => (isExpressionActive ? expression.field : sheets[activeName].cell),
        accepts: (value) => {
            if (value === 'x') return false;
            if (isExpressionActive) return !CELL_KEYS.has(value);
            return value !== 'Ans' || ans.scalar !== null;
        },
        handleKey: () => {
            (isExpressionActive ? expression : sheets[activeName]).beforeKey();
            return false;
        },
        translateKey: (value) => {
            const isForCell = value === 'Ans' && !isExpressionActive;
            return (isForCell ? ans.writeInto(sheets[activeName].cell) : null) ?? value;
        },
        activate: () => {
            if (session.angleUnit !== shownUnit) setUnit(session.angleUnit);
            result.refresh();
            submenu.replaceChildren(...controls);
            submenu.classList.add('matrix-submenu');
            submenu.hidden = false;
        },
        // Beim Ausfüllen einer Matrix führt „=“ zur nächsten Zelle, sonst wird gerechnet.
        execute: () => {
            if (isExpressionActive) compute(expression.field.value);
            else sheets[activeName].advance();
        },
        /**
         * Leert den Ausdruck und, wenn sie an der Reihe ist, die Zelle. Die übrigen Einträge bleiben:
         * A bis D sind gespeicherte Werte wie die Variablen in STD.
         */
        clearFields: () => {
            const wasExpressionActive = isExpressionActive;
            const cleared = expression.clear();
            if (wasExpressionActive) focusField(expression.field);
            else sheets[activeName].clearCell(cleared);
            return true;
        },
        clear: () => {
            const wasExpressionActive = isExpressionActive;
            discardResult();
            // Dabei öffnet sich womöglich ein Blatt; die nächste Ziffer gehört trotzdem in das Feld,
            // das AC gerade geleert hat.
            isExpressionActive = wasExpressionActive;
        },
        reset: () => {
            for (const sheet of Object.values(sheets)) sheet.reset();
            history = [];
            ans.reset();
            expression.show('');
            result.reset();
            announcement.textContent = '';
            select(FIRST_NAME);
            root.scrollTop = 0;
        },
    };
}
