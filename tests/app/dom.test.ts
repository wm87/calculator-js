import { describe, expect, it } from 'vitest';
import { h, setFlag } from '../../src/ui/dom.ts';

describe('ARIA-Zustände', () => {
    it.each([
        ['aria-invalid', true, 'true'],
        ['aria-invalid', false, null],
        ['aria-busy', false, null],
        ['aria-pressed', true, 'true'],
        ['aria-pressed', false, 'false'],
        ['aria-expanded', false, 'false'],
        ['aria-selected', false, 'false'],
    ] as const)('schreibt %s=%s als %s', (name, isOn, expected) => {
        const element = document.createElement('button');
        element.setAttribute(name, 'true');
        setFlag(element, name, isOn);
        expect(element.getAttribute(name)).toBe(expected);
        expect(h('button', { [name]: isOn }).getAttribute(name)).toBe(expected);
    });

    it('lässt andere Wahrheitswerte leer oder weg', () => {
        const element = h('button', { hidden: true, disabled: false, 'data-key': true });
        expect(element.getAttribute('hidden')).toBe('');
        expect(element.hasAttribute('disabled')).toBe(false);
        expect(element.getAttribute('data-key')).toBe('');
    });
});
