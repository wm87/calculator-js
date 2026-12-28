import { CalculatorError, shorten } from '../errors.ts';

export const syntaxError = (message: string): CalculatorError =>
    new CalculatorError('syntax', message);

/** Zeiger in einem Text; Zahlen und Einheiten lesen damit von links nach rechts. */
export class Reader {
    readonly source: string;
    position = 0;

    constructor(source: string) {
        // Kopierte Texte enthalten das Ohm- und das Ångström-Zeichen statt Ω und Å. Telefone setzen
        // beim Tippen von sich aus typografische Striche: 5’11”.
        this.source = source
            .normalize('NFC')
            .trim()
            .replace(/[‘’]/g, "'")
            .replace(/''|[“”]/g, '"')
            .replace(/′′/g, '″');
    }

    get rest(): string {
        return this.source.slice(this.position);
    }

    get isAtEnd(): boolean {
        return this.position >= this.source.length;
    }

    skipSpace(): boolean {
        const start = this.position;
        while (/\s/.test(this.source.charAt(this.position))) this.position += 1;
        return this.position > start;
    }

    /** Erwartet ein Muster mit dem Schalter `y`. */
    match(pattern: RegExp): RegExpExecArray | null {
        pattern.lastIndex = this.position;
        const match = pattern.exec(this.source);
        if (match !== null) this.position += match[0].length;
        return match;
    }

    take(character: string): boolean {
        if (this.source.charAt(this.position) !== character) return false;
        this.position += 1;
        return true;
    }

    fail(): never {
        const rest = this.rest.trim();
        if (rest === '') throw new CalculatorError('incomplete', 'Einheit unvollständig');
        throw syntaxError(`Nicht lesbar ab: ${shorten(rest)}`);
    }
}
