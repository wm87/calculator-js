import { describe, expect, it, vi } from 'vitest';
import { createInsertKeys } from '../../src/ui/insert-keys.ts';

describe('createInsertKeys', () => {
    it('meldet den Text mit seinen Leerzeichen und nennt ihn im Attribut ohne', () => {
        const onInsert = vi.fn<(value: string) => void>();
        const [and, rotate] = createInsertKeys(
            'demo',
            [
                ['AND', ' AND ', 'Bitweises Und'],
                ['ROL', 'rol(', 'Nach links rotieren: rol(Wert; Stellen)'],
            ],
            onInsert,
        );
        and?.click();
        rotate?.click();
        expect(onInsert.mock.calls).toEqual([[' AND '], ['rol(']]);
        expect(and?.getAttribute('data-demo-insert')).toBe('AND');
        expect(and?.getAttribute('aria-label')).toBe('Bitweises Und: AND');
        // Vorgelesen wird der Zweck, die Schreibweise steht nur im Hinweis.
        expect(rotate?.getAttribute('aria-label')).toBe('Nach links rotieren: ROL');
        expect(rotate?.title).toBe('Nach links rotieren: rol(Wert; Stellen)');
    });
});
