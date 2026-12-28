import { affordable, withBudget } from '../../budget.ts';
import type { RealFunction } from '../numeric.ts';
import { sampleAt } from '../precise.ts';
import type { Estimate } from '../quadrature.ts';
import type { Term } from '../term.ts';

/** Ersatz für einen Wert, den Gleitkommazahlen nicht hergeben; `null`, wenn es keinen gibt */
export type Settle = (x: number) => number | null;
export type Compile = (term: Term, settle?: Settle) => RealFunction;

/** Jede wievielte Stützstelle vorgemerkt wird */
const STRIDE = 16;
/** So viele davon werden mit vielen Stellen nachgerechnet, wenn die Schritte reichen. */
const CHECKS = 64;
const CHECK_STEPS = 50_000;
/** Anteil der verbliebenen Rechenschritte, den das Nachrechnen haben darf */
const CHECK_SHARE = 0.25;
/** Bis zu diesem Fehler, relativ zu ∫ |f|, verlief die Quadratur glatt. */
const SMOOTH = 1e-13;
/** Von einem Wert mit größerem Fehler bleibt ohnehin nichts übrig. */
const HOPELESS = 0.1;

interface Recording {
    readonly term: Term;
    readonly f: RealFunction;
    readonly points: number[];
}

/** Abweichung des gerundeten Integranden an einer Stelle mal Länge des Abschnitts, für den sie steht */
type Check = () => number;

function checksOf({ term, f, points }: Recording, count: number): readonly Check[] {
    const ordered = points.toSorted((a, b) => a - b);
    const at = (share: number): number =>
        ordered[Math.max(0, Math.floor((share * ordered.length) / count))] ?? 0;
    return Array.from({ length: count }, (_, index) => () => {
        const x = at(index + 0.5);
        const deviation = Math.abs(f(x) - sampleAt(term, x, 'quick'));
        // Der Abschnitt vor der Stelle: Nahe einer Singularität bei 0 ist er höchstens x lang, der
        // danach um Größenordnungen länger.
        return Number.isFinite(deviation) ? deviation * (x - at(index - 0.5)) : 0;
    });
}

/** Summe aller Stichproben; reichen die Schritte nicht für alle, wird hochgerechnet. */
function totalOf(checks: readonly Check[]): number {
    let [sum, done] = [0, 0];
    const run = (): void => {
        // In Sprüngen, damit auch die ersten Stichproben über den ganzen Bereich verteilt sind
        for (let start = 0; start < STRIDE; start += 1) {
            for (let index = start; index < checks.length; index += STRIDE) {
                sum += checks[index]?.() ?? 0;
                done += 1;
            }
        }
    };
    withBudget(affordable(CHECK_STEPS, CHECK_SHARE), run, () => undefined);
    return done === 0 ? 0 : (sum * checks.length) / done;
}

/**
 * Nimmt in den Fehler einer Quadratur auf, wie ungenau der Integrand selbst ist: 1 + e^(−x) ist
 * gerundet, deshalb steigt eˣ·ln(1 + e^(−x)) ab x = 30 in Stufen, und deren Integral kann auf viele
 * Stellen genau und trotzdem falsch sein. An solchen Stellen häufen sich die Stützstellen, darum
 * genügen wenige davon als Stichprobe.
 */
export function withNoise(compile: Compile, integrate: (compile: Compile) => Estimate): Estimate {
    const recordings: Recording[] = [];
    const estimate = integrate((term, settle) => {
        const f = compile(term, settle);
        const points: number[] = [];
        recordings.push({ term, f, points });
        let calls = 0;
        return (x) => {
            if (calls % STRIDE === 0) points.push(x);
            calls += 1;
            return f(x);
        };
    });
    const { error, size } = estimate;
    if (error <= SMOOTH * size || !(error <= HOPELESS * size)) return estimate;
    const total = recordings.reduce((sum, { points }) => sum + points.length, 0);
    const checks = recordings.flatMap((recording) =>
        checksOf(recording, Math.round((CHECKS * recording.points.length) / total)),
    );
    return { ...estimate, error: error + 3 * totalOf(checks) };
}
