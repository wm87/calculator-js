import { CalculatorError, shorten, type CalculatorErrorCode } from '../core/errors.ts';
import { parseExpression } from '../core/expression/parser.ts';

const quote = (text: string): string => `„${shorten(text)}“`;

function isReadable(text: string): boolean {
    try {
        parseExpression(text);
        return true;
    } catch (error) {
        if (error instanceof CalculatorError) return false;
        throw error;
    }
}

/** Die Zahl gibt es, sie lässt sich hier nur nicht als Eintrag darstellen. */
const INCALCULABLE: ReadonlySet<CalculatorErrorCode> = new Set<CalculatorErrorCode>([
    'overflow',
    'undecided',
]);
const EXPLAINED: ReadonlySet<CalculatorErrorCode> = new Set<CalculatorErrorCode>([
    'domain',
    'incomplete',
]);

/** Sagt, was an einer Zelle nicht stimmt: „1/0“ ist keine gültige Zahl: Division durch null. */
export function describeFault(text: string, { code, message }: CalculatorError): string {
    const reason = `: ${message.replace(/\.$/, '')}.`;
    if (INCALCULABLE.has(code)) return `${quote(text)} lässt sich nicht berechnen${reason}`;
    // Lesbar, aber ohne Wert: ein unbekannter Name. Zuweisungen, zu denen STD dann rät, gibt es
    // für Zellen nicht.
    const isExplained = EXPLAINED.has(code) || (code === 'syntax' && !isReadable(text));
    return `${quote(text)} ist keine gültige Zahl${isExplained ? reason : '.'}`;
}
