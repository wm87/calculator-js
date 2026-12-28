import type { Decay, Mean } from './decay.ts';
import { HORIZON } from './levels.ts';

/**
 * Exponent p, mit dem der Mittelwert zwischen `t` und `2t` wie t^(−p) fällt; die Entfernung zählt in
 * Abschnitten. Ein Fenster mittelt einen gekrümmten Abfall um den Anteil p(p + 1)/2 · Varianz/t² zu groß.
 */
function powerOf(near: Mean, far: Mean, sections: number): number {
    const power = Math.log2(near.value / far.value);
    const bendAt = ({ variance }: Mean, distance: number): number =>
        Math.log2(1 + (0.5 * power * (power + 1) * variance) / distance ** 2);
    return power - bendAt(near, sections) + bendAt(far, 2 * sections);
}

/** Was in n Abschnitten Entfernung von dieser Krümmung bei 1/t⁴ übrig bleibt, ist höchstens dies/n⁴. */
const BEND = 6000;

/**
 * Fehler durch ein spätes Ende, wenn sich die Abschnitte nicht aufheben wie bei sin²t/(1 + t²). Dann
 * zählt der ganze Rest: Die Transformation setzt ihn nach dem Potenzgesetz fort, das sie bis
 * `start` sieht. Von dessen Exponenten darf sich der weitere Abfall immer weniger entfernen, und das
 * stets zur selben Seite.
 */
export function driftError(decay: Decay, start: number): number {
    let [mean, power, change] = [decay.preciseMeanAt(start / 4), NaN, Infinity];
    let error = 0;
    for (let t = start / 4; mean.value !== 0 && decay.sectionsUntil(t) < HORIZON; t *= 2) {
        const next = decay.preciseMeanAt(2 * t);
        // In 1/t² + sin(t)/t verschwindet der Mittelwert allmählich neben der Schwingung.
        const isVanishing = Math.abs(mean.value) / 2 ** power < 2 * next.doubt;
        if (next.value === 0 && isVanishing) break;
        const nextPower = powerOf(mean, next, decay.sectionsUntil(t));
        const nextChange = nextPower === power ? 0 : nextPower - power;
        const bend = BEND / decay.sectionsUntil(t) ** 4;
        const isSmooth =
            nextChange >= Math.min(0, change) - bend && nextChange <= Math.max(0, change) + bend;
        if (t >= start && !isSmooth) {
            const share = Math.abs(nextChange) < 1 ? Math.abs(nextChange) : 1;
            error = Math.max(error, 10 * share * Math.abs(mean.value) * decay.sectionsUntil(t));
        }
        [mean, power] = [next, nextPower];
        if (!Number.isNaN(nextChange)) change = nextChange;
    }
    return error;
}
