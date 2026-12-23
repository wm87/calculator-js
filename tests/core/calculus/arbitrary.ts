import * as fc from 'fast-check';
import type { Bound } from '../../../src/core/calculus/parse.ts';
import { parseBound, parseConstant, parseFunction } from '../../../src/core/calculus/parse.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import type { Term } from '../../../src/core/calculus/term.ts';

export const term = (source: string): Term => parseFunction(source).term;
export const constant = (source: string): Term => parseConstant(source, 'Zahl');
export const bound = (source: string): Bound => parseBound(source, 'Grenze');
export const written = (source: string): string => formatTerm(term(source));

/** Zufällige Funktionsterme aus glatten, langsam wachsenden Bausteinen */
export const smoothSource: fc.Arbitrary<string> = fc.letrec<{ node: string }>((tie) => ({
    node: fc.oneof(
        { depthSize: 'small', withCrossShrink: true },
        fc.constantFrom('x', '2x', 'x²', '3', '1/2', '(x+1)', '(1-x)', 'π'),
        fc.tuple(tie('node'), tie('node')).map(([a, b]) => `(${a}+${b})`),
        fc.tuple(tie('node'), tie('node')).map(([a, b]) => `(${a}-${b})`),
        fc.tuple(tie('node'), tie('node')).map(([a, b]) => `${a}·${b}`),
        fc.tuple(tie('node'), tie('node')).map(([a, b]) => `(${a})/(2+(${b})²)`),
        tie('node').map((a) => `sin(${a})`),
        tie('node').map((a) => `cos(${a})`),
        tie('node').map((a) => `arctan(${a})`),
        tie('node').map((a) => `e^(-(${a})²)`),
        tie('node').map((a) => `ln(1+(${a})²)`),
        tie('node').map((a) => `√(1+(${a})²)`),
        tie('node').map((a) => `|${a}|`),
    ),
})).node;
