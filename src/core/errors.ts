export type CalculatorErrorCode =
    'ans-unavailable' | 'dimension' | 'domain' | 'incomplete' | 'input' | 'overflow' | 'syntax';

/** Erwarteter, für die Anzeige bestimmter Fehler. Alles andere ist ein Programmfehler. */
export class CalculatorError extends Error {
    override readonly name = 'CalculatorError';
    readonly code: CalculatorErrorCode;

    constructor(code: CalculatorErrorCode, message: string) {
        super(message);
        this.code = code;
    }
}

/** Liefert die Meldung erwarteter Fehler und reicht Programmfehler unverändert weiter. */
export function toUserMessage(error: unknown): string {
    if (error instanceof CalculatorError) return error.message;
    throw error;
}
