import { findTokens, type Span } from './tokenizer.ts';

// Ein führendes Minus fehlt bewusst: `-3×6` beginnt mit einer negativen Zahl. Auch `³√8` knüpft nicht
// an: Vor einer Wurzel ist die Hochzahl deren Exponent.
const CONTINUATION_PATTERN =
    /^\s*(?![⁰¹²³⁴-⁹]+\s*√)(?:[+×·⋅∙÷*/^%!⁺⁻⁰¹²³⁴-⁹]|(?:mod|nCr|nPr)(?!\p{L}))/iu;

/** Stellt ANS voran, wenn die Eingabe mit einem Operator an das letzte Ergebnis anknüpft. */
export function continueFromAns(source: string, hasAns: boolean): string {
    return hasAns && CONTINUATION_PATTERN.test(source) ? `Ans${source.trimStart()}` : source;
}

/** Stellen von ANS. In `tans` steht keines, denn gelesen wird tan(s). */
const placesOfAns = (source: string): Span[] =>
    findTokens(source).filter(({ type }) => type === 'ans');

export const mentionsAns = (source: string): boolean => placesOfAns(source).length > 0;

type Writer = (before: string, after: string) => string;

const replaceAns = (source: string, write: Writer): string =>
    placesOfAns(source).reduceRight(
        (text, { start, end }) => write(text.slice(0, start), text.slice(end)),
        source,
    );

/** Ersetzt ANS für den Verlauf durch seinen Wert, damit der Eintrag für sich lesbar bleibt. */
export const describeWithAns = (source: string, ans: string | null): string =>
    ans === null ? source : replaceAns(source, (before, after) => `${before}(${ans})${after}`);

const RADICAL = /√\s*$/;
/** Hochzahl hinter ANS; eine weitere Potenz dahinter gehörte in BIN auch noch unter die Wurzel. */
const LONE_EXPONENT = /^\s*⁻?[⁰¹²³⁴-⁹]+(?!\s*(?:\*\*|[⁻⁰¹²³⁴-⁹]))/;
const POWER = /^\s*(?:\*\*|[⁻⁰¹²³⁴-⁹])/;

/**
 * Wie `describeWithAns` für BIN. Dort reicht die Wurzel in `√ANS²` über die ganze Potenz, in `√(5)²`
 * aber nur über ihre eigene Klammer. Deshalb kommt die Potenz mit hinein; wo ihr Ende nicht so
 * einfach zu sehen ist, hält ein Vorzeichen die Klammer von der Wurzel fern: `√+(5)**2`.
 */
export function describeInRadix(source: string, ans: string | null): string {
    if (ans === null) return source;
    return replaceAns(source, (before, after) => {
        const value = `(${ans})`;
        if (!RADICAL.test(before) || !POWER.test(after)) return `${before}${value}${after}`;
        const exponent = LONE_EXPONENT.exec(after)?.[0];
        if (exponent === undefined) return `${before}+${value}${after}`;
        return `${before}(${value}${exponent})${after.slice(exponent.length)}`;
    });
}
