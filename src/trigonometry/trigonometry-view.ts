import {
    operator,
    row,
    subscript,
    symbol,
    text,
    toText,
    type Notation,
} from '../core/calculus/notation.ts';
import type { Value } from '../core/calculus/value.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import { ANGLE_UNITS, FULL_TURN, type AngleUnit } from '../core/expression/evaluator.ts';
import { parseExpression, variablesOf, type Expression } from '../core/expression/parser.ts';
import { evaluateExactly, type Environment } from '../core/standard/exact.ts';
import { chain, present, type Presentation } from '../core/standard/result.ts';
import { parseStatement, solve, type Solution } from '../core/standard/solve.ts';
import { explain, type CalculationStep } from '../core/standard/steps.ts';
import { writeExpression } from '../core/standard/write.ts';
import {
    ANGLE_FUNCTIONS,
    convertAngle,
    describeAngle,
    explainFunction,
    focusOf,
    presentFunction,
    quadrantName,
    writeAngle,
    writeDegrees,
    type AngleFunction,
    type AngleReport,
} from '../core/trigonometry/angle.ts';
import {
    ANGLES,
    SIDES,
    solveTriangle,
    type Part,
    type Triangle,
    type TriangleResult,
} from '../core/trigonometry/triangle.ts';
import { button, h, requireElement } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { enableTabKeys, markSelectedTab } from '../ui/tabs.ts';
import { focusField, insertText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import { drawTriangle } from './triangle-figure.ts';
import { createUnitCircle } from './unit-circle.ts';

type TabName = 'circle' | 'steps' | 'triangle' | 'values';

interface Analysis {
    readonly source: string;
    readonly unit: AngleUnit;
    /** Ergebniszeile; zwischen den Teilen darf sie umbrechen. */
    readonly headline: readonly Notation[];
    readonly value: Value | null;
    readonly report: AngleReport | null;
    readonly name: AngleFunction | null;
    readonly solution: Solution | null;
    readonly steps: readonly CalculationStep[];
    /** Etwa an Polstellen: Der Winkel ist bekannt, der Funktionswert nicht. */
    readonly problem: string | null;
}
type Insertion = readonly [label: string, value: string, title: string];

const MAX_HISTORY = 30;
/** So viele Lösungen passen in die Ergebniszeile; alle stehen unter „Werte“. */
const MAX_HEADLINE_SOLUTIONS = 4;
const START = '30';

const TABS: readonly (readonly [name: TabName, label: string])[] = [
    ['circle', 'Kreis'],
    ['values', 'Werte'],
    ['triangle', 'Dreieck'],
    ['steps', 'Rechenweg'],
];

/** Tasten der beiden Ebenen; `2nd` schaltet für eine Taste um. */
const LAYERS: readonly [readonly Insertion[], readonly Insertion[]] = [
    [
        ['sin', 'sin(', 'Sinus einfügen'],
        ['cos', 'cos(', 'Kosinus einfügen'],
        ['tan', 'tan(', 'Tangens einfügen'],
        ['cot', 'cot(', 'Kotangens einfügen'],
        ['=', ' = ', 'Gleichheitszeichen einfügen'],
        ['°', '°', 'Grad einfügen'],
        ['′', '′', 'Minuten einfügen'],
        ['″', '″', 'Sekunden einfügen'],
    ],
    [
        ['sin⁻¹', 'sin⁻¹(', 'Arkussinus einfügen'],
        ['cos⁻¹', 'cos⁻¹(', 'Arkuskosinus einfügen'],
        ['tan⁻¹', 'tan⁻¹(', 'Arkustangens einfügen'],
        ['sec', 'sec(', 'Sekans einfügen'],
        ['csc', 'csc(', 'Kosekans einfügen'],
        ['sinh', 'sinh(', 'Sinus hyperbolicus einfügen'],
        ['cosh', 'cosh(', 'Kosinus hyperbolicus einfügen'],
        ['tanh', 'tanh(', 'Tangens hyperbolicus einfügen'],
    ],
];

const EXAMPLES: readonly (readonly [source: string, note: string])[] = [
    ['sin(210)', 'exakter Wert'],
    ['tan(x) = 1', 'alle Lösungen'],
    ['cos⁻¹(−1/2)', 'Umkehrfunktion'],
    ['30°15′20″', 'Grad umrechnen'],
];

const TRIANGLE_EXAMPLES: readonly {
    readonly parts: Partial<Record<Part, string>>;
    readonly note: string;
}[] = [
    { parts: { a: '3', b: '4', c: '5' }, note: 'drei Seiten' },
    { parts: { a: '2', β: '45°', γ: '30°' }, note: 'Seite und zwei Winkel' },
    { parts: { a: '5', b: '8', α: '30°' }, note: 'zwei Lösungen' },
];

const PARTS: readonly Part[] = [...SIDES, ...ANGLES];
const X: Expression = { type: 'variable', name: 'x' };
const ONLY_X: ReadonlySet<string> = new Set();

const isSide = (part: Part): boolean => (SIDES as readonly Part[]).includes(part);

/** Alle Lösungen einer Gleichung, jede für sich: x₁ = 30° + k · 360° */
function listSolutions(
    { values, unknown, period, isIdentity }: Solution,
    write: (value: Value) => Notation,
): Notation[] {
    if (isIdentity) return [text('gilt für jeden Winkel')];
    if (values.length === 0) return [text('keine reelle Lösung')];
    return values.map((value, index) => {
        const name =
            values.length === 1
                ? symbol(unknown)
                : subscript(symbol(unknown), { type: 'number', text: String(index + 1) });
        const multiple =
            period === null ? [] : [operator(' + '), symbol('k'), operator('·'), write(period)];
        return row(chain(name, write(value)), ...multiple);
    });
}

/** Hängt an ein exaktes Ergebnis die Näherung an, falls es eine braucht. */
const withApproximation = (exact: Notation, { approximation }: Presentation): Notation =>
    approximation === null ? exact : row(exact, operator(' ≈ '), approximation);

/** Fünf Stellen genügen im Überblick. */
const round = (value: number): number => Number(value.toPrecision(5));

function shorten(solutions: readonly Notation[]): Notation[] {
    const rest = solutions.length - MAX_HEADLINE_SOLUTIONS;
    if (rest <= 0) return [...solutions];
    return [...solutions.slice(0, MAX_HEADLINE_SOLUTIONS), text(`und ${rest} weitere`)];
}

const writeSolutions = (solution: Solution, write: (value: Value) => Notation): Notation =>
    row(
        ...listSolutions(solution, write).flatMap((part, index) =>
            index === 0 ? [part] : [operator(', '), part],
        ),
    );

export function createTrigonometryView({ submenu, session }: ViewContext): View {
    const root = requireElement('#view4', HTMLElement);
    let analysis: Analysis | null = null;
    let history: readonly Analysis[] = [];
    let selected: TabName = 'circle';
    /** Kreis, Werte und Rechenweg gehören zum Winkel oder zuletzt zum Dreieck. */
    let mode: 'angle' | 'triangle' = 'angle';
    let result: TriangleResult | null = null;
    let solutionIndex = 0;

    const environmentOf = (): Environment => ({
        angleUnit: session.angleUnit,
        ans:
            session.ans === null
                ? null
                : evaluateExactly(parseExpression(String(session.ans).replace('e', 'E')), {
                      angleUnit: session.angleUnit,
                      ans: null,
                      variables: new Map(),
                  }),
        variables: new Map(),
    });

    // --- Eingaben ---

    const createField = (name: string, label: string, placeholder = ''): HTMLInputElement =>
        h('input', {
            type: 'text',
            autocomplete: 'off',
            autocapitalize: 'none',
            spellcheck: 'false',
            placeholder,
            'aria-label': label,
            [`data-trig-${name}`]: true,
        });
    const input = createField(
        'input',
        'Winkel, Ausdruck oder Gleichung',
        'z. B. sin(30) oder tan(x) = 1',
    );
    const fields = new Map<Part, HTMLInputElement>(
        PARTS.map((part) => [
            part,
            h('input', {
                type: 'text',
                autocomplete: 'off',
                spellcheck: 'false',
                'aria-label': `${isSide(part) ? 'Seite' : 'Winkel'} ${part}`,
                'data-trig-part': part,
            }),
        ]),
    );
    const firstField = fields.get('a') ?? input;
    let activeField = firstField;

    // --- Aufbau ---

    const headline = h('div', { class: 'trig-headline', role: 'status', 'data-trig-result': true });
    const message = h('p', { class: 'report-message', role: 'alert', hidden: true });
    const showMessage = (content: string, tone: 'error' | 'info'): void => {
        message.textContent = content;
        message.className = `report-message is-${tone}`;
        message.hidden = content === '';
    };

    const createPanel = (name: TabName): HTMLElement =>
        h('div', {
            id: `trig-panel-${name}`,
            class: 'report-panel report-result',
            role: 'tabpanel',
            'aria-labelledby': `trig-tab-${name}`,
            tabindex: 0,
        });
    const panels: Readonly<Record<TabName, HTMLElement>> = {
        circle: createPanel('circle'),
        values: createPanel('values'),
        triangle: createPanel('triangle'),
        steps: createPanel('steps'),
    };
    const tabs = TABS.map(([name, label]) =>
        button(
            label,
            () => {
                select(name);
            },
            { id: `trig-tab-${name}`, role: 'tab', 'aria-controls': `trig-panel-${name}` },
        ),
    );
    enableTabKeys(tabs);
    const select = (name: TabName): void => {
        selected = name;
        const tab = tabs[TABS.findIndex(([candidate]) => candidate === name)];
        if (tab !== undefined) markSelectedTab(tabs, tab);
        for (const [candidate] of TABS) panels[candidate].hidden = candidate !== name;
        if (name !== 'steps') setMode(name === 'triangle' ? 'triangle' : 'angle');
    };

    const renderEmpty = (content: string): HTMLElement =>
        h('p', { class: 'report-empty' }, content);
    const renderFacts = (
        facts: readonly (readonly [label: string, content: Notation])[],
    ): HTMLElement =>
        h(
            'dl',
            { class: 'report-facts' },
            ...facts.flatMap(([label, content]) => [
                h('dt', {}, label),
                h('dd', {}, renderFormula(content)),
            ]),
        );
    const renderSteps = (steps: readonly CalculationStep[]): HTMLElement =>
        h(
            'ol',
            { class: 'report-steps' },
            ...steps.map(({ rule, formula }) =>
                h('li', {}, h('p', {}, rule), renderFormula(formula)),
            ),
        );
    const renderExamples = (
        intro: string,
        items: readonly (readonly [label: string, note: string, onClick: () => void])[],
    ): HTMLElement =>
        h(
            'div',
            { class: 'report-examples' },
            h('p', { class: 'report-empty' }, intro),
            ...items.map(([label, note, onClick]) => {
                const item = button('', onClick);
                item.append(h('span', {}, label), h('small', {}, note));
                return item;
            }),
        );

    // --- Winkel ---

    const write = (value: Value): Notation => writeAngle(value, session.angleUnit);

    const analyse = (source: string): Analysis => {
        const environment = environmentOf();
        const unit = session.angleUnit;
        const statement = parseStatement(source, ONLY_X);
        const base = { source, unit, name: null, solution: null, problem: null } as const;
        if (statement.type === 'equation') {
            const solution = solve(statement, environment);
            const formula = row(
                writeExpression(statement.left),
                operator(' = '),
                writeExpression(statement.right),
            );
            const [first] = solution.values;
            const answer = writeSolutions(solution, write);
            return {
                ...base,
                headline: [row(formula, text(':')), ...shorten(listSolutions(solution, write))],
                value: solution.values.length === 1 ? (first ?? null) : null,
                report: first === undefined ? null : describeAngle(first, unit),
                solution,
                steps: explainSolution(solution, answer),
            };
        }

        const { expression } = statement;
        const [unknown] = variablesOf(expression);
        if (unknown !== undefined) {
            const hint = `Mit = wird daraus eine Gleichung, etwa sin(${unknown}) = 1/2.`;
            throw new CalculatorError('input', `${unknown} ist unbekannt. ${hint}`);
        }
        const focus = focusOf(expression);
        const formula = writeExpression(expression);
        const angle = focus.angle === null ? null : evaluateExactly(focus.angle, environment);
        let value: Value | null = null;
        let problem: string | null = null;
        try {
            value = evaluateExactly(expression, environment);
        } catch (error) {
            if (angle === null || !(error instanceof CalculatorError)) throw error;
            problem = toUserMessage(error);
        }
        const shown = angle ?? (focus.isAngle ? value : null);
        const report = shown === null ? null : describeAngle(shown, unit);

        if (focus.inverse !== null && focus.argument !== null && value !== null) {
            const left: Expression = { type: 'call', name: focus.inverse, values: [X] };
            const solution = solve(
                { type: 'equation', unknown: 'x', left, right: focus.argument },
                environment,
            );
            return {
                ...base,
                headline: [chain(formula, write(value))],
                value,
                report,
                solution,
                steps: explainSolution(solution, writeSolutions(solution, write), {
                    rule: 'Die Umkehrfunktion liefert den Hauptwert',
                    formula: chain(formula, write(value)),
                }),
            };
        }
        if (focus.name !== null && report !== null) {
            const isBare = expression.type === 'call';
            const written = value === null ? [] : [presentFunction(value)];
            const [shownValue] = written;
            return {
                ...base,
                name: focus.name,
                headline: [
                    shownValue === undefined
                        ? row(formula, text(' ist nicht definiert'))
                        : withApproximation(chain(formula, shownValue.main), shownValue),
                ],
                value,
                report,
                problem,
                steps: [
                    ...explainFunction(report, focus.name),
                    ...(isBare || value === null ? [] : explainCalculation(expression)),
                ],
            };
        }
        if (report === null && value !== null) {
            const written = present(value);
            return {
                ...base,
                headline: [withApproximation(chain(formula, written.main), written)],
                value,
                report,
                steps: explainCalculation(expression),
            };
        }
        // Ohne Winkelfunktion ist die Eingabe selbst der Winkel.
        const other: AngleUnit = unit === 'DEG' ? 'RAD' : 'DEG';
        const converted = value === null ? null : convertAngle(value, unit, other);
        return {
            ...base,
            headline: [
                value === null || converted === null
                    ? formula
                    : withApproximation(
                          chain(write(value), writeAngle(converted, other)),
                          present(converted),
                      ),
            ],
            value,
            report,
            steps:
                report === null
                    ? []
                    : (['sin', 'cos', 'tan'] as const).flatMap((name, index) => {
                          const steps = explainFunction(report, name);
                          // Umdrehungen und Bezugswinkel gelten für alle Funktionen gemeinsam.
                          return index === 0 ? steps : steps.slice(-1);
                      }),
        };
    };

    /** Rechenschritte der Standardrechnung, jeder als neue Zeile nach dem Gleichheitszeichen */
    const explainCalculation = (expression: Expression): CalculationStep[] =>
        explain(expression, environmentOf()).map((step) => ({
            ...step,
            formula: chain(row(), step.formula),
        }));

    const explainSolution = (
        solution: Solution,
        answer: Notation,
        start?: CalculationStep,
    ): CalculationStep[] => {
        const { values, period } = solution;
        const steps: CalculationStep[] = start === undefined ? [] : [start];
        if (period === null || values.length === 0) {
            return [...steps, { rule: 'Lösungen', formula: answer }];
        }
        return [
            ...steps,
            {
                rule: 'Die Gleichung wiederholt sich, bewiesen durch Einsetzen',
                formula: chain(symbol('p'), write(period)),
            },
            {
                rule: 'Lösungen in einer Periode',
                formula: writeSolutions({ ...solution, period: null }, write),
            },
            { rule: 'Alle Lösungen, k ist eine ganze Zahl', formula: answer },
        ];
    };

    /** Winkel aus dem Einheitskreis; eine eingegebene Winkelfunktion bleibt dabei stehen. */
    const turnTo = (degrees: number): void => {
        const share = degrees / 360;
        const angle =
            session.angleUnit === 'RAD'
                ? writeMultipleOfPi(degrees)
                : String(Number((share * FULL_TURN[session.angleUnit]).toFixed(4)));
        const name = analysis?.name ?? null;
        const source = name === null ? null : replaceArgument(input.value, name, angle);
        input.value = source ?? angle;
        update();
    };
    const circle = createUnitCircle(turnTo);
    const circleValues = h('dl', { class: 'trig-values' });
    const circleView = h('div', { class: 'trig-circle' }, circle.element, circleValues);
    const noAngle = renderEmpty('Kein Winkel für den Einheitskreis.');
    const examples = renderExamples(
        'Gib unten einen Winkel, einen Ausdruck oder eine Gleichung ein:',
        EXAMPLES.map(([source, note]) => [
            source,
            note,
            () => {
                input.value = source;
                update();
                focusField(input);
            },
        ]),
    );
    panels.circle.append(examples, noAngle, circleView);

    const renderCircle = (): void => {
        const report = analysis?.report ?? null;
        examples.hidden = input.value.trim() !== '';
        noAngle.hidden = report !== null || !examples.hidden;
        circleView.hidden = report === null;
        if (report === null) return;
        const { principal, functions, quadrant, unit } = report;
        const position =
            quadrant === null ? 'auf einer Achse' : `${quadrantName(quadrant)}. Quadrant`;
        // Brüche wie 2723/90° sagen niemandem etwas, Vielfache von π schon.
        const isShort = unit === 'RAD' || present(principal).approximation === null;
        const shownAngle = isShort ? principal : { value: round(principal.value), exact: null };
        const written = writeAngle(shownAngle, unit);
        circle.show(
            convertAngle(principal, unit, 'DEG').value,
            `${toText(written)}, ${position}`,
            solutionsInTurn(analysis?.solution ?? null, unit),
        );
        const rowOf = (name: AngleFunction): HTMLElement[] => {
            const value = functions[name];
            const shown = value === null ? null : presentFunction(value);
            // Alle zwölf Stellen stehen unter „Werte“, hier zählt der Überblick.
            const rounded = `≈ ${String(round(value?.value ?? 0)).replace('-', '−')}`;
            const isExact = shown === null || !toText(shown.main).includes('≈');
            return [
                h('dt', { class: `is-${name}` }, name),
                h(
                    'dd',
                    {},
                    isExact ? renderFormula(shown?.main ?? text('nicht definiert')) : rounded,
                    ...(shown?.approximation == null ? [] : [h('small', {}, rounded)]),
                ),
            ];
        };
        circleValues.replaceChildren(
            h('dt', { class: 'is-angle' }, 'φ'),
            h('dd', {}, renderFormula(written), h('small', {}, position)),
            ...rowOf('sin'),
            ...rowOf('cos'),
            ...rowOf('tan'),
        );
    };

    const renderValues = (): void => {
        const { values: panel } = panels;
        const report = analysis?.report ?? null;
        if (analysis === null || report === null) {
            panel.replaceChildren(renderEmpty('Noch kein Winkel.'), renderHistory());
            return;
        }
        const { angle, unit, quadrant, reference, principal, turns, functions } = report;
        const degrees = convertAngle(angle, unit, 'DEG');
        const writeMeasure = (value: Value, suffix: Notation | null = null): Notation => {
            const written = present(value);
            const { main } = written;
            return withApproximation(suffix === null ? main : row(main, suffix), written);
        };
        panel.replaceChildren(
            h('h3', {}, 'Winkelmaße'),
            renderFacts([
                ['Grad', writeMeasure(degrees, text('°'))],
                ['Grad/Min./Sek.', writeDegrees(degrees)],
                ['Bogenmaß', writeMeasure(convertAngle(angle, unit, 'RAD'))],
                ['Gon', writeMeasure(convertAngle(angle, unit, 'GON'))],
                ...(turns === 0n
                    ? []
                    : ([['Zwischen 0 und voll', writeAngle(principal, unit)]] as const)),
                [
                    'Lage',
                    text(
                        quadrant === null
                            ? 'auf einer Achse'
                            : `${quadrantName(quadrant)}. Quadrant`,
                    ),
                ],
                ['Bezugswinkel', writeAngle(reference, unit)],
            ]),
            h('h3', {}, 'Winkelfunktionen'),
            renderFacts(
                ANGLE_FUNCTIONS.map((name) => {
                    const value = functions[name];
                    if (value === null) return [name, text('nicht definiert')] as const;
                    const written = presentFunction(value);
                    return [name, withApproximation(written.main, written)] as const;
                }),
            ),
            ...(analysis.solution === null
                ? []
                : [
                      h('h3', {}, 'Alle Lösungen'),
                      renderFormula(writeSolutions(analysis.solution, write)),
                  ]),
            renderHistory(),
        );
    };

    const writeAnswer = ({ headline: parts, solution }: Analysis): string =>
        solution === null
            ? (parts.map(toText).join(' ').split(' = ').at(-1) ?? '')
            : toText(writeSolutions(solution, write));

    const renderHistory = (): HTMLElement =>
        history.length === 0
            ? h('div', {})
            : h(
                  'details',
                  { class: 'report-details' },
                  h('summary', {}, `Verlauf (${history.length})`),
                  h(
                      'ul',
                      {},
                      ...history.map((entry) => {
                          const item = button('', () => {
                              session.angleUnit = entry.unit;
                              input.value = entry.source;
                              update();
                              focusField(input);
                          });
                          item.append(
                              h('span', {}, `${entry.source}  (${entry.unit})`),
                              h('strong', {}, writeAnswer(entry)),
                          );
                          return h('li', {}, item);
                      }),
                  ),
              );

    const updateAngle = (): void => {
        analysis = null;
        headline.replaceChildren();
        const source = input.value.trim();
        try {
            if (source !== '') analysis = analyse(source);
            showMessage(analysis?.problem ?? '', 'info');
        } catch (error) {
            const isIncomplete = error instanceof CalculatorError && error.code === 'incomplete';
            showMessage(toUserMessage(error), isIncomplete ? 'info' : 'error');
        }
        headline.append(...(analysis?.headline ?? []).map((part) => renderFormula(part)));
        renderCircle();
        renderValues();
    };

    // --- Dreieck ---

    const readTriangle = (): TriangleResult => {
        const environment = environmentOf();
        const given = new Map<Part, Value>();
        for (const [part, field] of fields) {
            const source = field.value.trim();
            if (source !== '')
                given.set(part, evaluateExactly(parseExpression(source), environment));
        }
        return solveTriangle(given, session.angleUnit);
    };

    const showTriangle = ({ sides, angles, ...triangle }: Triangle): HTMLElement[] => {
        const unit = session.angleUnit;
        const length = (value: Value): Notation => {
            const written = present(value);
            return withApproximation(written.main, written);
        };
        return [
            h(
                'div',
                { class: 'triangle-frame' },
                drawTriangle({ sides, angles, ...triangle }, unit),
            ),
            h(
                'div',
                { class: 'triangle-parts' },
                renderFacts(SIDES.map((name) => [name, length(sides[name])] as const)),
                renderFacts(ANGLES.map((name) => [name, writeAngle(angles[name], unit)] as const)),
            ),
            renderFacts([
                ['Fläche', length(triangle.area)],
                ['Umfang', length(triangle.perimeter)],
                ...SIDES.map(
                    (name) => [`Höhe auf ${name}`, length(triangle.heights[name])] as const,
                ),
                ['Inkreisradius', length(triangle.inradius)],
                ['Umkreisradius', length(triangle.circumradius)],
            ]),
        ];
    };

    const updateTriangle = (): void => {
        result = null;
        headline.replaceChildren();
        const isEmpty = [...fields.values()].every(({ value }) => value.trim() === '');
        try {
            if (!isEmpty) result = readTriangle();
            showMessage('', 'info');
        } catch (error) {
            const isIncomplete = error instanceof CalculatorError && error.code === 'incomplete';
            showMessage(toUserMessage(error), isIncomplete ? 'info' : 'error');
        }
        const triangles = result?.triangles ?? [];
        solutionIndex = Math.min(solutionIndex, Math.max(0, triangles.length - 1));
        const triangle = triangles[solutionIndex];
        if (result === null || triangle === undefined) {
            panels.triangle.replaceChildren(
                isEmpty
                    ? renderExamples(
                          'Drei Angaben genügen, davon mindestens eine Seite:',
                          TRIANGLE_EXAMPLES.map(({ parts, note }) => [
                              Object.entries(parts)
                                  .map(([part, value]) => `${part} = ${value}`)
                                  .join(', '),
                              note,
                              () => {
                                  for (const [part, field] of fields)
                                      field.value = parts[part] ?? '';
                                  update();
                                  focusField(activeField);
                              },
                          ]),
                      )
                    : renderEmpty('Noch kein Dreieck.'),
            );
            return;
        }
        const count = triangles.length > 1 ? `, ${triangles.length} Lösungen` : '';
        headline.append(`${result.theorem}: ${triangle.kind}${count}`);
        panels.triangle.replaceChildren(
            ...(triangles.length > 1
                ? [
                      h(
                          'div',
                          { class: 'segmented', role: 'group', 'aria-label': 'Lösung wählen' },
                          ...triangles.map((_, index) =>
                              button(
                                  `Lösung ${index + 1}`,
                                  () => {
                                      solutionIndex = index;
                                      update();
                                      // Die Tasten entstehen neu, der Fokus bleibt an seinem Platz.
                                      const keys =
                                          panels.triangle.querySelectorAll('.segmented button');
                                      (keys[index] as HTMLElement | undefined)?.focus();
                                  },
                                  { 'aria-pressed': String(index === solutionIndex) },
                              ),
                          ),
                      ),
                  ]
                : []),
            ...showTriangle(triangle),
        );
    };

    // --- Gemeinsam ---

    const updateSteps = (): void => {
        const steps =
            mode === 'angle'
                ? (analysis?.steps ?? [])
                : (result?.triangles[solutionIndex]?.steps ?? []);
        panels.steps.replaceChildren(
            steps.length === 0 ? renderEmpty('Noch kein Rechenweg.') : renderSteps(steps),
        );
    };

    const update = (): void => {
        for (const key of unitKeys) {
            const isActive = key.dataset['trigUnit'] === session.angleUnit;
            key.setAttribute('aria-pressed', String(isActive));
        }
        if (mode === 'angle') updateAngle();
        else updateTriangle();
        updateSteps();
    };

    const setMode = (next: typeof mode): void => {
        const isChanged = mode !== next;
        mode = next;
        angleControls.hidden = next !== 'angle';
        triangleControls.hidden = next !== 'triangle';
        if (isChanged) update();
    };

    const createUnitKeys = (): HTMLButtonElement[] =>
        ANGLE_UNITS.map((unit) =>
            button(
                unit,
                () => {
                    session.angleUnit = unit;
                    update();
                },
                { 'data-trig-unit': unit, title: UNIT_TITLES[unit] },
            ),
        );
    const angleUnitKeys = createUnitKeys();
    const triangleUnitKeys = createUnitKeys();
    const unitKeys = [...angleUnitKeys, ...triangleUnitKeys];

    let layer: 0 | 1 = 0;
    const shiftKey = button(
        '2nd',
        () => {
            showLayer(layer === 0 ? 1 : 0);
        },
        {
            title: 'Zweite Belegung für die nächste Taste',
            'aria-label': 'Zweite Belegung: 2nd',
            'data-trig-shift': true,
        },
    );
    const layerKeys = LAYERS.map((insertions) =>
        insertions.map(([label, value, title]) =>
            button(
                label,
                () => {
                    insertText(input, value);
                    showLayer(0);
                },
                { title, 'aria-label': `${title}: ${label}`, 'data-trig-insert': value.trim() },
            ),
        ),
    );
    const functionRow = h('div', { role: 'group', 'aria-label': 'Funktionen' });
    const unitRow = h('div', { role: 'group', 'aria-label': 'Winkelmaß und Zeichen' });
    const showLayer = (next: 0 | 1): void => {
        const hadFocus =
            functionRow.contains(document.activeElement) ||
            unitRow.contains(document.activeElement);
        layer = next;
        const keys = layerKeys[next] ?? [];
        functionRow.replaceChildren(shiftKey, ...keys.slice(0, 5));
        unitRow.replaceChildren(...angleUnitKeys, ...keys.slice(5));
        shiftKey.setAttribute('aria-pressed', String(next === 1));
        // Die gedrückte Taste kann beim Umschalten verschwinden, der Fokus soll es nicht.
        if (
            hadFocus &&
            !functionRow.contains(document.activeElement) &&
            !unitRow.contains(document.activeElement)
        ) {
            shiftKey.focus();
        }
    };
    showLayer(0);

    const angleControls = h(
        'div',
        { class: 'trig-controls' },
        input,
        h('div', { class: 'submenu-keys' }, functionRow, unitRow),
    );
    const clearTriangle = (): void => {
        for (const field of fields.values()) field.value = '';
        solutionIndex = 0;
        activeField = firstField;
        update();
    };
    const triangleControls = h(
        'div',
        { class: 'trig-controls' },
        h(
            'div',
            { class: 'trig-parts' },
            ...Array.from(fields, ([part, field]) => h('label', {}, part, field)),
        ),
        h(
            'div',
            { class: 'trig-units' },
            ...triangleUnitKeys,
            button('Felder leeren', clearTriangle, { 'data-trig-clear': true }),
        ),
    );

    input.addEventListener('input', update);
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) execute();
    });
    for (const field of fields.values()) {
        field.addEventListener('focus', () => {
            activeField = field;
        });
        field.addEventListener('input', () => {
            solutionIndex = 0;
            update();
        });
    }

    const execute = (): void => {
        update();
        if (mode === 'triangle' || analysis === null) return;
        const { value } = analysis;
        history = [analysis, ...history].slice(0, MAX_HISTORY);
        if (value !== null && Number.isFinite(value.value)) session.ans = value.value;
        renderValues();
    };

    requireElement('#view4 > [role="status"]', HTMLElement).before(
        h(
            'div',
            {
                class: 'report-tabs',
                role: 'tablist',
                'aria-label': 'Einheitskreis, Werte, Dreieck und Rechenweg',
            },
            ...tabs,
        ),
        message,
        headline,
        ...Object.values(panels),
    );
    input.value = START;
    select('circle');
    setMode('angle');
    update();

    return {
        field: () => (mode === 'angle' ? input : activeField),
        activate: () => {
            submenu.replaceChildren(angleControls, triangleControls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            update();
        },
        execute,
        clear: () => {
            if (mode === 'triangle') clearTriangle();
            else update();
        },
        reset: () => {
            session.angleUnit = 'DEG';
            history = [];
            for (const field of fields.values()) field.value = '';
            input.value = START;
            activeField = firstField;
            if (selected !== 'circle') select('circle');
            update();
            root.scrollTop = 0;
        },
    };
}

const UNIT_TITLES: Readonly<Record<AngleUnit, string>> = {
    DEG: 'Grad: voller Winkel 360°',
    RAD: 'Bogenmaß: voller Winkel 2π',
    GON: 'Gon oder Neugrad: voller Winkel 400 gon',
};

/** Setzt einen neuen Winkel in `name(…)` ein und lässt den Rest der Eingabe stehen. */
function replaceArgument(source: string, name: AngleFunction, angle: string): string | null {
    const start = new RegExp(`(?<![a-z])${name}\\s*\\(`, 'i').exec(source);
    if (start === null) return null;
    const from = start.index + start[0].length;
    let depth = 1;
    let to = from;
    while (to < source.length) {
        if (source[to] === '(') depth += 1;
        if (source[to] === ')') depth -= 1;
        if (depth === 0) break;
        to += 1;
    }
    return source.slice(0, from) + angle + (source.slice(to) || ')');
}

/** Alle Lösungen innerhalb einer Umdrehung in Grad, für die Punkte im Einheitskreis */
function solutionsInTurn(solution: Solution | null, unit: AngleUnit): readonly number[] {
    if (solution === null) return [];
    const turn = FULL_TURN[unit];
    const step = Math.min(solution.period?.value ?? turn, turn);
    // Sehr kurze Perioden füllten den Kreis nur mit Punkten.
    if (turn / step > 12) return [];
    return solution.values.flatMap(({ value }) =>
        Array.from(
            { length: Math.round(turn / step) },
            (_, k) => ((value + k * step) / turn) * 360,
        ),
    );
}

/** Ganze Grad als Bruchteil von π: 30 wird zu π/6 */
function writeMultipleOfPi(degrees: number): string {
    if (degrees === 0) return '0';
    let [n, d] = [Math.round(degrees), 180];
    for (const divisor of [2, 2, 3, 3, 5]) {
        if (n % divisor === 0 && d % divisor === 0) [n, d] = [n / divisor, d / divisor];
    }
    return `${n === 1 ? '' : n}π${d === 1 ? '' : `/${d}`}`;
}
