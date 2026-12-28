/** Berichte von ANA: Ergebnis, Angaben, Rechenweg und Graph zu jeder Aufgabe, ohne DOM */
export { reportAntiderivative } from './reports/antiderivative.ts';
export { reportDerivative } from './reports/derivative.ts';
export { reportIntegral } from './reports/integral.ts';
export {
    writeApproximation,
    writeDecimal,
    type CalculusReport,
    type Curve,
    type DerivativeOrder,
    type Fact,
    type Graph,
    type Subject,
} from './reports/report.ts';
export { reportTangent } from './reports/tangent.ts';
