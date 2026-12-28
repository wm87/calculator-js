import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Value } from '../../src/core/calculus/value.ts';
import { CalculatorError } from '../../src/core/errors.ts';
import { ANGLE_UNITS } from '../../src/core/expression/evaluator.ts';
import { evaluateExactly, type Environment } from '../../src/core/standard/exact.ts';
import { present } from '../../src/core/standard/result.ts';
import { parseStatement, solve } from '../../src/core/standard/solve.ts';
import {
    click,
    display,
    mountApp,
    openTab,
    press,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';

beforeEach(() => {
    mountApp('#std');
});
afterEach(unmountApp);

/** Text ohne die Namen für Vorleseprogramme und die unsichtbaren Zeichen des Formelsatzes */
const visible = (element: Element | null | undefined): string =>
    [...(element?.childNodes ?? [])]
        .filter((node) => !(node instanceof Element && node.classList.contains('sr-only')))
        .map(({ textContent }) => textContent ?? '')
        .join('')
        .replace(/[\u2061\u2062\u200B]/g, '')
        .replaceAll('⋅', '·');
const results = (): string[] => [...document.querySelectorAll('.std-result')].map(visible);
const chip = (name: string): string | undefined =>
    [...query('.std-store').children]
        .map(visible)
        .find((content) => content.startsWith(name))
        ?.replace(`${name} = `, '');
const status = (): string => text('.std-shell [role="alert"]');

// --- Einfaches Modell eines Taschenrechners für ganze Zahlen ---------------------------------------

interface Model {
    text: string;
    /** Das Feld zeigt das Ergebnis; die nächste Taste ersetzt es oder setzt es fort. */
    isFresh: boolean;
    ans: bigint | null;
    memory: bigint | null;
    tape: bigint[];
    hasMessage: boolean;
}

/** Rechnet unabhängig vom Rechner: Summen aus Produkten mit Vorzeichen; `null` bei einem Fehler. */
function evaluate(source: string, { ans, memory }: Model): bigint | null {
    const isContinued = /^[+×]/.test(source) && ans !== null;
    const read = isContinued ? `Ans${source}` : source;
    const tokens = read.match(/\d+|Ans|M|[+−×]/g) ?? [];
    // Von „Ans“ kann nach ⌫ ein Rest übrig sein; seine Buchstaben haben keinen Wert.
    if (tokens.join('') !== read) return null;
    let index = 0;
    const factor = (): bigint => {
        const token = tokens[index] ?? '';
        index += 1;
        if (token === '−') return -factor();
        if (token === '+') return factor();
        const value = { Ans: ans, M: memory }[token] ?? (/^\d/.test(token) ? BigInt(token) : null);
        if (value === null) throw new RangeError(token);
        return value;
    };
    const product = (): bigint => {
        let value = factor();
        for (;;) {
            const next = tokens[index];
            if (next === undefined || next === '+' || next === '−') return value;
            if (next === '×') index += 1;
            value *= factor();
        }
    };
    try {
        let value = product();
        while (index < tokens.length) {
            index += 1;
            value += tokens[index - 1] === '−' ? -product() : product();
        }
        return value;
    } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
    }
}

const write = (value: bigint): string => String(value);
const typeset = (value: bigint): string => write(value).replace('-', '−');

/** Eine Taste im Modell und dieselbe Taste auf dem Gerät */
interface Key {
    readonly name: string;
    readonly press: () => void;
    readonly apply: (model: Model) => void;
}

function edit(model: Model, next: string): void {
    model.text = next;
    model.isFresh = false;
    model.hasMessage = false;
}
const insert = (value: string): Key => ({
    name: value,
    press: () => {
        if (value === 'M') click('[data-std-memory="MR"]');
        else click(`.btn[data-value="${value}"]`);
    },
    apply: (model) => {
        const isContinuing = model.isFresh && /[+−×]/.test(value);
        edit(model, `${isContinuing ? 'Ans' : model.isFresh ? '' : model.text}${value}`);
    },
});
/** Nach einem neuen Speicherwert oder Winkelmaß gilt eine Meldung nur weiter, wenn sie noch stimmt. */
function recheck(model: Model): void {
    const isEmpty = model.text === '' || model.isFresh;
    model.hasMessage &&= !isEmpty && evaluate(model.text, model) === null;
}
const addToMemory = (name: 'M+' | 'M−'): Key => ({
    name,
    press: () => {
        if (name === 'M−') click('[data-std-shift]');
        click(`[data-std-memory="${name}"]`);
    },
    apply: (model) => {
        const isEmpty = model.text === '' || model.isFresh;
        const value = isEmpty ? model.ans : evaluate(model.text, model);
        model.hasMessage = value === null;
        if (value === null) return;
        model.memory = (model.memory ?? 0n) + (name === 'M+' ? value : -value);
    },
});
const KEYS: readonly Key[] = [
    ...['1', '2', '7', '+', '−', '×', 'Ans', 'M'].map(insert),
    addToMemory('M+'),
    addToMemory('M−'),
    {
        name: 'MC',
        press: () => {
            click('[data-std-shift]');
            click('[data-std-memory="MC"]');
        },
        apply: (model) => {
            model.memory = null;
            recheck(model);
        },
    },
    {
        name: '⌫',
        press: () => {
            click('#backspace');
        },
        apply: (model) => {
            edit(model, model.isFresh ? '' : model.text.slice(0, -1));
        },
    },
    {
        name: 'AC',
        press: () => {
            click('#clear');
        },
        apply: (model) => {
            edit(model, '');
        },
    },
    {
        name: 'Winkelmaß',
        press: () => {
            click('[data-std-angle]');
        },
        apply: recheck,
    },
    {
        name: 'Ausflug',
        press: () => {
            openTab('BIN');
            openTab('STD');
        },
        apply: () => undefined,
    },
];
const EQUALS: Key = {
    name: '=',
    press: () => {
        click('#execute');
    },
    apply: (model) => {
        if (model.text === '' || model.isFresh) return;
        const value = evaluate(model.text, model);
        model.hasMessage = value === null;
        if (value === null) return;
        model.ans = value;
        model.tape.push(value);
        model.text = write(value);
        model.isFresh = true;
    },
};

/** So große Zahlen stehen noch vollständig da. */
const LIMIT = 10n ** 29n;
const isReadable = ({ ans, memory, text: source, isFresh, ...model }: Model): boolean => {
    const value = isFresh
        ? ans
        : evaluate(source, { ans, memory, text: source, isFresh, ...model });
    return [ans, memory, value].every((n) => n === null || (n < LIMIT && n > -LIMIT));
};

function expectSame(model: Model): void {
    const { ans, memory, isFresh, tape } = model;
    expect(display().value).toBe(model.text);
    expect(chip('ANS')).toBe(ans === null ? 'ANS: –' : typeset(ans));
    expect(chip('M')).toBe(memory === null ? undefined : typeset(memory));
    expect(results()).toEqual(tape.map((value) => `=${typeset(value)}`));
    expect(status() !== '').toBe(model.hasMessage);
    const value = isFresh || model.text === '' ? null : evaluate(model.text, model);
    const shown = document.querySelector('.std-preview:not([hidden]) .std-preview-result');
    expect(shown === null ? null : visible(shown)).toBe(
        value === null ? null : `=${typeset(value)}`,
    );
}

const keys = fc.array(
    fc.oneof(
        { weight: 4, arbitrary: fc.constantFrom(...KEYS) },
        { weight: 1, arbitrary: fc.constant(EQUALS) },
    ),
    { minLength: 5, maxLength: 25 },
);

describe('Beliebige Tastenfolgen in STD', () => {
    it('zeigen in Feld, Vorschau, Verlauf und Speicher immer dasselbe wie das Modell', async () => {
        await fc.assert(
            fc.property(keys, (sequence) => {
                for (const selector of ['#power', '#power']) click(selector);
                const model: Model = {
                    text: '',
                    isFresh: false,
                    ans: null,
                    memory: null,
                    tape: [],
                    hasMessage: false,
                };
                for (const key of sequence) {
                    key.apply(model);
                    if (!isReadable(model)) return;
                    key.press();
                    expectSame(model);
                }
            }),
            { numRuns: 25 },
        );
    });
});

// --- Jede Zeile gilt auch später noch -------------------------------------------------------------

const SOURCES = [
    '1/3',
    '√2',
    '2^100',
    'sin(20)',
    'sin(30)',
    'cos(1)',
    'cosh(1)',
    'tan(r)',
    'r=30',
    'r=Ans',
    'x=0.3',
    'cos(x)',
    'x=Ans',
    'x²=Ans',
    'r·x=Ans',
    'sin^Ans(1)',
    '2−3',
    '2r+M',
    '2Ans',
    'Ans²',
    'Ans−2^100',
    'Ans−sin(20)',
    'cos(Ans)',
    'x²=9',
    'x²=Ans·Ans',
    'x^5=x+1',
    'x²=−1',
    'x·Ans=r',
    '30°15′',
] as const;
type Action = (typeof SOURCES)[number] | 'M+' | 'Winkelmaß' | 'AC' | 'erste Zeile';
const actions = fc.array(
    fc.oneof(
        { weight: 5, arbitrary: fc.constantFrom<Action[]>(...SOURCES) },
        { weight: 2, arbitrary: fc.constantFrom<Action[]>('M+', 'Winkelmaß', 'AC', 'erste Zeile') },
    ),
    { minLength: 2, maxLength: 9 },
);

function perform(action: Action): void {
    if (action === 'Winkelmaß') click('[data-std-angle]');
    else if (action === 'M+') click('[data-std-memory="M+"]');
    else if (action === 'AC') click('#clear');
    else if (action === 'erste Zeile')
        document.querySelector<HTMLElement>('.std-expression')?.click();
    else {
        type('');
        type(action);
        click('#execute');
    }
}

/** Was über dem Verlauf hinter einem Namen steht, ohne = oder ≈ */
const digitsOf = (name: string): string | undefined =>
    [...query('.std-store').children]
        .map(visible)
        .find((content) => content.startsWith(`${name} `))
        ?.replace(/^\S+ [=≈] /, '');

/** Winkelmaß, ANS und Variablen, geführt ohne den Verlauf und ohne einen Text für ANS */
class Oracle {
    environment: Environment = { angleUnit: 'DEG', ans: null, variables: new Map() };

    set(change: Partial<Environment>): void {
        this.environment = { ...this.environment, ...change };
    }

    store(name: string, value: Value): void {
        this.set({ variables: new Map(this.environment.variables).set(name, value) });
    }

    /** Rechnet mit dem Wert von ANS; `null` bei einer Eingabe, die sich nicht rechnen lässt. */
    run(source: string): { readonly type: string; readonly values: readonly Value[] } | null {
        const { environment } = this;
        try {
            const statement = parseStatement(source, new Set(environment.variables.keys()));
            const values =
                statement.type === 'equation'
                    ? solve(statement, environment).values
                    : [evaluateExactly(statement.expression, environment)];
            const [first = null] = values;
            if (statement.type === 'assignment' && first !== null)
                this.store(statement.name, first);
            this.set({ ans: first });
            return { type: statement.type, values };
        } catch (error) {
            if (error instanceof CalculatorError) return null;
            throw error;
        }
    }
}

function expectAgreement(oracle: Oracle, context: string): void {
    const { angleUnit, ans, variables } = oracle.environment;
    const digits = (value: Value): string => present(value).plain.replaceAll('-', '−');
    expect(text('[data-std-unit]'), context).toBe(angleUnit);
    expect(digitsOf('ANS'), context).toBe(ans === null ? undefined : digits(ans));
    for (const name of ['r', 'x']) {
        const value = variables.get(name);
        expect(digitsOf(name), context).toBe(value && digits(value));
    }
}

const storedVariables = (): string => [chip('r'), chip('x'), chip('M')].join(', ');
/** Formel, Ergebnis und alles, wovon es abhängt, in einer Zeile */
const summary = (): string => visible(document.querySelector('.std-summary'));

// --- Blättern ------------------------------------------------------------------------------------

/** Winkelmaß und ANS, die eine Zeile hinter ihrer Formel nennt */
interface Line {
    readonly unit?: string | undefined;
    readonly ans?: string | undefined;
}
interface Browser {
    /** Winkelmaß und ANS der Sitzung */
    unit: string;
    ans: string;
    lines: Line[];
    /** Stelle beim Blättern */
    place: number | null;
    /** Was die Zeile im Eingabefeld davon ersetzt */
    line: Line;
}

const moves = fc.array(
    fc.constantFrom(
        ...(['1+1', 'sin(30)', 'x^5=x+1', 'Ans−1', 'Ans·sin(1)'] as const),
        ...(['↑', '↑', '↓', '=', 'Winkelmaß', 'AC', 'Ausflug', '99 in BIN'] as const),
    ),
    { minLength: 5, maxLength: 20 },
);
type Move = '99 in BIN' | 'AC' | 'Ausflug' | 'Winkelmaß' | '↑' | '↓' | (string & {});

const shownAns = (): string => visible(document.querySelector('[data-std-ans]'));
function readLatestLine(): Line {
    const notes = visible(document.querySelector('.std-entry:last-child .std-expression small'));
    const [unit] = /DEG|RAD|GON/.exec(notes) ?? [];
    const [, sign, digits] = /Ans([=≈])([^,)]+)/.exec(notes) ?? [];
    return { unit, ans: digits && `ANS ${sign} ${digits}` };
}

function calculateLine(model: Browser): void {
    const count = results().length;
    click('#execute');
    if (results().length === count) return;
    model.ans = shownAns();
    model.lines.push(readLatestLine());
    Object.assign(model, { place: null, line: {} });
}

/** Führt einen Schritt auf dem Gerät und im Modell aus. */
function follow(model: Browser, move: Move): void {
    const { lines, place, line } = model;
    switch (move) {
        case '↑':
        case '↓': {
            press(display(), move === '↑' ? 'ArrowUp' : 'ArrowDown');
            if (lines.length === 0 || (move === '↓' && place === null)) return;
            const next = Math.max(0, (place ?? lines.length) + (move === '↑' ? -1 : 1));
            model.place = next < lines.length ? next : null;
            model.line = lines[next] ?? {};
            return;
        }
        case 'Winkelmaß': {
            click('[data-std-angle]');
            const units: readonly string[] = ANGLE_UNITS;
            const next = units.indexOf(line.unit ?? model.unit) + 1;
            model.unit = units[next % units.length] ?? '';
            model.line = { ans: line.ans };
            return;
        }
        case 'AC':
            click('#clear');
            Object.assign(model, { place: null, line: {} });
            return;
        case 'Ausflug':
        case '99 in BIN':
            openTab('BIN');
            if (move === '99 in BIN') {
                type('99');
                click('#execute');
                model.ans = 'ANS = 99';
                model.line = { unit: line.unit };
            }
            openTab('STD');
            return;
        case '=':
            calculateLine(model);
            return;
        default:
            type('');
            type(move);
            Object.assign(model, { place: null, line: {} });
            calculateLine(model);
    }
}

describe('Der Verlauf in STD', () => {
    it('rechnet mit dem Wert von ANS, wie auch immer er dort geschrieben steht', async () => {
        const inputs = fc.array(fc.constantFrom<Action[]>(...SOURCES, 'Winkelmaß', 'AC'), {
            minLength: 3,
            maxLength: 12,
        });
        await fc.assert(
            fc.property(inputs, (sequence) => {
                for (const selector of ['#power', '#power']) click(selector);
                const oracle = new Oracle();
                for (const [index, action] of sequence.entries()) {
                    const context = sequence.slice(0, index + 1).join(' ; ');
                    const count = results().length;
                    perform(action);
                    if (action === 'Winkelmaß') {
                        const next = ANGLE_UNITS.indexOf(oracle.environment.angleUnit) + 1;
                        oracle.set({ angleUnit: ANGLE_UNITS[next % ANGLE_UNITS.length] ?? 'DEG' });
                    } else if (action !== 'AC') {
                        const expected = oracle.run(action);
                        expect(status() === '', context).toBe(expected !== null);
                        expect(results(), context).toHaveLength(count + (expected ? 1 : 0));
                        if (expected !== null) {
                            // Lösungen stehen hinter einem Doppelpunkt und nennen die Unbekannte.
                            const isEquation = summary().includes(': ');
                            expect(isEquation, context).toBe(expected.type === 'equation');
                            const solutions =
                                results()
                                    .at(-1)
                                    ?.match(/[a-z]\d*(?=[=≈])/g) ?? [];
                            const { length } = isEquation ? expected.values : [];
                            expect(solutions, context).toHaveLength(length);
                        }
                    }
                    expectAgreement(oracle, context);
                }
            }),
            { numRuns: 25 },
        );
    });

    it('gibt wieder geöffneten Zeilen nur, was sie selbst nennen, und nur auf Zeit', async () => {
        openTab('BIN');
        await vi.waitFor(() => query('[data-base-converter]'), { timeout: 20_000 });
        openTab('STD');
        await fc.assert(
            fc.property(moves, (sequence) => {
                for (const selector of ['#power', '#power']) click(selector);
                const model: Browser = {
                    unit: 'DEG',
                    ans: 'ANS: –',
                    lines: [],
                    place: null,
                    line: {},
                };
                for (const [index, move] of sequence.entries()) {
                    const context = sequence.slice(0, index + 1).join(' ; ');
                    follow(model, move);
                    const { unit, ans, line } = model;
                    expect(text('[data-std-unit]'), context).toBe(line.unit ?? unit);
                    expect(shownAns(), context).toBe(line.ans ?? ans);
                }
            }),
            { numRuns: 25 },
        );
    });

    it('nennt alles, was es braucht, um jede Zeile zu wiederholen', async () => {
        await fc.assert(
            fc.property(actions, (sequence) => {
                for (const selector of ['#power', '#power']) click(selector);
                const lines: { readonly line: string; readonly variables: string }[] = [];
                for (const action of sequence) {
                    const count = results().length;
                    const variables = storedVariables();
                    perform(action);
                    if (results().length > count) lines.push({ line: summary(), variables });
                }
                for (const [index, { line, variables }] of lines.entries()) {
                    document.querySelectorAll<HTMLElement>('.std-expression')[index]?.click();
                    // Weder Winkelmaß noch neue Ergebnisse ändern, was schon dasteht.
                    expect(summary()).toBe(line);
                    // Variablen behalten ihren heutigen Wert; mit einem anderen gilt die Zeile nicht.
                    const isDependent = /[(,] ?[rxM][=≈]/.test(line);
                    if (isDependent && variables !== storedVariables()) continue;
                    const count = results().length;
                    click('#execute');
                    expect(status(), line).toBe('');
                    expect(results()).toHaveLength(count + 1);
                    expect(results().at(-1), line).toBe(results()[index]);
                }
            }),
            { numRuns: 25 },
        );
    });

    it('erreicht mit den Pfeiltasten jede Zeile, ohne den Stand zu ändern', () => {
        for (const action of ['sin(30)', 'Winkelmaß', 'x^5=x+1', '2Ans', 'cos(1)'] as const) {
            perform(action);
        }
        const before = [chip('ANS'), text('[data-std-unit]')];
        for (let step = 0; step < 4; step += 1) press(display(), 'ArrowUp');
        expect(display().value).toBe('sin(30)');
        expect(text('[data-std-unit]')).toBe('DEG');
        for (let step = 0; step < 4; step += 1) press(display(), 'ArrowDown');
        expect(display().value).toBe('');
        expect([chip('ANS'), text('[data-std-unit]')]).toEqual(before);
    });
});
