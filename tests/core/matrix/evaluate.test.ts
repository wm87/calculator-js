import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import {
    evaluate,
    parseEntry,
    type Report,
    type Scope,
    type Value,
} from '../../../src/core/matrix/evaluate.ts';
import {
    entryToNumber,
    isRational,
    rounded,
    type Entry,
    type Matrix,
} from '../../../src/core/matrix/field.ts';
import {
    describeCount,
    formatDecimal,
    formatEntry,
    formatForEditing,
    formatForSheet,
    formatOperation,
    parseTable,
    reportToCells,
    reportToLatex,
    toLatex,
    writeEigenvalue,
    writeEntry,
} from '../../../src/core/matrix/format.ts';
import { rational } from '../../../src/core/exact/rational.ts';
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
    rows.map((row) => row.map((value) => writeEntry(value, 'fraction').text).join(' ')).join('; ');

function describeParts({ parts }: Report): string[] {
    return parts.map((part) => {
        const name = 'name' in part ? `${part.name} = ` : '';
        switch (part.type) {
            case 'matrix':
                return name + write(part.rows);
            case 'scalar':
                return name + writeEntry(part.value, 'fraction').text;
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

    it.each([
        ['A^-1ᵀ', '(A⁻¹)ᵀ', '-2 3/2; 1 -1/2'],
        ["A^-1'", '(A⁻¹)ᵀ', '-2 3/2; 1 -1/2'],
        ['A^-1^T', '(A⁻¹)ᵀ', '-2 3/2; 1 -1/2'],
        ['A^2ᵀ', '(A²)ᵀ', '7 15; 10 22'],
        ['A^(2)ᵀ', '(A²)ᵀ', '7 15; 10 22'],
        ['A^2^2', 'A^(2²)', '199 290; 435 634'],
        ['2^3^2', '2^(3²)', '512'],
        ['A¹²', 'A¹²', '138067399 201223170; 301834755 439902154'],
        ['A⁻²', 'A⁻²', '11/2 -5/2; -15/4 7/4'],
        ['50%A', '50%·A', '1/2 1; 3/2 2'],
        [',5A', ',5A', '1/2 1; 3/2 2'],
        ['A–B⋅B', 'A − B·B', '0 2; 3 3'],
        ['(1−1)·A+A^0', '(1 − 1)·A + A⁰', '1 0; 0 1'],
        ['(E−E)^0+A', '(E − E)⁰ + A', '2 2; 3 5'],
        ['√4A', '√(4)·A', '2 4; 6 8'],
        ['√√16', '√(√(16))', '2'],
        ['2√9', '2√(9)', '6'],
        ['solve(A,,5A)', 'A·x = ,5A', 'x = 1/2 0; 0 1/2'],
    ])('liest %s als %s', (source, label, expected) => {
        const report = evaluate(source, scope());
        expect(report.label).toBe(label);
        expect(describeParts(report).join(' | ')).toBe(expected);
        // Auch die Überschrift lässt sich wieder eingeben.
        if (!label.includes('=')) expect(compute(label)).toBe(expected);
    });

    it.each(['2π·A', '2πA', 'A/2e', '2e+3', '√2A', '2√3', '√2'])(
        'liest π, e und √ ohne Malzeichen: %s',
        (source) => {
            const { label } = evaluate(source, scope());
            expect(compute(label)).toBe(compute(source));
        },
    );

    it.each([
        ['2A', '√2·1E15 0; 0 1', '2828427100000000 0; 0 2'],
        ['2A', 'π 0; 0 1E-15', '6.2831853 0; 0 2E-15'],
        ['A⁻¹', 'π 0; 0 1E-16', '0.31830989 0; 0 10000000000000000 | det(A) = 3.1415927E-16'],
        ['rg(A)', 'π 0; 0 1E-16', '2'],
        [
            'A⁻¹·C',
            '√2·1E10 1E10; 1E10 3E10',
            '3.0839063E-11 6.1678126E-11; 5.6386979E-11 1.1277396E-10',
        ],
        ['solve(A,D)', '√2 0; 0 1', 'x = 707106780000000; 1', '1E15; 1'],
        [
            'solve(A,D)',
            '√2·1000000 1000000; 1000000 3000000',
            'x = 9.2517189E-10; -3.0839063E-10',
            '0.001; 0',
        ],
    ])(
        'rechnet gerundet auch bei weitem Wertebereich richtig: %s',
        (source, a, expected, d = '0') => {
            const overrides = { A: read(a), D: read(d) };
            expect(compute(source, null, overrides)).toBe(expected);
        },
    );

    const NUMERIC_NOTE = 'Numerisch bestimmt, denn die Einträge sind gerundet.';

    it('nennt gerundet Singuläres nicht bewiesen singulär', () => {
        const a = read('√2 1; 2 √2');
        expect(() => evaluate('A⁻¹', scope(null, { A: a }))).toThrow(
            'numerisch singulär (det ≈ 0)',
        );
        expect(() => evaluate('C⁻¹', scope())).toThrow('C ist singulär (det = 0)');
        expect(compute('det(A)', null, { A: a })).toBe('0');
        for (const [source, expected] of [
            ['rg(A)', '1'],
            ['ker(A)', 'Basis des Kerns in Spalten | -0.70710678; 1'],
            ['solve(A,D)', 'Keine Lösung: Das Gleichungssystem ist widersprüchlich.'],
        ] as const) {
            expect(compute(source, null, { A: a })).toBe(`${expected} | ${NUMERIC_NOTE}`);
        }
        // Voller Rang ist auch mit gerundeten Zahlen bewiesen.
        expect(compute('rg(A)', null, { A: read('√2 1; 1 √2') })).toBe('2');
        expect(() => evaluate('cond(A)', scope(null, { A: a }))).toThrow('im Rahmen der Rundung');
    });

    it.each([
        // Mit genauem √2 widerspricht sich das System, und die zweite Spalte hat einen Pivot.
        ['solve(A,D)', '1; 1', '√2; 1.41421356237309505'],
        ['solve(A,D)', '1 1; 1 2; 1 3', '≈2.0; ≈3.0; ≈4.1'],
        ['RREF(A)', '1 √2 0; 1 1.41421356237309505 1'],
        ['LU(A)', '1 √2 0; 1 1.41421356237309505 1'],
        ['QR(A)', '1 √2; 1 1.41421356237309505'],
        ['QR(A)', '≈2.00 ≈4.00; ≈1.00 ≈2.00'],
        // Der Hinweis gilt auch, wenn die Entscheidung nur ein Zwischenschritt war.
        ['rg(A)+1', '≈1.0 ≈1.0; ≈1.0 ≈1.0'],
        ['2rg(A)', '√2 1; 1 1/√2'],
        ['2RREF(A)', '≈1.0 ≈1.0; ≈1.0 ≈1.0'],
        ['Kern(A)', '≈1.0 ≈1.0; ≈1.0 ≈1.0'],
    ])('nennt %s zu %s numerisch bestimmt', (source, a, d = '1; 1') => {
        const { parts } = evaluate(source, scope(null, { A: read(a), D: read(d) }));
        const notes = parts.filter((part) => part.type === 'text' && part.text === NUMERIC_NOTE);
        expect(notes).toHaveLength(1);
    });

    it.each([
        ['solve(A,D)', '√2 1; 1 2'],
        ['solve(A,D)', '√2 0; 0 1; 0 0', '1; 3; 0'],
        ['RREF(A)', '√2 1 0; 1 1 1'],
        ['RREF(A)', '√2 0 0; 0 0 1'],
        ['rg(A)', '1 √2 0; 1 1.41421356237309505 1'],
        ['rg(A)', '√2 0; 0 0'],
        ['LU(A)', '√2 1; 1 2'],
        ['QR(A)', '√2 1; 1 2'],
        ['Kern(A)', '√2 1; 1 2'],
        ['A⁻¹', '√2 1; 1 2'],
    ])('nennt %s zu %s bewiesen', (source, a, d = '1; 1') => {
        expect(compute(source, null, { A: read(a), D: read(d) })).not.toContain('Numerisch');
    });

    it('zeigt nur nahe bei null ≈ 0 und nennt sonst den Bereich', () => {
        const of = (source: string, a: string): string => {
            const { value } = evaluate(source, scope(null, { A: read(a) }));
            return value?.type === 'scalar' ? formatEntry(value.value, 'fraction') : '';
        };
        expect(of('det(A)', '√2 1 0; 1 0.70710678118654752 1; 1 0.70710678118654752 2')).toBe(
            '≈ 0',
        );
        // Zu klein für eine Gleitkommazahl ist erst recht nahe bei null.
        for (const source of ['det(A)', '10^-200*10^-200', '√(2)*10^-200*10^-200']) {
            expect(of(source, '√2*1E-200 0; 0 √2*1E-200')).toBe('≈ 0');
        }
        const vague = '≈1.0 ≈1.0 ≈2.0; ≈1.0 ≈1.0 ≈3.0; ≈1.0 ≈1.0 ≈5.0';
        for (const [source, a, range] of [
            ['det(A)', vague, 'zwischen −1.2 und 1.2'],
            ['cond(A)', '≈1.0 ≈1.0; ≈1.0 ≈1.3', 'zwischen 8.6 und 59'],
            ['(≈0.1)^(-2)', '1', 'zwischen 44 und 400'],
            // Der Zuschlag für die Rundung in den Schranken gehört nicht in den Bereich.
            ['≈1-≈1', '1', 'zwischen −1 und 1'],
            ['≈3-≈2', '1', 'zwischen 0 und 2'],
            ['(≈1.4)^50', '1', 'zwischen 3200000 und 120000000'],
            ['100000000√(det(A))', '√2 1; 1 0.7071067811865476', 'zwischen −4.2 und 4.2'],
        ] as const) {
            expect(() => of(source, a)).toThrow(range);
        }
        expect(() => of('cond(A)', '√2 1; 1 1/√2')).toThrow('im Rahmen der Rundung');
        expect(() => of('cond(A)', '1 1; 1 1')).toThrow('die Kondition ist unendlich');
    });

    it.each([
        '√2 0 1; √2 0 1; 1 0 2',
        '√2 1 1; 2 √2 1; 0 0 0',
        '√2 √2 0; √2 √2 0; 1 1 0',
        '≈1.0 ≈1.0 0; ≈1.0 ≈1.0 0; ≈1.0 ≈1.0 0',
        '≈0.0 0; ≈0.0 0',
        // Zwei Zeilen teilen sich eine einzige Spalte.
        '≈0.0 0 0; ≈0.0 0 0; 1 √2 3',
    ])('beweist, dass die Determinante von %s null ist', (a) => {
        expect(compute('det(A)', null, { A: read(a) })).toBe('0');
        expect(compute('det(A)+1', null, { A: read(a) })).toBe('1');
    });

    const writeQr = (a: string): string[] =>
        evaluate('QR(A)', scope(null, { A: read(a) })).parts.flatMap((part) => {
            if (part.type !== 'matrix') return [];
            const rows = part.rows.map((row) =>
                row.map((entry) => formatEntry(entry, 'fraction').replace('≈ ', '≈')).join(' '),
            );
            return [rows.join('; ')];
        });

    it.each([
        // Eine obere Dreiecksmatrix zerlegt sich bis auf Vorzeichen in E und sich selbst.
        ['1 √2; 0 1', '1 0; 0 1', '1 ≈1.4142136; 0 1'],
        ['√2 1; 0 -1', '1 0; 0 -1', '≈1.4142136 1; 0 1'],
        ['≈1.0 ≈2.0; 0 ≈3.0', '1 0; 0 1', '≈1 ≈2; 0 ≈3'],
        ['0 √2; ≈-4.68 -1', '0 1; -1 0', '≈4.7 1; 0 ≈1.4142136'],
        // Die ersten beiden Vektoren füllen die ersten beiden Zeilen schon aus.
        [
            '1 1 √2; 1 -1 0; 0 0 2',
            '≈0.70710678 ≈0.70710678 0; ≈0.70710678 ≈-0.70710678 0; 0 0 1',
            '≈1.4142136 0 ≈1; 0 ≈1.4142136 ≈1; 0 0 2',
        ],
        // An den ersten Spalten ändern die gerundeten danach nichts.
        ['3 √2; 4 1', '3/5 ≈0.8; 4/5 ≈-0.6', '5 ≈1.6485281; 0 ≈0.53137085'],
    ])('zeigt in der QR-Zerlegung von %s, was bewiesen ist', (a, q, r) => {
        expect(writeQr(a)).toEqual([q, r]);
    });

    it('zeigt kleine Reste in Q als ≈ 0', () => {
        // Die zweite Spalte ist bis auf ein Vielfaches der ersten (1/2, 0, -√3/2).
        const [q = ''] = writeQr('√3 2 1/2; 2 √3 -1; 1 0 0');
        expect(q.split('; ')[1]).toBe('≈0.70710678 ≈0 ≈-0.70710678');
    });

    it.each([
        ['norm(A)', '1E10 1', '≈ 10000000000'],
        ['cond(A)', '1E10 1; 0 1E-3', '≈ 10000000000000'],
        ['norm(A)', '3 4', '5'],
    ])('kennzeichnet gerundete Wurzeln: %s zu %s', (source, a, expected) => {
        const { value } = evaluate(source, scope(null, { A: read(a) }));
        expect(value?.type === 'scalar' && formatEntry(value.value, 'fraction')).toBe(expected);
    });

    it.each([
        ['√2*1E200 0; 0 √2*1E200', 'det(A) ist zu groß für die Anzeige.', '7.0710678E-201'],
        [
            '√2*1E-200 0; 0 √2*1E-200',
            'det(A) ist nicht null, aber zu klein für die Anzeige.',
            '7.0710678E+199',
        ],
    ])('zeigt die Inverse auch ohne darstellbare Determinante: %s', (a, text, entry) => {
        expect(compute('A⁻¹', null, { A: read(a) })).toBe(`${entry} 0; 0 ${entry} | ${text}`);
    });

    it('bricht bei langen Brüchen ab, bevor es Sekunden dauert', () => {
        const long = (digits: number): Matrix =>
            Array.from({ length: 8 }, (_, r) =>
                Array.from({ length: 8 }, (__, c) => {
                    const part = (seed: number): bigint =>
                        (BigInt(seed * (8 * r + c) + 7) ** 97n % 10n ** BigInt(digits)) + 1n;
                    return rational(part(101), part(211));
                }),
            );
        const stepsOf = (source: string, digits: number): number => {
            const before = spentSteps();
            const rows = long(digits);
            const run = () => evaluate(source, scope(null, { A: rows, B: rows }));
            if (digits > 20 || source.length > 10) expect(run).toThrow('zu lang');
            else expect(run).not.toThrow();
            return spentSteps() - before;
        };
        expect(stepsOf('A⁻¹', 20)).toBeLessThan(1_500_000);
        // Schon ein einzelner Posten darf das Budget nicht weit überziehen.
        expect(stepsOf('A⁻¹', 100)).toBeLessThan(2_600_000);
        expect(stepsOf(Array(26).fill('A').join('·'), 3)).toBeLessThan(2_600_000);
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

    const eigen = (a: string): string[] =>
        evaluate('eig(A)', scope(null, { A: read(a) })).parts.map((part) =>
            part.type === 'eigenvalue'
                ? writeEigenvalue(part.eigenvalue, 'fraction').text
                : part.type === 'text'
                  ? part.text
                  : '',
        );
    const NOT_REAL = 'Nicht über den reellen Zahlen diagonalisierbar';
    const UNDECIDED = 'Ob sie diagonalisierbar ist, lassen die gerundeten Einträge offen.';

    it.each([
        [
            '210000 0 0; 0 0.0002 0.0001; 0 0.0001 0.0001',
            ['210000', '(3 + √5)/20000 ≈ 0.0002618034', '(3 - √5)/20000 ≈ 0.000038196601'],
            'Diagonalisierbar',
        ],
        [
            '2 0 0 0; 0 1 2 0; 0 1 1 0; 0 0 0 210000000000',
            ['210000000000', '1 + √2 ≈ 2.4142136', '2', '1 - √2 ≈ -0.41421356'],
            'Diagonalisierbar',
        ],
        ['1000000 0 0; 0 0 -0.0001; 0 0.0001 0', ['1000000', 'i/10000', '-i/10000'], NOT_REAL],
        [
            '10000000000 0 0; 0 2 1; 0 1 3',
            ['10000000000', '(5 + √5)/2 ≈ 3.618034', '(5 - √5)/2 ≈ 1.381966'],
            'Diagonalisierbar',
        ],
        [
            '0 1 0 0; -2 0 0 0; 0 0 0 1; 0 0 -3 0',
            ['i√3 ≈ 1.7320508i', '-i√3 ≈ -1.7320508i', 'i√2 ≈ 1.4142136i', '-i√2 ≈ -1.4142136i'],
            NOT_REAL,
        ],
        ['0 -10007; 10007 0', ['10007i', '-10007i'], NOT_REAL],
        [
            '0 2 0 0; 1 0 0 0; 0 0 0 2; 0 0 1 0',
            ['√2 ≈ 1.4142136', '-√2 ≈ -1.4142136'],
            'Diagonalisierbar',
        ],
        ['√2 1 0; 0 √2 0; 0 0 3', ['3', '1.4142136'], UNDECIDED, NUMERIC_NOTE],
        // Eigenwerte √2 ± 10⁻¹⁷; symmetrisch ist die Matrix bewiesen, denn die Brüche sind gleich.
        ['√2 1/10^17; 1/10^17 √2', ['1.4142136'], 'Diagonalisierbar', NUMERIC_NOTE],
        [
            '√2 √2/10^18; √2/10^18 √2',
            ['1.4142136'],
            'Diagonalisierbar, falls die Matrix genau symmetrisch ist.',
            NUMERIC_NOTE,
        ],
        ['√2 1; 1/10^30 √2', ['1.4142136'], UNDECIDED, NUMERIC_NOTE],
        [
            '≈3.0 ≈0.2 ≈2.5; ≈0.4 ≈-1.0 ≈3.3; ≈2.0 ≈0.2 ≈-3.3',
            ['4', '-0.94 ± 0.14', '-4'],
            'Diagonalisierbar',
        ],
        ['√2 0; 0 √2', ['1.4142136'], 'Diagonalisierbar', NUMERIC_NOTE],
        // Kleine Eigenwerte neben großen Einträgen verlieren keine Ziffern.
        ['√2 1; 2 3', ['3.8284271', '0.58578644'], 'Diagonalisierbar'],
        [
            '1 3 1; √2 √3 1/2; √3 1/2 0',
            ['3.8904759', '-0.012376548', '-1.1460485'],
            'Diagonalisierbar',
        ],
        // Eigenwerte einer Dreiecksmatrix sind die Einträge der Diagonale, hier immer verschiedene.
        ['≈2.0 ≈1.0; 0 ≈2.3', ['2', '2'], 'Diagonalisierbar'],
        ['≈1.2 0; 0 ≈3', ['3', '1'], 'Diagonalisierbar'],
        ['π 1; 1 2', ['3.7222339', '1.4193588'], 'Diagonalisierbar'],
        [
            '-7 0 -6; 0 -8 5; 0 -3 7',
            ['(-1 + √165)/2 ≈ 5.9226163', '(-1 - √165)/2 ≈ -6.9226163', '-7'],
            'Diagonalisierbar',
        ],
        [
            '10 0 0; 0 10 -1; 0 1 0',
            ['10', '5 + 2√6 ≈ 9.8989795', '5 - 2√6 ≈ 0.10102051'],
            'Diagonalisierbar',
        ],
    ])('bestimmt die Eigenwerte von %s', (a, values, ...verdict) => {
        expect(eigen(a)).toEqual([...values, ...verdict]);
    });

    it('hält einen gerundeten mehrfachen Eigenwert für reell', () => {
        // √2 mal eine ganze Matrix mit einem einzigen Jordankästchen der Größe 6 zu 1
        const rows =
            '1 0 0 0 -1 0; 0 1 1 0 -1 0; 0 0 0 1 2 1; 0 1 0 1 1 0; 0 0 -1 0 3 1; 0 0 1 0 -2 0';
        const [value, ...others] = eigen(rows.replace(/-?\d/g, '$&√2'));
        expect(value).toMatch(/^1(\.4)?/);
        expect(value).not.toContain('i');
        expect(others).toEqual([UNDECIDED, NUMERIC_NOTE]);
    });

    it('trennt acht Eigenwerte, die sich erst in der 40. Stelle unterscheiden', () => {
        const rows = Array.from({ length: 8 }, (_, r) =>
            Array.from({ length: 8 }, (__, c) => ['1', '1E-40'][Math.abs(r - c)] ?? '0').join(' '),
        );
        const values = eigen(rows.join('; '));
        expect(values).toHaveLength(9);
        expect(values.at(-1)).toBe('Diagonalisierbar');
    });

    it('zeigt bei schiefsymmetrischen Matrizen nie einen Realteil', async () => {
        const value = fc.integer({ min: -5, max: 5 });
        await fc.assert(
            fc.property(fc.array(value, { minLength: 6, maxLength: 6 }), (upper) => {
                const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = upper;
                const values = eigen(
                    `0 ${a} ${b} ${c}; ${-a} 0 ${d} ${e}; ${-b} ${-d} 0 ${f}; ${-c} ${-e} ${-f} 0`,
                );
                for (const text of values.slice(0, -1))
                    expect(text).toMatch(/^0$|^[^ ]*i(√\d+)?( ≈|$)/);
            }),
        );
    });

    it.each([
        ['cond(A)', '1E-34 0 0; 0 2E-34 0; 0 0 5E-34', '5'],
        ['cond(A)', '1E-170 0; 0 1E-170', '1'],
        ['cond(A)', '1 0 0; 0 0 1; 0 3 1', '3.3699241'],
        ['norm(A)', '1E-170 0; 0 1E-170', '1E-170'],
        ['norm(A)', '1E155', '1E+155'],
        ['norm(A)', '1E60 1E60; 1E60 2E60', '2.618034E+60'],
        ['cond(A)', '1E100 1E100; 1E100 2E100', '6.854102'],
        ['cond(A)', '1 0 0; 0 1E-8 0; 0 0 1E-9', '1000000000'],
        ['norm(A)', '1E-34 2E-34 0; 2E-34 3E-34 1E-34; 0 1E-34 1E-34', '4.4494897E-34'],
        ['cond(A)', '1E-34 2E-34 0; 2E-34 3E-34 1E-34; 0 1E-34 1E-34', '9.8989795'],
        [
            'cond(A)',
            '1E40 2E40 0 0; 3E40 4E40 1E40 0; 0 1E40 2E40 1E40; 0 0 1E40 3E40',
            '11.975382',
        ],
    ])('%s bleibt bei großen und kleinen Einträgen richtig: %s', (source, a, expected) => {
        expect(compute(source, null, { A: read(a) })).toBe(expected);
    });

    it.each([
        ['e^500·e^500', '1'],
        ['e^500·e^500 − e^500·e^500', '1'],
        ['e^500·e^500·E + A', '1'],
        ['det(A)', 'π·1E200 0; 0 1E200'],
        ['sp(A)', '√2·1E308 0; 0 1.7E308'],
        ['A·A', 'π·1E200'],
        ['(((2^100)^100)^100)^100', '1'],
    ])('meldet einen Überlauf statt ∞ oder NaN: %s', (source, a) => {
        expect(() => evaluate(source, scope(null, { A: read(a) }))).toThrow('Ergebnis zu groß');
    });

    it('bricht wiederholtes Quadrieren ab, bevor es spürbar dauert', () => {
        let ans: Value | null = { type: 'matrix', rows: read('2 1; 1 3') };
        const lengths: number[] = [];
        expect(() => {
            for (let press = 0; press < 40; press += 1) {
                ans = evaluate('Ans·Ans', scope(ans)).value;
                if (ans?.type !== 'matrix') throw new Error('Matrix erwartet');
                const [entry] = ans.rows[0] ?? [];
                if (entry !== undefined && isRational(entry)) lengths.push(String(entry.n).length);
            }
        }).toThrow('Ergebnis zu groß');
        expect(Math.max(...lengths)).toBeLessThan(4000);
        const long = '7'.repeat(700);
        const rows = Array.from({ length: 8 }, (_, r) =>
            Array.from({ length: 8 }, (__, c) =>
                rational(BigInt(`${long}${r}${c * c}`), BigInt(`${r + c}1`)),
            ),
        );
        expect(() => evaluate('eig(A)', scope(null, { A: rows }))).toThrow('zu lang');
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
        expect(compute('Ans+1', { type: 'scalar', value: rational(4n) })).toBe('5');
    });

    it.each([
        ['', 'incomplete'],
        ['A+', 'incomplete'],
        ['det(A', 'incomplete'],
        ['A)', 'syntax'],
        ['A 2', 'syntax'],
        ['A2', 'syntax'],
        ['(1/2)3', 'syntax'],
        ['²A', 'syntax'],
        ['A,5', 'syntax'],
        [`A${'+A'.repeat(5000)}`, 'syntax'],
        [`2${'^2'.repeat(5000)}`, 'syntax'],
        [`${'√'.repeat(500)}4`, 'syntax'],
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
        ['0^0', 'domain'],
        ['0^(2−2)', 'domain'],
        ['√(-1)', 'domain'],
        ['cond(C)', 'domain'],
        ['det A', 'syntax'],
        ['rg A', 'syntax'],
        ['A inv', 'syntax'],
        ['A^Tr', 'syntax'],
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

describe('Funktionen ohne Klammern', () => {
    it.each([
        ['det A', 'Funktionen brauchen Klammern: det(…)'],
        ['Kern A', 'Funktionen brauchen Klammern: Kern(…)'],
        ['RREF', 'Funktionen brauchen Klammern: RREF(…)'],
        ['detA', 'Funktionen brauchen Klammern: det(…)'],
        ['solve A', 'Funktionen brauchen Klammern: solve(A; B)'],
        ['foo(A)', 'Unbekanntes Zeichen: f'],
    ])('erklärt „%s“', (source, message) => {
        expect(() => evaluate(source, scope())).toThrow(message);
    });

    it('liest Matrizen vor einer Klammer weiter als Produkt', () => {
        expect(compute('AB(A + B)')).toBe(compute('A·B·(A + B)'));
        expect(compute('Adet(B)')).toBe(compute('A·det(B)'));
    });

    it.each(['rg', 'rang', 'RREF', 'det'])('liest A^T%s(B) als Produkt mit Aᵀ', (name) => {
        expect(compute(`A^T${name}(B)`)).toBe(compute(`Aᵀ·${name}(B)`));
        // Für sich ist Tr dagegen die Spur.
        expect(compute('A^Tr(E·B)')).toBe(compute('A^(sp(B))'));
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
        const leaf = fc.constantFrom('A', 'B', '2', 'E', '0.5', 'π', 'e', '√(2)', '50%');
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
        ['sin(30)', '1/2'],
        ['√(16)+log(100)', '6'],
        ['50%', '1/2'],
        ['0.1%', '1/1000'],
        ['√9/2', '3/2'],
        ['3!/4', '3/2'],
        ['cos(60)', '1/2'],
        ['2e+3', '≈ 8.4365637'],
        ['1e5', '≈ 13.591409'],
        ['2E+3', '2000'],
        ['≈1.41', '≈ 1.4'],
        ['2·(≈1.4142135623731)', '≈ 2.8284271'],
        ['sin(≈30)', '≈ 0.5'],
        ['ln((≈1.414213562373095))', '≈ 0.34657359'],
        ['1+log(≈8.00; 2)', '≈ 4'],
        ['≈−1.41', '≈ -1.4'],
        ['≈–1.41', '≈ -1.4'],
        ['≈2.00E–3', '≈ 0.002'],
        // Was für jede Zahl im Rahmen dasselbe ergibt, ist genau bekannt.
        ['floor(≈2.3)', '2'],
        ['round(≈-2.3)', '-2'],
        ['sgn(≈0.05)', '1'],
        ['2.3−floor(≈2.3)', '3/10'],
        ['min(≈2.3; 1; 7)', '1'],
        ['7 mod ≈3.10', '≈ 0.8'],
        ['max(≈2.3; 2.31)', '≈ 2.3'],
        ['sin(≈3.1)', '≈ 0.05'],
        // Auch gestreckt bleibt eine kleine Zahl klein.
        ['arctan(≈0.000)', '≈ 0'],
        ['arcsin(≈0.00000)', '≈ 0'],
        ['sinh(3*(≈0.000))', '≈ 0'],
        ['cos(≈90.0)', '≈ 0'],
        ['sin(3600·(≈1.0000))', '≈ 0'],
    ])('liest „%s“ als %s', (source, expected) => {
        expect(formatEntry(parseEntry(source, 'DEG'), 'fraction')).toBe(expected);
    });

    it.each(['2e_5', '_2e3', '_2e+3', '_1,5e2', '_2e_3', '_2E3', '3_≈1.00'])(
        'liest %s mit jedem Minuszeichen wie in STD',
        (pattern) => {
            const [hyphen, ...others] = ['-', '−', '–'].map((sign) =>
                parseEntry(pattern.replaceAll('_', sign), 'DEG'),
            );
            for (const entry of others) expect(entry).toEqual(hyphen);
            if (hyphen === undefined || pattern.includes('≈')) return;
            const source = pattern.replaceAll('_', '-').replace(',', '.');
            const [mantissa = '', rest = ''] = source.split('e');
            const expected = source.includes('e')
                ? Number(mantissa) * Math.E * (/^\d/.test(rest) ? Number(rest) : 1) +
                  (/^\d/.test(rest) ? 0 : Number(rest))
                : Number(source);
            expect(entryToNumber(hyphen)).toBeCloseTo(expected, 10);
        },
    );

    it('liest auch hinter ≈ nur das große E als Zehnerexponenten', () => {
        expect(entryToNumber(parseEntry('≈2e3', 'DEG'))).toBeCloseTo(6 * Math.E, 10);
        expect(entryToNumber(parseEntry('≈2E3', 'DEG'))).toBe(2000);
    });

    it.each([
        '1≈',
        '3 ≈',
        '≈',
        '≈≈1',
        '1≈2',
        '(1)≈2',
        '≈1.5.2',
        'sin(≈1)·cos(≈1)',
        'y+sin(≈1)',
        'yzwj·sin(≈1)',
    ])('lehnt „%s“ ab, statt das ≈ zu übergehen', (source) => {
        expect(() => parseEntry(source, 'DEG')).toThrow(CalculatorError);
    });

    it.each([
        ['sin(≈30)', Math.sin, Math.PI / 180, 30, 0.5],
        ['cos(≈0E-3)', Math.cos, Math.PI / 180, 0, 5e-4],
        ['ln(≈2.50)', Math.log, 1, 2.5, 5e-3],
        ['exp(≈-3.0)', Math.exp, 1, -3, 0.05],
        ['∛(≈8.0)', Math.cbrt, 1, 8, 0.05],
    ])('führt die Unsicherheit durch die Funktion: %s', (source, compute, unit, center, error) => {
        const entry = parseEntry(source, 'DEG');
        if (isRational(entry)) throw new Error('Gerundetes wurde exakt');
        const deviations = Array.from({ length: 101 }, (_, step) =>
            Math.abs(compute((center + error * (step / 50 - 1)) * unit) - entry.value),
        );
        const largest = Math.max(...deviations);
        expect(entry.error).toBeGreaterThanOrEqual(largest);
        expect(entry.error).toBeLessThan(1.5 * largest + 1e-14);
    });

    it.each([
        'tan(≈1E2)',
        'sin(≈1E3)',
        'sin(14400·(≈1.0))',
        '0.001sin(14400·(≈1.0))',
        // An den Rändern, in der Mitte und dazwischen steht dieser Sinus immer auf ½.
        'floor(10sin(14400·(≈1.0)+30.5))',
        'max(sin(14400·(≈1.0)+30); 0.1)',
        'floor(≈2.0)',
        'sgn(≈0.0)',
        '≈6.0 mod 3',
        'ln(≈0E-15)',
        '(≈3)!',
        '≈1E400',
        '≈9E308',
    ])('rät bei %s keinen Wert', (source) => {
        expect(() => parseEntry(source, 'DEG')).toThrow(CalculatorError);
    });

    it.each([
        // Hier hülfe auch die genaue Zahl nicht.
        ['ln(≈-2)', 'Logarithmus nur für Werte > 0'],
        ['2·lg(1-≈3)', 'Logarithmus nur für Werte > 0'],
        ['exp(≈2000)', 'zu groß'],
        // Hier schon: Mit einem Teil der Zahlen im Rahmen geht es.
        ['ln(≈0.00)', 'zu ungenau'],
        ['7 mod ≈0.0', 'zu ungenau'],
        ['tan(≈90)', 'zu ungenau'],
        // Auch wenn es gerade in der Mitte und an beiden Rändern nicht geht
        ['log(log((≈0) mod 1.5; 2); 3)', 'zu ungenau'],
        ['1.5/(7 mod (≈0))', 'zu ungenau'],
        ['0^sin(≈30)', 'zu ungenau'],
        // Der Term dazu vereinfacht sich zu einem, der überall erklärt ist.
        ['0·ln(≈-2)', 'Logarithmus nur für Werte > 0'],
        ['(ln(≈-2))^0', 'Logarithmus nur für Werte > 0'],
        ['floor(exp(ln(≈-2.3)))', 'Logarithmus nur für Werte > 0'],
        ['(√(sin(≈-30)))²', 'Nicht definiert'],
        ['0/sin(≈0.0)', 'zu ungenau'],
        ['0 mod ≈0.0', 'zu ungenau'],
        ['sin(≈0.0)^0', 'zu ungenau'],
        ['1/(1/ln(≈1.0))', 'zu ungenau'],
    ])('nennt zu %s den wahren Grund', (source, reason) => {
        expect(() => parseEntry(source, 'DEG')).toThrow(reason);
    });

    it.each<[string, (x: number) => boolean]>([
        ['exp(ln(…))', (x) => x > 0],
        ['10^lg(…)', (x) => x > 0],
        ['(√(1·abs(1)·…))²', (x) => x >= 0],
        ['sin(arcsin(…))', (x) => Math.abs(x) <= 1],
        ['cos(arccos(…))', (x) => Math.abs(x) <= 1],
    ])(
        'gibt %s nur einen Wert, wo das Innere im ganzen Rahmen erklärt ist',
        async (source, has) => {
            await fc.assert(
                fc.property(
                    fc.integer({ min: -250, max: 250 }),
                    fc.constantFrom(1, 2),
                    (n, digits) => {
                        const text = (n / 100).toFixed(digits);
                        const compute = () => parseEntry(source.replace('…', `≈${text}`), 'DEG');
                        const [value, error] = [Number(text), 0.5 * 10 ** -digits];
                        // Genau auf dem Rand entschiede die Rundung.
                        const isInside = [-1.001, 1.001].every((share) =>
                            has(value + share * error),
                        );
                        const isCrossing = [-0.999, 0.999].some(
                            (share) => !has(value + share * error),
                        );
                        if (isInside) expect(entryToNumber(compute())).toBeCloseTo(value, 10);
                        else if (isCrossing) expect(compute).toThrow(CalculatorError);
                    },
                ),
            );
        },
    );

    it('rechnet weiter, wo erst die Gleitkommazahl über- oder unterläuft', () => {
        expect(formatEntry(parseEntry('ln(exp(≈2000))', 'DEG'), 'decimal')).toBe('≈ 2000');
        expect(formatEntry(parseEntry('ln(exp(≈-2000))', 'DEG'), 'decimal')).toBe('≈ -2000');
    });

    it('beachtet den Winkelmodus und meldet Unlesbares', () => {
        expect(parseEntry('sin(π÷2)', 'RAD')).toEqual(rational(1n));
        expect(isRational(parseEntry('π', 'DEG'))).toBe(false);
        for (const source of ['abc', 'A', '1/0', '2+', '0^0', '(1−1)^0', '≈1·A', '≈', 'Ans']) {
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
                .tuple(
                    fc.double({ noNaN: true, min: -1e6, max: 1e6 }),
                    fc.double({ noNaN: true, min: 1e-16, max: 10 }),
                )
                .map(([value, accuracy]) => rounded(value, Math.abs(value) * accuracy + 1e-300)),
        );
        await fc.assert(
            fc.property(entry, (value) => {
                const back = parseEntry(formatForEditing(value), 'DEG');
                if (isRational(value)) {
                    expect(back).toEqual(value);
                    return;
                }
                if (isRational(back)) throw new Error('Gerundetes wurde exakt');
                // Der wahre Wert liegt auch in den neuen Schranken.
                const distance = Math.abs(back.value - value.value) + value.error;
                expect(distance).toBeLessThanOrEqual(back.error * (1 + 1e-9));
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

    it('kennzeichnet gerundete Zahlen im Rechenweg', () => {
        const third = rational(1n, 3n);
        const write = (by: Entry, style: 'decimal' | 'fraction'): string[] => [
            formatOperation({ type: 'divide', row: 1, by }, style),
            formatOperation({ type: 'subtract', row: 0, factor: by, source: 1 }, style),
        ];
        expect(write(third, 'fraction')).toEqual(['Z₂ ÷ (1/3)', 'Z₁ − (1/3)·Z₂']);
        expect(write(third, 'decimal')).toEqual(['Z₂ ÷ (≈ 0.33333333)', 'Z₁ − (≈ 0.33333333)·Z₂']);
        expect(write(rational(-1n, 3n), 'decimal')).toEqual([
            'Z₂ ÷ (≈ -0.33333333)',
            'Z₁ + (≈ 0.33333333)·Z₂',
        ]);
        expect(write(rational(1234563049380n, 1234567n), 'fraction')).toEqual([
            'Z₂ ÷ (≈ 999996.8)',
            'Z₁ − (≈ 999996.8)·Z₂',
        ]);
        // ≈ 1 ist keine 1, der Faktor bleibt also stehen.
        expect(write(rounded(1, 0.05), 'decimal')).toEqual(['Z₂ ÷ (≈ 1)', 'Z₁ − (≈ 1)·Z₂']);
    });

    it('nennt nicht trennbare Eigenwerte nicht mehrfach', () => {
        const [group, double] = ['√2 1; 0 √2', '2 1; 0 2'].map((a) => {
            const [part] = evaluate('eig(A)', scope(null, { A: read(a) })).parts;
            return part?.type === 'eigenvalue' ? describeCount(part.eigenvalue) : '';
        });
        expect(group).toBe('2 Eigenwerte, im Rahmen der Rundung nicht zu trennen');
        expect(double).toBe('Vielfachheit 2');
    });

    it('schreibt Schranken an Werte, von denen keine Ziffer feststeht', () => {
        const eigenvalue = {
            re: rounded(3.8, 1.1),
            im: rounded(2.1, 1.1),
            multiplicity: 1,
            vectors: null,
        };
        expect(writeEigenvalue(eigenvalue, 'decimal').text).toBe('3.8 + 2.1i ± 1.1');
        const part = { type: 'eigenvalue', eigenvalue } as const;
        const report = { label: '', value: null, parts: [part], derivation: null };
        // In einer Tabelle ist das Text; mit 3.8 allein rechnete jemand weiter.
        expect(reportToCells(report)).toEqual([['3.8 + 2.1i ± 1.1']]);
        expect(reportToLatex(report, 'decimal')).toBe('\\lambda \\approx 3.8 + 2.1i \\pm 1.1');
        expect(formatForSheet(rounded(3.8, 3.1))).toBe('3.8 ± 3.1');
        expect(formatForSheet(rounded(3.8, 0.01))).toBe('3.8');
        // Eine Wurzel aus exakten Zahlen verliert beim Kopieren keine Stelle.
        const [first] = reportToCells(evaluate('QR(A)', scope(null, { A: read('1 0; 1 1') })));
        expect(first).toEqual(['0.707106781186548', '-0.707106781186548']);
    });

    it.each([
        ['1234567', 'decimal', '1234567', true],
        ['123456789', 'decimal', '123456789', true],
        ['1234567890123.5', 'fraction', '1234567900000', false],
        ['1/3', 'decimal', '0.33333333', false],
        ['1/3', 'fraction', '1/3', true],
        ['1/8', 'decimal', '0.125', true],
        ['√2', 'fraction', '1.4142136', false],
        ['1E-305', 'decimal', '1E-305', true],
    ] as const)(
        'kennzeichnet %s als %s genau dann, wenn gerundet wurde',
        (source, style, text, isExact) => {
            const entry = parseEntry(source, 'DEG');
            expect(writeEntry(entry, style)).toEqual({ text, isExact });
            expect(formatEntry(entry, style)).toBe(isExact ? text : `≈ ${text}`);
        },
    );

    it('zeigt von null verschiedene Zahlen nie als 0', () => {
        expect(compute('det(A)', null, { A: read('1E-200 0; 0 1E-200') })).toBe('1E-400');
        expect(compute('A^100', null, { A: read('0,0001') })).toBe('1E-400');
        expect(formatDecimal(rational(-2n, 3n * 10n ** 500n))).toBe('-6.6666667E-501');
    });

    it('schreibt nur Ziffern, die feststehen', () => {
        expect(writeEntry(rounded(1.23456789, 1e-4), 'decimal').text).toBe('1.235');
        // Ohne feste Ziffer steht die Schranke dabei, statt eine zu erfinden.
        expect(writeEntry(rounded(1.23456789, 1), 'decimal').text).toBe('1.2 ± 1.1');
        expect(writeEntry(rounded(-0.94, 0.05), 'decimal').text).toBe('-0.9');
        // Von 9000 aus läge 10416 schon fast anderthalb Einheiten daneben.
        expect(writeEntry(rounded(9487.4749, 929.02), 'decimal').text).toBe('9490 ± 940');
        expect(writeEntry(rounded(0, 0.7), 'decimal').text).toBe('0 ± 0.7');
        expect(writeEntry(rounded(0, 1e-16), 'decimal')).toEqual({ text: '0', isExact: false });
        // Ganze Zahlen ohne Fehler bleiben neben gerundeten genau.
        const mixed = evaluate('2A', scope(null, { A: read('√2 1') })).value;
        expect(mixed?.type === 'matrix' && mixed.rows[0]?.[1]).toEqual(rational(2n));
    });

    it('behält beim Speichern, was gerundet ist', () => {
        const a = read('√2 1; 2 √2');
        const { value } = evaluate('3A', scope(null, { A: a }));
        if (value?.type !== 'matrix') throw new Error('Matrix erwartet');
        const texts = value.rows.map((row) => row.map(formatForEditing));
        expect(texts).toEqual([
            [expect.stringMatching(/^≈4\.24264068711/), '3'],
            ['6', expect.stringMatching(/^≈4\.24264068711/)],
        ]);
        const stored = texts.map((row) => row.map((text) => parseEntry(text, 'DEG')));
        expect(compute('rg(B)', null, { B: stored })).toMatch(/^1 \|/);
        expect(compute('det(B)', null, { B: stored })).toBe('0');
        expect(formatForEditing(rounded(0, 3e-16))).toBe('≈0E-15');
        expect(isRational(parseEntry('≈0E-15', 'DEG'))).toBe(false);
    });

    it.each([
        ['(Aᵀ)⁻¹', '\\det(A^{T}) = -2'],
        ['(A·B)⁻¹', '\\det(A \\cdot B) = 2'],
        ['(A²)⁻¹', '\\det(A^{2}) = 4'],
        ['(Aᵀ⁻¹)⁻¹', '\\det({A^{T}}^{-1}) = -\\frac{1}{2}'],
        ['(√(2)·A)⁻¹', '\\det(\\sqrt{2} \\cdot A) \\approx -4'],
        ['(50%·A)⁻¹', '\\det(50\\% \\cdot A) = -\\frac{1}{2}'],
        ['solve(C,D)', 'x_{0} = \\begin{pmatrix} 3 \\\\ 0 \\end{pmatrix}'],
        [
            'solve(C,D)',
            '\\text{Unendlich viele Lösungen: $x = x_{0} + K \\cdot t$ mit beliebigem t}',
        ],
        ['LU(B)', '\\text{$P \\cdot B = L \\cdot U$ mit Zeilentausch P}'],
        ['ker(A)', '\\text{Nur der Nullvektor}'],
        ['eig(A)', 'v \\approx \\begin{pmatrix} 0.45742711 \\\\ 1 \\end{pmatrix}'],
        ['eig(B)', 'v = \\begin{pmatrix} 1 \\\\ 1 \\end{pmatrix}'],
    ])('schreibt %s in gültigem LaTeX', (source, expected) => {
        const latex = reportToLatex(evaluate(source, scope(null, { D: read('3; 6') })), 'fraction');
        expect(latex.split('\n')).toContain(expected);
        // Zeichen der Anzeige kennt pdfLaTeX nicht.
        expect(latex).not.toMatch(/[ᵀ⁻⁰¹²³₀·√≈−÷π]/);
    });

    it.each([
        ['√(1+√(2))A', '\\det(\\sqrt{1 + \\sqrt{2}} \\cdot A)'],
        ['√(rg(A))A', '\\det(\\sqrt{\\operatorname{rg}(A)} \\cdot A)'],
        ['A^(1+1)', '\\det(A^{1 + 1})'],
        ['A^((1+1)^2)', '\\det(A^{(1 + 1)^{2}})'],
        ['2^(1/2)A', '\\det(2^{1 / 2} \\cdot A)'],
        ['2^-1,5A', '\\det(2^{-1{,}5} \\cdot A)'],
        ['A−2,5E', '\\det(A - 2{,}5E)'],
        ['πA', '\\det(\\pi A)'],
        ['rg(A)A', '\\det(\\operatorname{rg}(A) \\cdot A)'],
        ['Aᵀᵀ', '\\det({A^{T}}^{T})'],
        ['(A²)ᵀ', '\\det((A^{2})^{T})'],
        ['(≈2.00E3)ᵀA', '\\det(({\\approx}2.00 \\cdot 10^{3})^{T} \\cdot A)'],
    ])('schreibt det(%s) in gültigem LaTeX', (source, expected) => {
        const latex = reportToLatex(evaluate(`(${source})⁻¹`, scope()), 'fraction');
        expect(latex.split('\n').at(-1)?.startsWith(expected)).toBe(true);
        expect(latex).not.toMatch(/[ᵀ⁻⁰¹²³₀·√≈−÷π]|\^\(/);
    });

    it.each([
        ['√(2)A', 'fraction', '\\approx \\begin{pmatrix}'],
        ['det(√(2)A)', 'fraction', '\\approx -4'],
        ['1/3', 'decimal', '\\approx 0.33333333'],
        ['1/3', 'fraction', '\\frac{1}{3}'],
        ['2A', 'decimal', '\\begin{pmatrix} 2 & 4'],
    ] as const)('kennzeichnet Gerundetes auch ohne Namen: %s als %s', (source, style, expected) => {
        const latex = reportToLatex(evaluate(source, scope()), style);
        expect(latex.startsWith(expected)).toBe(true);
    });

    it('schreibt Zehnerpotenzen auch bei Eigenwerten aus', () => {
        const latex = (a: string) =>
            reportToLatex(evaluate('eig(A)', scope(null, { A: read(a) })), 'decimal');
        expect(latex('1E-9 0; 0 1')).toContain('\\lambda = 1 \\cdot 10^{-9}\n');
        expect(latex('0 1E-9; -1E-9 0')).toContain('\\lambda = 1 \\cdot 10^{-9}i');
        expect(latex('1/3 1; 0 2')).toContain('\\lambda \\approx 0.33333333\n');
    });

    it('exportiert Eigenwerte genau und Sätze nur, wenn es sonst nichts gibt', () => {
        expect(reportToCells(evaluate('eig(A)', scope()))[0]).toEqual(['5.37228132326901']);
        const complex = evaluate('eig(A)', scope(null, { A: read('1.5 -2.5; 2.5 1.5') }));
        expect(reportToCells(complex)[0]).toEqual(['1.5 + 2.5i']);
        expect(reportToCells(evaluate('ker(A)', scope()))).toEqual([['Nur der Nullvektor']]);
        expect(reportToCells(evaluate('ker(C)', scope()))).toEqual([['-2'], ['1']]);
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
    const DECIMALS = [
        ['1,5', '2,5'],
        ['3,5', '4'],
    ];
    const expected = [
        ['1', '2'],
        ['3', '4'],
    ];

    it.each([
        ['Tabulatoren', '1\t2\r\n3\t4\n'],
        ['Semikolon', '1;2\n3;4'],
        [
            'Komma',
            '1,2,0\n3,4,0',
            [
                ['1', '2', '0'],
                ['3', '4', '0'],
            ],
        ],
        [
            'Komma neben Vorzeichen und Dezimalpunkt',
            '1,-2\n1.5,4',
            [
                ['1', '-2'],
                ['1.5', '4'],
            ],
        ],
        ['Komma mit Leerzeichen', '1, 2\n3, 4'],
        ['Leerzeichen', ' 1  2\n 3  4'],
        ['Klammerschreibweise', '[1 2; 3 4]'],
        ['Python-Liste', '[[1, 2],\n [3, 4]]'],
        ['Python-Liste in einer Zeile', '[[1, 2], [3, 4]]'],
        ['Liste ohne Leerraum', '[[1,2],[3,4]]'],
        ['NumPy', '[[1 2]\n [3 4]]'],
        ['MATLAB mit Kommas', '[1, 2; 3, 4]'],
        ['Leerzeilen im Text', '\n1 2\n\n3 4\n\n'],
        ['Liste mit Komma am Zeilenende', '[1, 2],\n[3, 4],\n'],
        ['Dezimalkommas zwischen Kommas mit Leerraum', '1,5, 2,5\n3,5, 4', DECIMALS],
        ['Liste mit Dezimalkommas', '[[1,5, 2,5], [3,5, 4]]', DECIMALS],
        ['Klammerschreibweise mit Dezimalkommas', '[1,5 2,5; 3,5 4]', DECIMALS],
        ['gemischte Kommas ohne Dezimalzahlen', '1,-2, 0', [['1', '-2', '0']]],
        ['Ausdrücke neben Dezimalkommas', '√2, 1,5', [['√2', '1,5']]],
    ])('liest %s', (_name, source, table = expected) => {
        expect(parseTable(source)).toEqual(table);
    });

    it.each([
        ['eine Zelle', '1,5\r\n', [['1,5']]],
        ['eine Spalte', '1,5\r\n2,5\r\n3,5\r\n', [['1,5'], ['2,5'], ['3,5']]],
        [
            'leere Zelle am Zeilenanfang',
            '\t2\r\n3\t4\r\n',
            [
                ['', '2'],
                ['3', '4'],
            ],
        ],
        [
            'Permutationsmatrix',
            '\t\t1\r\n\t1\t\r\n1\t\t\r\n',
            [
                ['', '', '1'],
                ['', '1', ''],
                ['1', '', ''],
            ],
        ],
        [
            'Nullzeile',
            '1\t2\r\n\t\r\n3\t4\r\n',
            [
                ['1', '2'],
                ['', ''],
                ['3', '4'],
            ],
        ],
        [
            'leere Zelle vor Semikolon',
            ';2\n3;4',
            [
                ['', '2'],
                ['3', '4'],
            ],
        ],
        [
            'Zehnerpotenz anderer Programme',
            '1e-05\t2.5e+3\n3\te',
            [
                ['1E-05', '2.5E+3'],
                ['3', 'e'],
            ],
        ],
    ])('verschiebt und zerlegt aus Tabellenkalkulationen nichts: %s', (_name, source, table) => {
        expect(parseTable(source)).toEqual(table);
    });

    it('trennt bei Zellen einer Tabellenkalkulation nur am Tabulator', () => {
        expect(parseTable('1 000,5\r\n\r\n2;3\r\n', true)).toEqual([['1 000,5'], [''], ['2;3']]);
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
