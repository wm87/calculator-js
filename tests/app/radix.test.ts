import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    click,
    display,
    mountApp,
    openTab,
    press,
    pressKeys,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';

const outputs = (): Record<string, string> =>
    Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>('[data-base-out]')].map((output) => [
            output.dataset['baseOut'] ?? '',
            output.textContent,
        ]),
    );
const status = (): string => text('[data-base-status]');
const facts = (panel: string): Record<string, string> => {
    const terms = [...document.querySelectorAll(`#radix-panel-${panel} .report-facts dt`)];
    return Object.fromEntries(
        terms.map((term) => [term.textContent, term.nextElementSibling?.textContent ?? '']),
    );
};
const bits = (): string =>
    [...document.querySelectorAll('[data-bit]')].map(({ textContent }) => textContent).join('');
const setWidth = (width: number | 'free'): void => {
    click(`[data-radix-width="${width}"]`);
};
const choose = (selector: string, value: string): void => {
    const select = query<HTMLSelectElement>(selector);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
};

beforeEach(async () => {
    mountApp('#bin');
    await vi.waitFor(() => query('[data-base-converter]'), { timeout: 20_000 });
});
afterEach(unmountApp);

describe('BIN', () => {
    it('zeigt alle Basen live', () => {
        type('182');
        expect(outputs()).toEqual({ HEX: 'B6', DEC: '182', OCT: '266', BIN: '1011 0110' });
        expect(bits()).toBe('10110110');
        type('18446744073709551615');
        expect(outputs()['HEX']).toBe('FFFF FFFF FFFF FFFF');
        type('');
        expect(outputs()['HEX']).toBe('–');
        expect(query('.radix-bits').hidden).toBe(true);
    });

    it('wechselt die Eingabebasis und nimmt den Wert mit', () => {
        expect(query<HTMLButtonElement>('[data-radix-digit="A"]').disabled).toBe(true);
        type('182');
        click('[data-base-mode=HEX]');
        expect(display().value).toBe('B6');
        click('[data-radix-digit="A"]');
        expect(outputs()['DEC']).toBe('2 922');
        type('xyz');
        expect(status()).toBe('Unbekannter Name: xyz');
        expect(query('[data-base-status]').classList).toContain('is-error');
        click('[data-base-mode=OCT]');
        expect(display().value).toBe('xyz');
        type('0.1');
        click('[data-base-mode=BIN]');
        expect(display().value).toBe('0.001');
        click('[data-base-mode=DEC]');
        type('1/10');
        click('[data-base-mode=BIN]');
        expect(display().value).toBe('1/1010');
        expect(outputs()['BIN']).toBe('0.0(0011)');
    });

    it('wertet Ausdrücke aus und zeigt, wie sie verstanden wurden', () => {
        type('0xF0 or 0b1010');
        expect(status()).toBe('0xF0 OR 0b1010 = 250');
        type('1+');
        expect(status()).toBe('Ausdruck unvollständig');
        expect(query('[data-base-status]').classList).toContain('is-info');
        type('12 ');
        click('[data-radix-insert="AND"]');
        type(`${display().value}10`);
        click('#execute');
        expect(display().value).toBe('8');
    });

    it('rechnet in fester Breite und meldet den Überlauf', () => {
        expect(query<HTMLButtonElement>('[data-radix-signed]').disabled).toBe(true);
        setWidth(8);
        type('127 + 1');
        expect(status()).toBe('Überlauf: 127 + 1 = 128 passt nicht in int8.');
        expect(outputs()).toMatchObject({ DEC: '-128', HEX: '80' });
        click('[data-radix-signed]');
        expect(status()).toBe('127 + 1 = 128');
        type('200');
        click('[data-radix-signed]');
        expect(status()).toBe('Überlauf: 200 passt nicht in int8.');
        click('#execute');
        expect(display().value).toBe('-56');
        expect(status()).toContain('Überlauf');
        setWidth('free');
        expect(outputs()['HEX']).toBe('-38');
    });

    it('setzt mit der Taste xʸ die Potenz und nicht XOR', () => {
        type('2');
        pressKeys('^', '1', '0', '=');
        expect(display().value).toBe('1024');
    });

    it('schaltet Bits um, ohne den Fokus zu verlieren', () => {
        setWidth(8);
        type('5');
        const bit = query('[data-bit="7"]');
        bit.focus();
        bit.click();
        expect(display().value).toBe('-123');
        expect(document.activeElement).toBe(bit);
        expect(bit.getAttribute('aria-label')).toBe('Bit 7: 1');
        click('[data-bit="0"]');
        expect(display().value).toBe('-124');
    });

    it('führt mit den Pfeiltasten durch das Bitfeld', () => {
        setWidth(16);
        type('0');
        const focused = (): string | undefined =>
            (document.activeElement as HTMLElement).dataset['bit'];
        query('[data-bit="15"]').focus();
        const steps = [
            ['ArrowRight', '14'],
            ['ArrowDown', '6'],
            ['ArrowUp', '14'],
            ['ArrowLeft', '15'],
            ['ArrowLeft', '15'],
            ['End', '0'],
            ['Home', '15'],
        ] as const;
        for (const [key, expected] of steps) {
            expect(press(document.activeElement as HTMLElement, key)).toBe(true);
            expect(focused()).toBe(expected);
        }
        expect(press(document.activeElement as HTMLElement, 'a')).toBe(false);
        expect(document.querySelectorAll('[data-bit][tabindex="0"]')).toHaveLength(1);
    });

    it('zeigt Kennwerte des Bitmusters', () => {
        setWidth(16);
        type('0x4142');
        expect(facts('number')).toMatchObject({
            'Kleinster Typ': 'uint16 · int16',
            'Big Endian': '41 42',
            'Little Endian': '42 41',
        });
    });

    it('zerlegt Werte und Bitmuster nach IEEE 754', () => {
        click('#radix-tab-float');
        expect(text('.radix-float')).toBe('Noch keine Zahl.');
        type('0.1');
        expect(facts('float')).toMatchObject({
            Muster: '0x3FB999999999999A',
            Exponent: '1019 − 1023 = −4',
            Rundungsfehler: '5.55112·10⁻¹⁸',
        });
        choose('[data-radix-float]', 'binary32');
        choose('[data-radix-reading]', 'decode');
        expect(text('.radix-float')).toBe('Kein Bitmuster mit 32 Bit');
        type('0x40490FDB');
        expect(facts('float')['Gespeichert']).toBe('3.1415927410125732421875');
        type('0x7FC00000');
        expect(facts('float')['Art']).toContain('NaN');
    });

    it('erklärt den Rechenweg', () => {
        const titles = (): string[] =>
            [...document.querySelectorAll('.radix-steps h3')].map((title) => title.textContent);
        click('#radix-tab-steps');
        expect(text('#radix-panel-steps')).toBe('Noch kein Rechenweg.');
        type('10.5');
        expect(titles()).toEqual([
            'Ganzzahliger Teil: durch 2 teilen',
            'Nachkommastellen: mit 2 malnehmen',
            'Ganzzahliger Teil: durch 16 teilen',
            'Nachkommastellen: mit 16 malnehmen',
        ]);
        click('[data-base-mode=HEX]');
        type('-5');
        expect(titles()).toEqual([
            'Zweierkomplement in 8 Bit',
            'Stellenwerte zur Basis 16',
            'Ganzzahliger Teil: durch 2 teilen',
        ]);
    });

    it('beginnt mit Beispielen', () => {
        const examples = [
            ...document.querySelectorAll<HTMLElement>('#view2 .report-examples button'),
        ];
        expect(examples).toHaveLength(4);
        examples[1]?.click();
        expect(display().value).toBe('-42');
        expect(query('#radix-tab-steps').getAttribute('aria-selected')).toBe('true');
        expect(text('#radix-panel-steps')).toContain('1101 0110');
        expect(query('#view2 .report-examples').hidden).toBe(true);
    });

    it('führt einen Verlauf und stellt Eingaben samt Format wieder her', () => {
        setWidth(8);
        type('0xFF');
        click('#execute');
        setWidth('free');
        type('1/3');
        click('#execute');
        expect(display().value).toBe('1/3');
        expect(text('#view2 summary')).toBe('Verlauf (2)');
        document.querySelectorAll<HTMLElement>('#view2 li button')[1]?.click();
        expect(display().value).toBe('0xFF');
        expect(outputs()['DEC']).toBe('-1');
    });

    it('reicht ANS exakt weiter', () => {
        type('1/3');
        click('#execute');
        type('ans*3');
        expect(outputs()['DEC']).toBe('1');
        openTab('STD');
        type('ans·6');
        click('#execute');
        expect(text('[role="log"]')).toContain('2');
        openTab('BIN');
        type('ans');
        expect(outputs()['HEX']).toBe('2');
    });

    it('übernimmt ANS aus anderen Modi als Dezimalzahl und behält riesige Zahlen für sich', async () => {
        openTab('STD');
        type('1÷10');
        click('#execute');
        openTab('BIN');
        type('ans');
        expect(outputs()['BIN']).toBe('0.0(0011)');
        type('2**2000');
        click('#execute');
        type('ans / 2**1999');
        expect(outputs()['DEC']).toBe('2');
        openTab('CONV');
        await vi.waitFor(() => query('[data-conv-ans]'), { timeout: 20_000 });
        click('[data-conv-ans]');
        expect(text('[data-conv-status]')).toBe('Noch kein ANS-Ergebnis vorhanden.');
    });

    it('kopiert einen Wert ohne Gruppen', async () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        type('0xFFFFF');
        click('[aria-label="HEX kopieren"]');
        expect(writeText).toHaveBeenCalledWith('FFFFF');
        await Promise.resolve();
    });

    it('leert mit AC und vergisst beim Ausschalten alles', () => {
        setWidth(8);
        type('5');
        click('#execute');
        click('#clear');
        expect(outputs()['DEC']).toBe('–');
        expect(status()).toBe('');
        click('#power');
        click('#power');
        openTab('BIN');
        expect(query('[data-radix-width="free"]').getAttribute('aria-pressed')).toBe('true');
        expect(document.querySelector('#view2 summary')).toBeNull();
    });
});
