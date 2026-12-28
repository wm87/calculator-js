import type { Value } from '../../src/core/calculus/value.ts';
import { compileExpression, type RealFunction } from '../../src/core/curve/compile.ts';
import { evaluateExpression, type EvaluationOptions } from '../../src/core/expression/evaluator.ts';
import { parseExpression, parseFunctionTerm } from '../../src/core/expression/parser.ts';

/** Gleitkommawert einer Eingabe */
export const evaluate = (source: string, options: EvaluationOptions = {}): number =>
    evaluateExpression(parseExpression(source), options);

/** Liest einen Term in x und rechnet ihn mit Gleitkommazahlen aus. */
export const compileFunction = (source: string, ans: Value | null = null): RealFunction =>
    compileExpression(parseFunctionTerm(source).expression, ans);
