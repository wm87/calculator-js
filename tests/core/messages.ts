/** Meldung des Fehlers, an dem eine Aktion scheitert; leer, wenn sie gelingt */
export function messageOf(action: () => unknown): string {
    try {
        action();
        return '';
    } catch (error) {
        return error instanceof Error ? error.message : '';
    }
}
