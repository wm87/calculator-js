import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalculatorError } from '../../../src/core/errors.ts';
import {
    evaluate,
    parseEntry,
    type Report,
    type Scope,
    type Value,
} from '../../../src/core/matrix/evaluate.ts';
import { isRational, type Entry, type Matrix } from '../../../src/core/matrix/field.ts';
import {
    formatDecimal,
    formatEntry,
    formatForEditing,
    formatOperation,
    parseTable,
    reportToCells,
    reportToLatex,
    toLatex,
} from '../../../src/core/matrix/format.ts';
import { rational } from '../../../src/core/matrix/rational.ts';
import { MATRIX_NAMES, parse, print, type MatrixName } from '../../../src/core/matrix/syntax.ts';

const read = (rows: string): Matrix =>
    rows.split(';').map((row) =>
        row
            .trim()
            .split(/\s+/)
            .map((cell) => parseEntry(cell, 'DEG')),
    );

const MATRICES: Readonly<Record<MatrixName, Matrix>> = {
    A: read('1 2; 3 4'),
    B: read('0 1; 1 0'),
    C: read('1 2; 2 4'),
    D: read('5; 11'),
};

function scope(ans: Value | null = null, overrides: Partial<typeof MATRICES> = {}): Scope {
    return { ans, matrix: (name) => ({ ...MATRICES, ...overrides })[name] };
}

const write = (rows: Matrix): string =>
    rows.map((row) => row.map((value) => formatEntry(value, 'fraction')).join(' ')).join('; ');

function describeParts({ parts }: Report): string[] {
    return parts.map((part) => {
        const name = 'name' in part ? `${part.name} = ` : '';
        switch (part.type) {
            case 'matrix':
                return name + write(part.rows);
            case 'scalar':
                return name + formatEntry(part.value, 'fraction');
            case 'text':
                return part.text;
            case 'eigenvalue':
                return `λ${part.eigenvalue.multiplicity}`;
        }
    });
}

const compute = (source: string, ...rest: Parameters<typeof scope>): string =>
    describeParts(evaluate(source, scope(...rest))).join(' | ');

describe('evaluate', () => {
    it.each([
        ['A+B', '1 3; 4 4'],
        ['A−B', '1 1; 2 4'],
        ['A·B', '2 1; 4 3'],
        ['AB', '2 1; 4 3'],
        ['A×B', '2 1; 4 3'],
        ['2A', '2 4; 6 8'],
        ['A/2', '1/2 1; 3/2 2'],
        ['0,5A', '1/2 1; 3/2 2'],
        ['-A+A', '0 0; 0 0'],
        ['A--B', '1 3; 4 4'],
        ['A+2E', '3 2; 3 6'],
        ['E−A', '0 -2; -3 -3'],
        ['(A−2E)(A+E)', '4 8; 12 16'],
        ['A²', '7 10; 15 22'],
        ['A^3', '37 54; 81 118'],
        ['A^0', '1 0; 0 1'],
        ['A^-2', '11/2 -5/2; -15/4 7/4'],
        ['2A·B⁻¹', '4 2; 8 6'],
        ['Aᵀ', '1 3; 2 4'],
        ["A'", '1 3; 2 4'],
        ['A^T·A', '10 14; 14 20'],
        ['D^T·D', '146'],
        ['rref(C)', '1 2; 0 0'],
        ['det(A)', '-2'],
        ['det(A)·A', '-2 -4; -6 -8'],
        ['det(2A)+sp(A)', '-3'],
        ['rg(C)', '1'],
        ['Rang(A B)', '2'],
        ['√(4)·A', '2 4; 6 8'],
        ['norm(3E·B)', '3'],
        ['cond(B)', '1'],
        ['2^10', '1024'],
        ['2^-2', '1/4'],
        ['a+b', '1 3; 4 4'],
    ])('%s = %s', (source, expected) => {
        expect(compute(source)).toBe(expected);
    });

    it('rechnet exakt statt mit 0,1 + 0,2 ≠ 0,3', () => {
        const a = read('0,1 0,2; 0,3 0,4');
        expect(compute('A+A', null, { A: a })).toBe('1/5 2/5; 3/5 4/5');
        expect(compute('A·A⁻¹', null, { A: a })).toBe('1 0; 0 1');
    });

    it('wechselt erst bei unlesbar großen Zahlen auf gerundete Potenzen', () => {
        const isExactResult = (source: string, a: Matrix) => {
            const { value } = evaluate(source, scope(null, { A: a }));
            return value?.type === 'matrix' && value.rows.flat().every(isRational);
        };
        expect(isExactResult('A^100', read('9 8; 7 6'))).toBe(true);
        expect(isExactResult('A^100', read('1/97 1/89; 1/83 1/79'))).toBe(true);
        expect(isExactResult('A^100', read(`1/${10n ** 30n} 1; 1 1`))).toBe(false);
        expect(compute('A^-3·A^3')).toBe('1 0; 0 1');
    });

    it('entfernt Rundungsreste, sobald irrationale Zahlen vorkommen', () => {
        const a = read('√(2) 1; 1 √(2)');
        expect(compute('A·A⁻¹', null, { A: a })).toBe('1 0; 0 1');
    });

    it('ergänzt die Inverse um Determinante und Rechenweg', () => {
        const report = evaluate('inv(A)', scope());
        expect(report.label).toBe('A⁻¹');
        expect(describeParts(report)).toEqual(['-2 1; 3/2 -1/2', 'det(A) = -2']);
        expect(report.derivation?.split).toBe(2);
        expect(write(report.derivation?.start ?? [])).toBe('1 2 1 0; 3 4 0 1');
        expect(evaluate('A^-1', scope()).derivation).not.toBeNull();
        expect(evaluate('E·B', scope()).derivation).toBeNull();
    });

    it('zerlegt in LU und QR', () => {
        expect(compute('LU(A)')).toBe('A = L·U | L = 1 0; 3 1 | U = 1 2; 0 -2');
        expect(compute('LU(B)')).toBe(
            'P·B = L·U mit Zeilentausch P | P = 0 1; 1 0 | L = 1 0; 0 1 | U = 1 0; 0 1',
        );
        expect(compute('QR(A+B)')).toContain('(A + B) = Q·R');
        expect(compute('QR(B)')).toBe('B = Q·R mit orthogonalem Q | Q = 0 1; 1 0 | R = 1 0; 0 1');
    });

    it('beurteilt Eigenwerte', () => {
        expect(compute('eig(A)')).toBe('λ1 | λ1 | Diagonalisierbar');
        expect(compute('eig(A)', null, { A: read('2 1; 0 2') })).toContain('fehlen unabhängige');
        expect(compute('eig(A)', null, { A: read('0 -1; 1 0') })).toContain(
            'Nicht über den reellen',
        );
    });

    it('beschreibt den Kern', () => {
        expect(compute('kern(A)')).toBe('Nur der Nullvektor');
        expect(compute('kern(C)')).toBe('Basis des Kerns in Spalten | -2; 1');
    });

    it('löst Gleichungssysteme in allen drei Fällen', () => {
        expect(evaluate('solve(A,D)', scope()).label).toBe('A·x = D');
        expect(compute('solve(A,D)')).toBe('x = 1; 2');
        expect(compute('solve(C,D)', null, { D: read('3; 6') })).toBe(
            'Unendlich viele Lösungen: x = x₀ + K·t mit beliebigem t | x₀ = 3; 0 | K = -2; 1',
        );
        expect(compute('solve(C;D)')).toContain('Keine Lösung');
    });

    it('rechnet mit ANS weiter', () => {
        const { value } = evaluate('A⁻¹', scope());
        expect(compute('Ans·A', value)).toBe('1 0; 0 1');
        expect(compute('Ans+1', { type: 'scalar', value: 4 })).toBe('5');
    });

    it.each([
        ['', 'incomplete'],
        ['A+', 'incomplete'],
        ['det(A', 'incomplete'],
        ['A)', 'syntax'],
        ['A 2', 'syntax'],
        ['·A', 'syntax'],
        ['A$B', 'syntax'],
        ['solve(A)', 'syntax'],
        ['det(A,B)', 'syntax'],
        ['LU(A)+B', 'syntax'],
        ['('.repeat(500), 'syntax'],
        ['A+D', 'dimension'],
        ['D·A', 'dimension'],
        ['A+1', 'dimension'],
        ['A/B', 'dimension'],
        ['2^A', 'dimension'],
        ['det(D)', 'dimension'],
        ['D²', 'dimension'],
        ['D+E', 'dimension'],
        ['eig(D)', 'dimension'],
        ['solve(D,A²·D·D^T·D·0)', 'dimension'],
        ['det(3)', 'dimension'],
        ['det(E)', 'dimension'],
        ['2E', 'dimension'],
        ['√(A)', 'dimension'],
        ['C⁻¹', 'domain'],
        ['A^0,5', 'domain'],
        ['A^101', 'domain'],
        ['A/0', 'domain'],
        ['0^-1', 'domain'],
        ['√(-1)', 'domain'],
        ['cond(C)', 'domain'],
        ['10^400', 'overflow'],
        ['Ans', 'ans-unavailable'],
    ])('meldet „%s“ als %s', (source, code) => {
        const overrides = source.startsWith('solve(D,A²') ? { A: read('1') } : {};
        expect(() => evaluate(source, scope(null, overrides))).toThrow(
            expect.objectContaining({ code }) as Error,
        );
    });

    it('wirft für beliebige Eingaben höchstens erwartete Fehler', async () => {
        const fragment = fc.constantFrom(
            ...[
                'A',
                'B',
                'C',
                'D',
                'E',
                'Ans',
                '1',
                '2',
                ',',
                '.5',
                '+',
                '−',
                '·',
                '÷',
                '^',
                '(',
                ')',
            ],
            ...['ᵀ', '⁻¹', '²', 'det(', 'inv(', 'LU(', 'eig(', 'solve(', 'kern(', '√(', ' '],
        );
        const ans: Value = { type: 'scalar', value: rational(1n, 2n) };
        await fc.assert(
            fc.property(fc.array(fragment, { maxLength: 14 }), (fragments) => {
                try {
                    evaluate(fragments.join(''), scope(ans));
                } catch (error) {
                    expect(error).toBeInstanceOf(CalculatorError);
                }
            }),
            { numRuns: 2000 },
        );
    });
});

describe('print', () => {
    it.each([
        ['2*A*inv(B)+E', '2A·B⁻¹ + E'],
        ['A*(B-C)', 'A·(B − C)'],
        ['(A+B)^2', '(A + B)²'],
        ['A-(B-C)', 'A − (B − C)'],
        ['(A^T)^-1', 'Aᵀ⁻¹'],
        ['A^12', 'A¹²'],
        ['A^(1+1)', 'A^(1 + 1)'],
        ['-A B', '−A·B'],
        ['solve(2A, B+C)', '2A·x = (B + C)'],
        ['det(A)/2', 'det(A)÷2'],
        ["rang(a')", 'rg(Aᵀ)'],
    ])('setzt %s als %s', (source, expected) => {
        expect(print(parse(source))).toBe(expected);
    });

    it('bewahrt beim erneuten Einlesen die Bedeutung', async () => {
        const leaf = fc.constantFrom('A', 'B', '2', 'E', '0.5');
        const { expression } = fc.letrec<{ expression: string }>((tie) => ({
            expression: fc.oneof(
                { maxDepth: 4, withCrossShrink: true },
                leaf,
                fc
                    .tuple(
                        tie('expression'),
                        fc.constantFrom('+', '-', '·', '÷'),
                        tie('expression'),
                    )
                    .map(([a, operator, b]) => `(${a})${operator}(${b})`),
                tie('expression').map((a) => `-(${a})`),
                tie('expression').map((a) => `(${a})ᵀ`),
                tie('expression').map((a) => `(${a})^2`),
            ),
        }));
        const outcome = (source: string): string => {
            try {
                return compute(source);
            } catch (error) {
                return error instanceof CalculatorError ? error.code : 'Programmfehler';
            }
        };
        await fc.assert(
            fc.property(expression, (source) => {
                expect(outcome(print(parse(source)))).toBe(outcome(source));
            }),
            { numRuns: 500 },
        );
    });
});

describe('parseEntry', () => {
    it.each([
        ['', '0'],
        ['1/3', '1/3'],
        ['−0,25', '-1/4'],
        ['2/3+1', '5/3'],
        ['2^10', '1024'],
        ['√(9)', '3'],
        ['1E3', '1000'],
        ['sin(30)', '0.5'],
        ['√(16)+log(100)', '6'],
    ])('liest „%s“ als %s', (source, expected) => {
        expect(formatEntry(parseEntry(source, 'DEG'), 'fraction')).toBe(expected);
    });

    it('beachtet den Winkelmodus und meldet Unlesbares', () => {
        expect(parseEntry('sin(π÷2)', 'RAD')).toEqual(rational(1n));
        expect(isRational(parseEntry('π', 'DEG'))).toBe(false);
        for (const source of ['abc', 'A', '1/0', '2+']) {
            expect(() => parseEntry(source, 'DEG')).toThrow(CalculatorError);
        }
    });
});

describe('Ausgabe', () => {
    it('wählt eine lesbare Zahlendarstellung', () => {
        const long = rational(123_456_789n, 987_654_321n);
        expect(formatEntry(rational(3n, 2n), 'fraction')).toBe('3/2');
        expect(formatEntry(rational(3n, 2n), 'decimal')).toBe('1.5');
        expect(formatEntry(long, 'fraction')).toBe('≈ 0.125');
        expect(formatDecimal(rational(-(7n ** 400n)))).toMatch(/^-1\.\d+E\+338$/);
        expect(formatDecimal(rational(10n ** 400n))).toBe('1E+400');
    });

    it('schreibt Zellen so, dass sie unverändert wieder eingelesen werden', async () => {
        const entry: fc.Arbitrary<Entry> = fc.oneof(
            fc.tuple(fc.bigInt(), fc.bigInt({ min: 1n })).map(([n, d]) => rational(n, d)),
            fc
                .double({ noNaN: true, min: -1e6, max: 1e6 })
                .filter((value) => value % 1 !== 0 && Math.abs(value) > 1e-200),
        );
        await fc.assert(
            fc.property(entry, (value) => {
                const back = parseEntry(formatForEditing(value), 'DEG');
                if (isRational(value)) expect(back).toEqual(value);
                else expect(Number(formatDecimal(back))).toBe(Number(formatDecimal(value)));
            }),
        );
    });

    it('benennt Zeilenumformungen', () => {
        const [half, minusTwo] = [rational(1n, 2n), rational(-2n)];
        expect(formatOperation({ type: 'swap', row: 0, other: 2 }, 'fraction')).toBe('Z₁ ↔ Z₃');
        expect(formatOperation({ type: 'divide', row: 1, by: minusTwo }, 'fraction')).toBe(
            'Z₂ ÷ (-2)',
        );
        expect(
            formatOperation({ type: 'subtract', row: 1, factor: half, source: 0 }, 'fraction'),
        ).toBe('Z₂ − (1/2)·Z₁');
        expect(
            formatOperation({ type: 'subtract', row: 1, factor: minusTwo, source: 0 }, 'fraction'),
        ).toBe('Z₂ + 2·Z₁');
        expect(
            formatOperation(
                { type: 'subtract', row: 1, factor: rational(1n), source: 0 },
                'decimal',
            ),
        ).toBe('Z₂ − Z₁');
    });

    it('exportiert als Tabelle und LaTeX', () => {
        const inverse = evaluate('A⁻¹', scope());
        expect(reportToCells(inverse)).toEqual([['-2', '1'], ['1.5', '-0.5'], [''], ['-2']]);
        expect(reportToCells(evaluate('A/3', scope()))[0]).toEqual([
            '0.333333333333333',
            '0.666666666666667',
        ]);
        expect(toLatex(read('1 -1/2'), 'fraction')).toBe(
            '\\begin{pmatrix} 1 & -\\frac{1}{2} \\end{pmatrix}',
        );
        expect(reportToLatex(evaluate('LU(A)', scope()), 'fraction')).toContain(
            'L = \\begin{pmatrix} 1 & 0 \\\\ 3 & 1 \\end{pmatrix}',
        );
        const eigen = reportToLatex(evaluate('eig(A)', scope()), 'fraction');
        expect(eigen).toContain('\\lambda = (5 + \\sqrt{33})/2 \\approx 5.3722813');
        expect(reportToCells(evaluate('eig(B)', scope())).map((row) => row.join())).toEqual([
            '1',
            '',
            '1',
            '1',
            '',
            '-1',
            '',
            '-1',
            '1',
        ]);
    });
});

describe('parseTable', () => {
    const expected = [
        ['1', '2'],
        ['3', '4'],
    ];

    it.each([
        ['Tabulatoren', '1\t2\r\n3\t4\n'],
        ['Semikolon', '1;2\n3;4'],
        ['Komma', '1,2\n3,4'],
        ['Komma mit Leerzeichen', '1, 2\n3, 4'],
        ['Leerzeichen', ' 1  2\n 3  4'],
        ['Klammerschreibweise', '[1 2; 3 4]'],
        ['Python-Liste', '[[1, 2],\n [3, 4]]'],
    ])('liest %s', (_name, source) => {
        expect(parseTable(source)).toEqual(expected);
    });

    it('lässt Dezimalkommas und Einzelwerte unangetastet', () => {
        expect(parseTable('1,5\t2,5')).toEqual([['1,5', '2,5']]);
        expect(parseTable('1,5 2,5\n3 4')).toEqual([
            ['1,5', '2,5'],
            ['3', '4'],
        ]);
        expect(parseTable('42')).toEqual([['42']]);
        expect(parseTable('')).toEqual([]);
        expect(MATRIX_NAMES).toHaveLength(4);
    });
});
