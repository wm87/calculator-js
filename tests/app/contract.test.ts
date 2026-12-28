import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowser } from './fractal-harness.ts';
import {
    click,
    display,
    environment,
    mountApp,
    openTab,
    press,
    pressKeys,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';

// Der Graph braucht ein echtes Canvas. Für den Vertrag zählt, was PLOT liest und rechnet.
vi.mock('../../src/plot/chart.ts', () => import('./plot-double.ts'));

const TABS = ['STD', 'MAT', 'BIN', 'PLOT', 'ANA', 'TRIG', 'CONV'] as const;
type Tab = (typeof TABS)[number];

interface Mode {
    /** Eingabefeld für Ausdrücke */
    readonly field: string;
    /** Rechnet einen Ausdruck wie mit der Taste `=` */
    readonly compute: (source: string) => void;
    /** Ergebnis der letzten Rechnung */
    readonly result: () => string;
    readonly message: () => string;
}

/** Text ohne die unsichtbaren Zeichen des Formelsatzes */
const visible = (selector: string): string => text(selector).replace(/[\u2061\u2062\u200B]/g, '');

/** Hinweise in derselben Zeile sind keine Fehler. */
const errorIn = (selector: string): string =>
    query(selector).classList.contains('is-error') ? text(selector) : '';

const enter = (field: string) => (source: string) => {
    query(field).focus();
    type(source, field);
    click('#execute');
};

const MODES: Readonly<Record<Tab, Mode>> = {
    STD: {
        field: '#display',
        compute: enter('#display'),
        result: () => display().value,
        message: () => text('.std-shell [role="alert"]'),
    },
    MAT: {
        field: '[data-matrix-expression]',
        compute: enter('[data-matrix-expression]'),
        result: () => text('.matrix-scalar'),
        message: () => text('#view1 > [role="alert"]'),
    },
    BIN: {
        field: '#display',
        compute: enter('#display'),
        result: () => text('[data-base-out="DEC"]').replaceAll(' ', ''),
        message: () => errorIn('[data-base-status]'),
    },
    PLOT: {
        field: '[data-plot-expr]',
        compute: (source) => {
            type('1', '[data-plot-inspect-x]');
            enter('[data-plot-expr]')(source);
        },
        result: () => text('[data-plot-inspect-out]').replace('f(1)=', ''),
        message: () => text('[data-plot-status]'),
    },
    ANA: {
        field: '[data-calculus-expression]',
        // Das Integral einer Konstanten von 0 bis 1 ist die Konstante selbst.
        compute: (source) => {
            type(source, '[data-calculus-expression]');
            click('[data-calculus-operation="integral"]');
        },
        result: () => visible('.calculus-result').split(/[=≈]/)[1] ?? '',
        message: () => text('#view7 > [role="alert"]'),
    },
    TRIG: {
        field: '[data-trig-input]',
        compute: enter('[data-trig-input]'),
        result: () => visible('[data-trig-result]').split('°')[0] ?? '',
        message: () => errorIn('#view4 > .report-message'),
    },
    CONV: {
        field: '[data-conv-input]',
        compute: enter('[data-conv-input]'),
        result: () => text('[data-conv-output]').replace(' km', ''),
        message: () => errorIn('[data-conv-status]'),
    },
};

/** Öffnet einen Modus und wartet, bis sein Code geladen ist. */
async function open(tab: Tab): Promise<Mode> {
    openTab(tab);
    const mode = MODES[tab];
    await vi.waitFor(() => query(`#submenu:not([hidden])`), { timeout: 20_000 });
    return mode;
}

/**
 * Öffnet FRAC mit einer Julia-Menge, deren Konstante sich eintippen lässt. Der Modus rechnet keine
 * Ausdrücke aus und fehlt deshalb in `MODES`; seine Tasten prüft fractal-app.test.ts.
 */
async function openFractal(): Promise<void> {
    installBrowser();
    openTab('FRAC');
    await vi.waitFor(() => query('[data-fractal-kind]'), { timeout: 20_000 });
    const kind = query<HTMLSelectElement>('[data-fractal-kind]');
    kind.value = 'julia';
    kind.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Liest ANS in einem Modus, mit einem Ausdruck oder in CONV über die Taste. */
async function readAns(tab: Tab, source = 'Ans'): Promise<string> {
    const mode = await open(tab);
    if (tab === 'CONV') {
        type('', mode.field);
        click('[data-conv-ans]');
        return query<HTMLInputElement>(mode.field).value;
    }
    mode.compute(source);
    return mode.result();
}

beforeEach(() => {
    mountApp('#std');
});
afterEach(unmountApp);

const WRITERS: readonly (readonly [tab: Tab, source: string])[] = [
    ['STD', '7×6'],
    ['STD', 'x² = 44x − 84'],
    ['MAT', '6·7'],
    ['BIN', '0x2A'],
    ['ANA', '42'],
    ['TRIG', '42'],
    ['CONV', '42000 m → km'],
];
const EXPECTED: Readonly<Record<string, string>> = { 'x² = 44x − 84': '2' };

describe('ANS über Modusgrenzen', () => {
    for (const [writer, source] of WRITERS) {
        it(`gibt ${source} aus ${writer} an jeden Modus weiter`, async () => {
            const expected = EXPECTED[source] ?? '42';
            for (const reader of TABS) {
                // Ein älteres Ergebnis des Lesers darf nicht gewinnen.
                if (reader !== 'PLOT') (await open(reader)).compute('5');
                (await open(writer)).compute(source);
                expect(await readAns(reader), reader).toBe(expected);
            }
        });
    }

    it.each([
        ['STD', '1/3'],
        ['MAT', '1/3'],
        ['BIN', '1/3'],
        ['ANA', '1/3'],
        ['TRIG', '1/3'],
        ['CONV', '1000/3 m → km'],
    ] as const)('hält einen Bruch aus %s überall exakt', async (writer, source) => {
        for (const [reader, triple, expected] of [
            ['STD', '3*Ans', '1'],
            ['MAT', '3Ans', '1'],
            ['BIN', '3*Ans', '1'],
            ['PLOT', '3*Ans*x', '1'],
            ['ANA', '3*Ans', '1'],
            ['TRIG', '3*Ans', '1'],
            ['CONV', '', '1/3'],
        ] as const) {
            (await open(writer)).compute(source);
            expect(await readAns(reader, triple), reader).toBe(expected);
        }
    });

    it('trägt Wurzeln und π exakt weiter', async () => {
        for (const [source, reader, use, expected] of [
            ['π', 'TRIG', '180*Ans/π', '180'],
            ['√2', 'ANA', 'Ans^2', '2'],
            ['√2', 'PLOT', 'x*Ans^2', '2'],
        ] as const) {
            (await open('STD')).compute(source);
            expect(await readAns(reader, use), reader).toBe(expected);
        }
        const trigonometry = await open('TRIG');
        click('[data-trig-unit="RAD"]');
        trigonometry.compute('tan⁻¹(1)*2');
        type('cos(Ans)', trigonometry.field);
        expect(visible('[data-trig-result]')).toBe('cos(Ans)=0');
    });

    it.each([
        ['2^60', '1152921504606846976'],
        ['2^63−1', '9223372036854775807'],
        ['3^40', '12157665459056928801'],
    ])('verliert bei %s zwischen STD und BIN keine Ziffer', async (source, digits) => {
        (await open('STD')).compute(source);
        expect(await readAns('BIN')).toBe(digits);
        (await open('BIN')).compute(digits);
        expect(await readAns('STD')).toBe(digits);
    });

    it('verwechselt Ergebnisse mit gleicher Gleitkommazahl nicht', async () => {
        (await open('STD')).compute('2^64');
        (await open('BIN')).compute('2**64-1');
        expect(await readAns('STD')).toBe('18446744073709551615');
        (await open('BIN')).compute('2**64-1');
        (await open('STD')).compute('2^64');
        expect(await readAns('BIN')).toBe('18446744073709551616');
        // Beide sind als Gleitkommazahl unendlich.
        (await open('BIN')).compute('2**2000');
        (await open('STD')).compute('10^400');
        expect(await readAns('BIN', 'Ans / 10**399')).toBe('10');
        (await open('BIN')).compute('2**2000');
        expect(await readAns('STD', 'Ans/2^1999')).toBe('2');
    });

    it.each([
        ['2**64-1', 'Ans−2^64', '-1'],
        ['0x123456789ABCDEF1', 'Ans mod 10', '1'],
    ])('rechnet in STD mit allen Ziffern von %s aus BIN weiter', async (source, next, expected) => {
        (await open('BIN')).compute(source);
        expect(await readAns('STD', next)).toBe(expected);
    });

    it.each([
        ['e^(80000x)·80000', 'ANS = e^80000 − 1', 'ln(Ans+1)', '80000'],
        ['e^(e^20)', 'ANS = e^(e^20)', 'Ans/Ans', '1'],
        ['−e^(e^20)', 'ANS = −e^(e^20)', 'Ans/Ans', '1'],
        ['cos(1E9000)', 'ANS = cos(10^9000)', 'Ans−Ans', '0'],
        ['cos(7^9000+1)', 'ANS: nicht genau bestimmbar', 'Ans−Ans', '0'],
        ['e^(e^20)·(7^80+√2+√3+√5+√7+√11+√13)', 'ANS: zu groß', 'Ans/Ans', '1'],
    ])('zeigt zum Integral von %s keine JavaScript-Wörter', async (source, chip, next, value) => {
        const words = /Infinity|NaN/;
        const analysis = await open('ANA');
        analysis.compute(source);
        expect(text('#view7')).not.toMatch(words);
        const standard = await open('STD');
        expect(text('[data-std-ans]')).toBe(chip);
        standard.compute(next);
        expect(standard.result()).toBe(value);
        expect(text('.std-shell')).not.toMatch(words);
        // Auch wo ein Ergebnis sein ANS nennt, steht dort eine Auskunft.
        (await open('ANA')).compute(source);
        analysis.compute('x·Ans');
        expect(text('#view7')).not.toMatch(words);
        analysis.compute(source);
        (await open('TRIG')).compute('sin(0·Ans)');
        expect(text('#view4')).not.toMatch(words);
    });

    it('nennt in CONV den Grund, wenn sich ANS nicht bestimmen lässt', async () => {
        (await open('ANA')).compute('cos(1E9000)');
        await open('CONV');
        click('[data-conv-ans]');
        expect(text('[data-conv-status]')).toBe('ANS lässt sich hier nicht genau genug bestimmen.');
    });

    it.each(['2^-1100', '3^-670', '7^-380', '-(2^-1100)'])(
        'gibt %s aus MAT nicht mit falschen Ziffern oder als null weiter',
        async (source) => {
            const matrix = await open('MAT');
            matrix.compute(`√(1)·${source}`);
            expect(matrix.message()).toBe('');
            const standard = await open('STD');
            expect(text('[data-std-ans]')).toBe('ANS: –');
            standard.compute('1/Ans');
            expect(standard.message()).toBe(
                'Das letzte Ergebnis ist für ANS zu groß oder zu klein.',
            );
            // In MAT gilt das eigene Ergebnis mit seiner Schranke weiter.
            (await open('MAT')).compute('Ans·0');
            expect(matrix.result()).toMatch(/^(≈ )?0$/);
        },
    );

    it('gibt eine Null aus Wurzeln, die sich wegheben, als ≈ 0 weiter', async () => {
        (await open('MAT')).compute('√(2)·√(2)-2');
        expect(MODES.MAT.result()).toBe('≈ 0');
        await open('STD');
        expect(text('[data-std-ans]')).toBe('ANS ≈ 0');
        // Durch CONV kommt sie als ≈ 0 wieder heraus und nicht als „zu klein“.
        await open('CONV');
        click('[data-conv-ans]');
        click('#execute');
        await open('STD');
        expect(text('[data-std-ans]')).toBe('ANS ≈ 0');
    });

    it('sagt in MAT, dass e^1000 zu groß ist; BIN rechnet damit weiter', async () => {
        (await open('STD')).compute('e^1000');
        const matrix = await open('MAT');
        matrix.compute('Ans*2');
        expect(matrix.message()).toBe('ANS ist hier zu groß.');
        (await open('STD')).compute('e^1000');
        const radix = await open('BIN');
        radix.compute('Ans / 2**1442');
        expect(radix.message()).toBe('');
        expect(radix.result()).toContain('1.6189303');
    });

    it('rechnet mit gerundeten Werten weiter, ohne sie für exakt auszugeben', async () => {
        (await open('STD')).compute('√2');
        expect(await readAns('MAT', 'Ans^2')).toBe('≈ 2');
        MODES.MAT.compute('A');
        expect(document.querySelector('.matrix-content .matrix-name')).toBeNull();
        (await open('STD')).compute('√2');
        (await open('MAT')).compute('Ans·A');
        expect(text('.matrix-content .matrix-name')).toBe('≈');
        (await open('STD')).compute('x^5 = x+1');
        (await open('MAT')).compute('Ans*3');
        expect(text('#view1 > [role="status"]:not([hidden])')).toBe('Ans·3: ≈ 3.5019119');
        (await open('STD')).compute('√2');
        const radix = await open('BIN');
        radix.compute('Ans');
        expect(text('[data-base-status]')).toContain('ANS ≈ 1.41421356237, denn');
        type('Ans*2');
        expect(text('[data-base-status]')).toContain('ANS × 2 ≈ 2.82842712475');
        // Aus dem gerundeten Wert wird durch BIN kein exakter Bruch.
        const note = 'ANS ist gerundet';
        (await open('ANA')).compute('Ans');
        expect(text('#calculus-panel-result')).toContain(note);
        // Auch das Integral ist dann nur gerundet bekannt.
        (await open('PLOT')).compute('Ans*x');
        vi.advanceTimersByTime(10);
        expect(text('#plot-panel-discussion')).toContain(note);
        const writeText = vi.fn<(content: string) => Promise<void>>(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText }, language: 'de' });
        click('#plot-panel-discussion .report-export button');
        expect(writeText.mock.lastCall?.[0]).toMatch(/^ANS ist gerundet, gerechnet wird mit 1\.4/);
        MODES.PLOT.compute('x');
        vi.advanceTimersByTime(10);
        expect(text('#plot-panel-discussion')).not.toContain(note);
        click('#plot-panel-discussion .report-export button');
        expect(writeText.mock.lastCall?.[0]).toMatch(/^Intervall \[−10; 10\]\n\nf\(x\) = x/);
    });

    it.each([
        ['first', 'Ans·x', /^f′\(x\) ≈ [^=]*$/],
        ['antiderivative', 'Ans', /^∫ .* dx ≈ [^=]*$/],
        ['integral', 'Ans', /^∫.* dx ≈ [^=]*$/],
        ['tangent', 'Ans·x', /^y ≈ [^=]*$/],
        // Worte sind nicht gerundet.
        ['integral', 'Ans/x', /^∫.* dx = \+∞ {2}\(divergent\)$/],
    ] as const)(
        'zeigt, kopiert und sagt %s von %s mit gerundetem ANS als gerundet an',
        async (operation, source, expected) => {
            const writeText = vi.fn<(content: string) => Promise<void>>(() => Promise.resolve());
            vi.stubGlobal('navigator', { clipboard: { writeText }, language: 'de' });
            (await open('STD')).compute('x^5 = x+1');
            await open('ANA');
            type(source, MODES.ANA.field);
            click(`[data-calculus-operation="${operation}"]`);
            expect(text('#view7 > .sr-only[role="status"]')).toMatch(expected);
            click('#calculus-panel-result .report-export button:nth-of-type(1)');
            expect(writeText.mock.lastCall?.[0]).toMatch(expected);
            const entry = text('#view7 .report-details li strong');
            // Bei einer Tangente steht im Verlauf die ganze Gleichung.
            const isTangent = operation === 'tangent';
            expect(entry).toMatch(source === 'Ans/x' ? /^\+∞/ : isTangent ? expected : /^≈ /);
            expect(text('#calculus-panel-steps')).toContain('ANS ist gerundet');
        },
    );
});

const NOT_A_NUMBER = 'Das letzte Ergebnis ist keine einzelne Zahl.';

describe('Beliebige Abfolgen', () => {
    interface Step {
        readonly tab: Tab;
        readonly source: string;
        /** ANS nach diesem Schritt; `null`, wenn das Ergebnis keine einzelne Zahl ist */
        readonly answer: string | null;
    }
    const tabs = fc.constantFrom<Tab[]>('STD', 'MAT', 'BIN', 'ANA', 'TRIG');
    const number = fc
        .tuple(tabs, fc.integer({ min: 2, max: 10 ** 9 }))
        .map(([tab, value]): Step => ({ tab, source: String(value), answer: String(value) }));
    const nothing = fc.constantFrom<Step[]>(
        { tab: 'STD', source: 'x² = −1', answer: null },
        { tab: 'MAT', source: 'eig(A)', answer: null },
        { tab: 'ANA', source: '1/x', answer: null },
        { tab: 'TRIG', source: 'sin(x) = 1/2', answer: null },
    );
    const steps = fc.array(fc.oneof(number, nothing), { minLength: 1, maxLength: 5 });

    it('kennt jeder Modus immer genau das letzte Ergebnis', async () => {
        await fc.assert(
            fc.property(steps, tabs, async (sequence, reader) => {
                for (const { tab, source } of sequence) (await open(tab)).compute(source);
                const mode = await open(reader);
                mode.compute('Ans');
                const answer = sequence.at(-1)?.answer ?? null;
                if (answer === null) expect(mode.message()).toBe(NOT_A_NUMBER);
                else expect(mode.result()).toBe(answer);
            }),
            { numRuns: 12 },
        );
    });
});

describe('Ergebnisse ohne einzelne Zahl', () => {
    const LOSERS: readonly (readonly [tab: Tab, source: string])[] = [
        ['STD', 'x² = −1'],
        ['MAT', 'A'],
        ['MAT', 'eig(A)'],
        ['ANA', '1/x'],
        ['TRIG', 'sin(x) = 1/2'],
        ['TRIG', 'tan(90)'],
    ];
    for (const [writer, source] of LOSERS) {
        it(`meldet nach ${source} in ${writer}, warum ANS fehlt`, async () => {
            (await open('STD')).compute('7');
            (await open(writer)).compute(source);
            expect(MODES[writer].message()).toBe('');
            for (const reader of TABS) {
                // MAT selbst rechnet mit seiner Matrix weiter.
                if (reader === 'MAT' && source === 'A') continue;
                const mode = await open(reader);
                if (reader === 'CONV') {
                    click('[data-conv-ans]');
                    expect(text('[data-conv-status]')).toBe(NOT_A_NUMBER);
                    continue;
                }
                type('Ans+1', mode.field);
                mode.compute('Ans+1');
                expect(mode.message(), reader).toBe(NOT_A_NUMBER);
            }
        });
    }

    it('behält in MAT die Matrix, bis ein anderer Modus ein Ergebnis hat', async () => {
        const matrix = await open('MAT');
        matrix.compute('A+A');
        await open('STD');
        await open('MAT');
        matrix.compute('det(Ans)');
        expect(matrix.result()).toBe('4');
        matrix.compute('A+A');
        (await open('TRIG')).compute('sin(x) = 1/2');
        await open('MAT');
        matrix.compute('Ans');
        expect(matrix.message()).toBe(NOT_A_NUMBER);
    });

    it('übernimmt aus einer Tangente die Steigung, ohne Steigung auch kein älteres ANS', async () => {
        const std = await open('STD');
        std.compute('7');
        await open('ANA');
        type('√x', MODES.ANA.field);
        type('0', '[data-calculus-position]');
        click('[data-calculus-operation="tangent"]');
        expect(visible('.calculus-result')).toBe('Senkrechte Tangente x=0');
        await open('STD');
        std.compute('Ans');
        expect(std.message()).toBe(NOT_A_NUMBER);
        await open('ANA');
        type('4', '[data-calculus-position]');
        click('[data-calculus-operation="tangent"]');
        expect(await readAns('STD')).toBe('0.25');
    });

    it('lässt ANS bei Funktionen, Graphen, Dreiecken, Fraktalen und Fehlern stehen', async () => {
        (await open('STD')).compute('7');
        await open('ANA');
        type('x²', MODES.ANA.field);
        click('[data-calculus-operation="first"]');
        click('[data-calculus-operation="antiderivative"]');
        (await open('PLOT')).compute('x²');
        await open('TRIG');
        click('#trig-tab-triangle');
        for (const part of ['a', 'b', 'c']) type('3', `[data-trig-part="${part}"]`);
        click('#execute');
        await openFractal();
        type('0.25', '[data-fractal-seed-re]');
        click('#execute');
        (await open('STD')).compute('5÷0');
        expect(text('[data-std-ans]')).toBe('ANS = 7');
    });
});

/** Eine kurze Eingabe je Taste, in der ihr Zeichen vorkommt */
const COMPLETIONS: Readonly<Record<string, string>> = {
    '√(': '√(16)',
    'log(': 'log(100)',
    'ln(': 'ln(2)',
    '(': '(5)',
    ')': '(5)',
    '^': '2^3',
    '÷': '8÷2',
    '×': '8×2',
    '−': '8−2',
    '+': '8+2',
    '.': '1.5',
    '%': '50%',
    x: 'x',
};
/** Abweichende Beispiele, wo ein Zeichen etwas anderes heißt */
const SPECIAL_COMPLETIONS: Readonly<Record<Tab, Record<string, string>>> = {
    // Allein ist x eine Variable ohne Wert oder eine Unbekannte.
    STD: { x: '2x = 4' },
    TRIG: { x: 'tan(x) = 1' },
    PLOT: {},
    ANA: {},
    // Der Rest wie in C braucht zwei Zahlen, und ^ hieße XOR.
    BIN: { '%': '50%7', '^': '2**3' },
    CONV: {
        '(': '1 J/(kg·K)',
        ')': '1 J/(kg·K)',
        '^': '5 m^2',
        '÷': '8/2',
        '×': '8 N·m',
        '−': '−8',
        '+': '+8',
        e: '5 eV',
        // Die Taste setzt den Wert ein, nicht das Wort.
        Ans: '7',
    },
    MAT: {},
};

it('schaltet in jedem Textfeld ab, was Formeln auf Telefonen verfälscht', async () => {
    const fields = new Set<Element>();
    for (const openMode of [...TABS.map((tab) => () => open(tab)), openFractal]) {
        // Das Untermenü enthält nur die Felder des offenen Modus.
        await openMode();
        for (const field of document.querySelectorAll('textarea, input')) fields.add(field);
    }
    expect([...fields].some((field) => field.hasAttribute('data-fractal-seed-re'))).toBe(true);
    expect(fields.size).toBeGreaterThan(20);
    for (const field of fields) {
        const name = field.getAttribute('aria-label') ?? field.id;
        // Aus e^2 würde am Zeilenanfang sonst E^2, aus kg würde Kg.
        expect(field.getAttribute('autocapitalize'), name).toBe('none');
        expect(field.getAttribute('autocorrect'), name).toBe('off');
        expect(field.getAttribute('autocomplete'), name).toBe('off');
        expect(field.getAttribute('spellcheck'), name).toBe('false');
    }
});

describe('Tastenfeld', () => {
    const keys = (): HTMLButtonElement[] => [
        ...document.querySelectorAll<HTMLButtonElement>('.btn[data-value]'),
    ];
    const locked = (): string[] =>
        keys()
            .filter((key) => key.disabled)
            .map(({ dataset }) => dataset['value'] ?? '');
    const isLocked = (value: string): boolean => locked().includes(value);

    it.each([
        ['STD', []],
        ['MAT', ['log(', 'ln(', 'x']],
        ['BIN', ['log(', 'ln(', 'π', 'e', 'x']],
        ['PLOT', []],
        ['ANA', []],
        ['TRIG', []],
        ['CONV', ['√(', 'log(', 'ln(', 'x']],
    ] as const)('sperrt in %s genau, was dort nie lesbar ist', async (tab, expected) => {
        (await open('STD')).compute('7');
        const mode = await open(tab);
        query(mode.field).focus();
        expect(locked()).toEqual(expected);
    });

    it.each(TABS)('liest in %s jede freie Taste und keine gesperrte', async (tab) => {
        (await open('STD')).compute('7');
        const mode = await open(tab);
        query(mode.field).focus();
        for (const { value, disabled } of keys().map((key) => ({
            value: key.dataset['value'] ?? '',
            disabled: key.disabled,
        }))) {
            const source = SPECIAL_COMPLETIONS[tab][value] ?? COMPLETIONS[value] ?? value;
            mode.compute(source);
            expect(mode.message() !== '', `${value} in ${tab}`).toBe(disabled);
        }
    });

    it('richtet sich nach Feld, Basis und ANS', async () => {
        const matrix = await open('MAT');
        // In einer Zelle gibt es Logarithmen, ohne Ergebnis aber kein ANS.
        expect(locked()).toEqual(['Ans', 'x']);
        query(matrix.field).focus();
        expect(isLocked('log(')).toBe(true);
        await open('BIN');
        expect(isLocked('e')).toBe(true);
        click('[data-base-mode="HEX"]');
        expect(isLocked('e')).toBe(false);
        click('[data-base-mode="DEC"]');
        // Auch zur Basis 10 lässt sich eine Hexadezimalzahl mit Präfix tippen.
        type('');
        for (const [digit, isReadable] of [
            ['0', false],
            ['x', true],
            // Gleich nach dem Präfix: Die Taste sperrt sich nicht selbst, schreibt aber nichts mehr.
            ['x', true],
            ['1', true],
            ['e', false],
        ] as const) {
            expect(isLocked('x'), digit).toBe(!isReadable);
            pressKeys(digit);
        }
        expect(display().value).toBe('0x1e');
        expect(MODES.BIN.result()).toBe('30');
        pressKeys('+', '1', '0');
        expect(isLocked('e')).toBe(true);
        expect(isLocked('x')).toBe(true);
        // Ein Dreieck hat keine Unbekannte.
        await open('TRIG');
        expect(isLocked('x')).toBe(false);
        click('#trig-tab-triangle');
        expect(isLocked('x')).toBe(true);
        expect(isLocked('√(')).toBe(false);
        click('#trig-tab-circle');
        expect(isLocked('x')).toBe(false);
        const plot = await open('PLOT');
        expect(isLocked('x')).toBe(false);
        // Grenzen sind Zahlen.
        query('[data-plot-min]').focus();
        expect(isLocked('x')).toBe(true);
        query(plot.field).focus();
        expect(isLocked('x')).toBe(false);
        const converter = await open('CONV');
        expect(isLocked('Ans')).toBe(true);
        press(query(converter.field), 'Enter');
        expect(isLocked('Ans')).toBe(false);
        await open('STD');
        expect(locked()).toEqual([]);
        click('#power');
        expect(keys().every((key) => key.disabled)).toBe(true);
    });

    it.each([
        ['42', '1', '42'],
        ['1/3', '1000', '1/3'],
        ['1/3', '6/', '1/3'],
        ['−2.5', '5 ft → m', '-2.5'],
    ])('ersetzt in CONV mit ANS = %s die Eingabe %s', async (ans, before, expected) => {
        (await open('STD')).compute(ans);
        const { field } = await open('CONV');
        const input = query<HTMLInputElement>(field);
        // So steht der Wert schon beim ersten Öffnen da.
        expect(input.value).toBe('1');
        for (const useKey of [
            () => {
                pressKeys('Ans');
            },
            () => {
                click('[data-conv-ans]');
            },
        ]) {
            if (before !== '1') type(before, field);
            useKey();
            expect(input.value).toBe(expected);
        }
    });

    it.each([
        ['42', ['Ans'], '42', '42'],
        ['1/3', ['Ans'], '(1/3)', '1/3'],
        ['−2', ['Ans', '^', '2'], '(-2)^2', '4'],
        ['2.5', ['Ans', '^', '2'], '(5/2)^2', '25/4'],
        ['1/3', ['6', '÷', 'Ans'], '6÷(1/3)', '18'],
        ['1/3', ['2', '^', 'Ans'], '2^(1/3)', '≈ 1.259921'],
        ['42', ['2', 'Ans'], '2(42)', '84'],
        ['42', ['Ans', '^', '2'], '42^2', '1764'],
    ] as const)('rechnet in einer Zelle mit ANS = %s und %j', async (ans, keys, source, value) => {
        (await open('STD')).compute(ans);
        await open('MAT');
        // Die erste Zelle ist markiert, der Rest der Matrix ist die Einheitsmatrix.
        pressKeys(...keys);
        expect(query<HTMLInputElement>('#matrix-panel-A input').value).toBe(source);
        MODES.MAT.compute('det(A)');
        expect(MODES.MAT.result()).toBe(value);
    });

    it('gibt den Fokus weiter, wenn die Taste darunter gesperrt wird', async () => {
        await open('BIN');
        await open('STD');
        query('.btn[data-value="π"]').focus();
        openTab('BIN');
        expect(isLocked('π')).toBe(true);
        expect(document.activeElement).toBe(query('#tab-view2'));
    });

    it('behält auf Touchgeräten den Fokus auf der Taste x, wenn sie das Präfix 0x beendet', async () => {
        await open('BIN');
        environment.prefersReducedMotion = true;
        pressKeys('0');
        const key = query('.btn[data-value="x"]');
        key.focus();
        key.click();
        expect(display().value).toBe('0x');
        expect(document.activeElement).toBe(key);
    });

    it.each(TABS)('schreibt in %s in das aktive Feld', async (tab) => {
        const mode = await open(tab);
        if (tab === 'MAT') query(mode.field).focus();
        type('', mode.field);
        pressKeys('4', '2');
        expect(query<HTMLInputElement>(mode.field).value).toBe('42');
    });
});

describe('Eine Sprache in allen Modi mit reellen Zahlen', () => {
    it.each([
        ['2Ans', '14'],
        ['50%·4', '2'],
        ['log2 8', '3'],
        ['log(8, 2)', '3'],
        ['ggT(12, 18)', '6'],
        ['2^3 nCr 2', '28'],
        ['2¹⁰', '1024'],
        ['8 – 2⋅0,5', '7'],
        ['round(−2,5)', '-3'],
        ['ln²(e^3)', '9'],
        ['|−3||2|', '6'],
        ['max(1; 2; 3)', '3'],
    ])('%s = %s', async (source, expected) => {
        for (const tab of ['STD', 'TRIG', 'ANA', 'PLOT'] as const) {
            (await open('STD')).compute('7');
            const mode = await open(tab);
            mode.compute(source);
            expect(mode.message(), tab).toBe('');
            expect(mode.result().replace('−', '-'), tab).toBe(expected);
        }
    });

    it('sagt in ANA und PLOT, wo Gleichungen gelöst werden', async () => {
        for (const tab of ['ANA', 'PLOT'] as const) {
            const mode = await open(tab);
            mode.compute('sin(x) = cos(x)');
            expect(mode.message(), tab).toContain('Gleichungen löst STD');
            mode.compute('f(x) = x');
            expect(mode.message(), tab).toBe('');
        }
    });

    it('meldet zu lange Ausdrücke, statt stumm zu bleiben', async () => {
        const sum = Array.from({ length: 3000 }, () => '1').join('+');
        for (const tab of ['STD', 'TRIG', 'ANA', 'PLOT'] as const) {
            const mode = await open(tab);
            mode.compute(sum);
            expect(mode.message(), tab).toBe('Ausdruck zu lang');
        }
    });

    it('lässt im Verlauf von STD den Namen tan stehen, auch vor einer Variablen s', async () => {
        const { compute, result } = await open('STD');
        compute('s=30');
        compute('tans');
        compute('tans');
        expect(result()).toBe('0.57735026919');
        click('.std-tape .std-entry:last-child .std-expression');
        expect(display().value).toBe('tans');
    });
});

describe('Eingabezeile je Modus', () => {
    it('behält in STD und BIN getrennte Texte', async () => {
        const std = await open('STD');
        type('1/3+');
        await open('BIN');
        expect(display().value).toBe('');
        click('[data-base-mode="HEX"]');
        MODES.BIN.compute('1E3');
        await open('STD');
        expect(display().value).toBe('1/3+');
        expect(text('[data-std-ans]')).toBe('ANS = 483');
        await open('BIN');
        expect(display().value).toBe('1E3');
        await open('STD');
        std.compute('5÷0');
        await open('BIN');
        type('7');
        await open('STD');
        expect(display().value).toBe('5÷0');
        expect(std.message()).toBe('Division durch null');
        type('5÷1');
        expect(std.message()).toBe('');
        click('#power');
        click('#power');
        expect(display().value).toBe('');
        await open('BIN');
        expect(display().value).toBe('');
    });

    it.each([
        ['MAT', ['−', '3'], '2'],
        ['STD', ['−', '3'], '2'],
        ['BIN', ['+', '1'], '6'],
        ['TRIG', ['÷', '5'], '1'],
    ] as const)(
        'rechnet nach einem Ausflug zu %s mit dem Ergebnis weiter',
        async (tab, keys, end) => {
            const std = await open('STD');
            std.compute('5');
            await open(tab);
            await open('STD');
            pressKeys(...keys, '=');
            expect(std.result()).toBe(end);
        },
    );

    it('rechnet das gerundet angezeigte Ergebnis nach einem Ausflug nicht neu', async () => {
        const std = await open('STD');
        std.compute('1/3');
        await open('MAT');
        await open('STD');
        click('#execute');
        std.compute('Ans·3');
        expect(std.result()).toBe('1');
    });

    it('beginnt neu, wenn inzwischen ein anderer Modus gerechnet hat', async () => {
        const std = await open('STD');
        std.compute('5');
        (await open('BIN')).compute('9');
        await open('STD');
        display().select();
        pressKeys('−', '3', '=');
        expect(std.result()).toBe('-3');
    });

    it('rechnet auch nach Zahlen jenseits von 10³⁰⁸ weiter', async () => {
        const std = await open('STD');
        std.compute('200!');
        std.compute('÷199!');
        expect(std.result()).toBe('200');
        std.compute('200!');
        type('·0');
        click('#execute');
        expect(std.result()).toBe('0');
    });
});
