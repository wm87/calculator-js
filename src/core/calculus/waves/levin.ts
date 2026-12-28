/**
 * Grenzwert einer Reihe nach der u-Transformation von Levin. Sie braucht nur wenige Glieder, auch
 * wenn die Reihe so langsam konvergiert wie Σ (−1)ⁿ/n oder Σ 1/n².
 */
export class LevinTransform {
    readonly #before: number;
    /** Nummer des ersten Glieds in der Zählung, nach deren Potenz die Beträge fallen */
    readonly #first: number;
    /** So viele Summanden bilden ein Glied. */
    readonly #width: number;
    #pending: number[] = [];
    readonly #numerators: number[] = [];
    readonly #denominators: number[] = [];
    #sum = 0;
    #last = NaN;
    #older = NaN;
    /** Die Näherung, die sich am wenigsten von den beiden vorigen unterscheidet */
    best = { value: 0, error: Infinity };

    /** `before` ist die Summe vor dem ersten Summanden, `first` dessen Nummer. */
    constructor(before: number, first: number, width = 1) {
        this.#before = before;
        this.#first = 1 + (first - 1) / width;
        this.#width = width;
    }

    /** Nimmt den nächsten Summanden auf; `error` ist der Fehler der Summe bis zu ihm. */
    add(summand: number, error: number): void {
        this.#pending.push(summand);
        if (this.#pending.length < this.#width) return;
        const part = this.#pending.reduce((sum, value) => sum + value, 0);
        this.#pending = [];
        const n = this.#numerators.length;
        const position = this.#first + n;
        this.#sum += part;
        let factor = 1 / position;
        const weight = factor / (position * part);
        this.#denominators.push(weight);
        this.#numerators.push(this.#sum * weight);
        const ratio = (position - 1) * factor;
        for (let k = n - 1; k >= 0; k -= 1) {
            const share = (k + this.#first) * factor;
            for (const row of [this.#numerators, this.#denominators]) {
                row[k] = (row[k + 1] ?? 0) - share * (row[k] ?? 0);
            }
            factor *= ratio;
        }
        this.#rate(error);
    }

    #rate(error: number): void {
        const value = (this.#numerators[0] ?? 0) / (this.#denominators[0] ?? 1);
        const change = Math.max(Math.abs(value - this.#last), Math.abs(value - this.#older));
        const estimated = 10 * change + error;
        if (estimated < this.best.error) {
            this.best = { value: this.#before + value, error: estimated };
        }
        [this.#older, this.#last] = [this.#last, value];
    }
}
