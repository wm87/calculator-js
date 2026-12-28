import * as fc from 'fast-check';

/** Quelltext und dieselbe Funktion, unabhängig vom Rechenkern in JavaScript geschrieben */
export interface Pair {
    readonly source: string;
    readonly f: (x: number) => number;
}

const pair = (source: string, f: (x: number) => number): Pair => ({ source, f });
/** Bausteine mit Knicken, Spitzen und Rändern bei −1, 0 und 1 */
const ATOMS: readonly Pair[] = [
    pair('x', (x) => x),
    pair('x²', (x) => x * x),
    pair('(x-1)', (x) => x - 1),
    pair('|x|', Math.abs),
    pair('|x-1|', (x) => Math.abs(x - 1)),
    pair('|x²-1|', (x) => Math.abs(x * x - 1)),
    pair('√x', Math.sqrt),
    pair('√(1-x)', (x) => Math.sqrt(1 - x)),
    pair('√|x|', (x) => Math.sqrt(Math.abs(x))),
    pair('|x|^1,5', (x) => Math.abs(x) ** 1.5),
    pair('sin(x)', Math.sin),
    pair('e^x', Math.exp),
    pair('ln(x+1)', (x) => (x > -1 ? Math.log(x + 1) : NaN)),
    pair('asin(x)', Math.asin),
];
const atom = fc.constantFrom(...ATOMS);
/** Zufällige Funktionen aus diesen Bausteinen; die gekürzten Faktoren hinterlassen Lücken. */
export const edgySource: fc.Arbitrary<Pair> = fc.oneof(
    atom,
    fc.tuple(atom, atom).map(([a, b]) => pair(`${a.source}·${b.source}`, (x) => a.f(x) * b.f(x))),
    fc.tuple(atom, atom).map(([a, b]) => pair(`${a.source}+${b.source}`, (x) => a.f(x) + b.f(x))),
    fc
        .tuple(atom, atom, atom)
        .map(([a, b, c]) =>
            pair(`${a.source}·${b.source}+${c.source}`, (x) => a.f(x) * b.f(x) + c.f(x)),
        ),
    fc
        .tuple(atom, atom)
        .map(([a, b]) =>
            pair(`${a.source}·${b.source}/${b.source}`, (x) => (a.f(x) * b.f(x)) / b.f(x)),
        ),
);
