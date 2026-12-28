export type CalculatorErrorCode =
    | 'ans-unavailable'
    | 'dimension'
    | 'domain'
    | 'incomplete'
    | 'input'
    | 'overflow'
    | 'syntax'
    | 'undecided';

/** Erwarteter, für die Anzeige bestimmter Fehler. Alles andere ist ein Programmfehler. */
export class CalculatorError extends Error {
    override readonly name = 'CalculatorError';
    readonly code: CalculatorErrorCode;

    constructor(code: CalculatorErrorCode, message: string) {
        super(message);
        this.code = code;
    }
}

export const syntaxError = (message: string): CalculatorError =>
    new CalculatorError('syntax', message);
export const inputError = (message: string): CalculatorError =>
    new CalculatorError('input', message);
/** Die Rechnung hat beweisbar keinen reellen Wert. */
export const undefinedValue = (message: string): CalculatorError =>
    new CalculatorError('domain', message);

/** So viel zitiert eine Meldung von der Eingabe; mehr verdrängte das Ergebnis aus der Anzeige. */
const MAX_QUOTED = 40;

/** Kürzt Zitate aus der Eingabe für eine Meldung. */
export function shorten(text: string): string {
    const characters = Array.from(text);
    if (characters.length <= MAX_QUOTED) return text;
    return `${characters.slice(0, MAX_QUOTED - 1).join('')}…`;
}

/** Liefert die Meldung erwarteter Fehler und reicht Programmfehler unverändert weiter. */
export function toUserMessage(error: unknown): string {
    if (error instanceof CalculatorError) return error.message;
    throw error;
}
