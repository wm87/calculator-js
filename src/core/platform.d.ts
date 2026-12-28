/**
 * Der Kern wird ohne DOM-Typen geprüft (siehe tsconfig.json in diesem Ordner). Was es außerhalb der
 * Sprache trotzdem überall gibt, im Browser, im Worker und in Node, steht hier.
 */
declare class URLSearchParams {
    constructor(init?: Readonly<Record<string, string>> | string);
    get(name: string): string | null;
    toString(): string;
}
