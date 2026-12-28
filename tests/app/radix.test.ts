import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    click,
    display,
    environment,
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
            output.textContent.replace('\u00a0', ' '),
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

    it.each([
        ['1 << 40', '1 << 40 = 1099511627776'],
        ['2**53 + 1', '2**53 + 1 = 9007199254740993'],
        ['2³²', '2³² = 4294967296'],
        ['12345678901234 + 1', '12345678901234 + 1 = 12345678901235'],
        ['1/3+1/3', '1 ÷ 3 + 1 ÷ 3 = 0.(6)'],
        ['2 − 7', '2 − 7 = −5'],
        ['1 << 15000', '1 << 15000 ≈ 2.81796087963·10⁴⁵¹⁵'],
        ['10**80', '10**80 = 1·10⁸⁰'],
        ['1/10**100', '1 ÷ 10**100 = 1·10⁻¹⁰⁰'],
        ['√0.25', 'sqrt(0.25) = 0.5'],
        ['3·√(2)', '3 × ⌊sqrt(2)⌋ = 3 (ganzzahlige Wurzel)'],
        [
            '-7 % 3',
            '−7 MOD 3 = −1 (Rest mit dem Vorzeichen des Dividenden wie in C, anders als in STD)',
        ],
        ['0**0', '0**0 = 1 (0⁰ gilt hier als 1 wie in Programmiersprachen)'],
        ['5', ''],
    ])('behauptet in der Meldung zu %s nur Wahres', (source, expected) => {
        type(source);
        expect(status()).toBe(expected);
    });

    it('meldet auch riesige Überläufe lesbar', () => {
        setWidth(64);
        type('0xFFFFFFFF * 0xFFFFFFFFF');
        const product = 0xffff_ffffn * 0xf_ffff_ffffn;
        expect(status()).toBe(
            `Überlauf: 0xFFFFFFFF × 0xFFFFFFFFF = ${product} passt nicht in int64.`,
        );
        type('3**12000');
        expect(status()).toMatch(/^Überlauf: 3\*\*12000 ≈ [\d.]+·10⁵⁷²⁵ passt nicht in int64\.$/);
    });

    it('lässt einen Hinweis zum Ergebnis bis zur nächsten Eingabe stehen', () => {
        type('√2');
        click('#execute');
        expect(display().value).toBe('1');
        expect(status()).toBe('⌊sqrt(2)⌋ = 1 (ganzzahlige Wurzel)');
        type('2');
        expect(status()).toBe('');
        type('1+1');
        click('#execute');
        expect(status()).toBe('');
    });

    it('sagt, wie HEX ein Präfix liest', () => {
        click('[data-base-mode=HEX]');
        type('0b1010');
        expect(status()).toBe('0b1010 gilt in HEX als 0xB1010');
        expect(query('[data-base-status]').classList).toContain('is-info');
        type('0xF0 OR 0b1010');
        expect(status()).toBe('0xF0 OR 0xB1010 = 725232 (0b1010 gilt in HEX als 0xB1010)');
    });

    it('nennt an der Taste MOD das Vorzeichen des Rests', () => {
        expect(query('[data-radix-insert="MOD"]').title).toContain('Vorzeichen des Dividenden');
    });

    it('hält während der Eingabe von 0xFF keinen Fehler vor', () => {
        type('0x');
        expect(query('[data-base-status]').classList).toContain('is-info');
        type('0b12');
        expect(status()).toBe('Ungültige Ziffern für BIN: 0b12.');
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

    it.each([
        ['256', 8, '0'],
        ['-300', 15, '32468'],
        ['-42', 7, '86'],
        ['0x8000', 15, '0'],
    ])(
        'hält ohne feste Breite beim Umschalten Wort und Fokus: %s, Bit %d',
        (source, index, toggled) => {
            type(source);
            const value = outputs()['DEC']?.replace(' ', '');
            const width = bits().length;
            const bit = query(`[data-bit="${index}"]`);
            bit.focus();
            bit.click();
            expect(display().value).toBe(toggled);
            expect(bits()).toHaveLength(width);
            expect(document.activeElement).toBe(bit);
            // Zweimal umgeschaltet steht wieder der alte Wert da.
            bit.click();
            expect(display().value).toBe(value);
            type('5');
            expect(bits()).toHaveLength(8);
        },
    );

    it('hält den Platz der längsten Zahl frei, damit das Bitfeld nicht springt', () => {
        const longest = (): (string | undefined)[] =>
            [...document.querySelectorAll<HTMLElement>('.radix-value')].map(
                ({ dataset }) => dataset['longest'],
            );
        setWidth(16);
        type('5');
        const reserved = ['8000', '-32 768', '100 000', '1000 0000 0000 0000'];
        expect(longest()).toEqual(reserved);
        click('[data-bit="15"]');
        expect(longest()).toEqual(reserved);
        setWidth('free');
        type('1/3');
        expect(longest()).toEqual(['', '', '', '']);
        // Eine Meldung über dem Bitfeld verschöbe es ebenfalls.
        const position = query('[data-base-status]').compareDocumentPosition(
            query('#radix-panel-number'),
        );
        expect(position & Node.DOCUMENT_POSITION_PRECEDING).not.toBe(0);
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
        // Über und unter dem Feld gibt es nichts; seitwärts zu springen wäre falsch.
        for (const [bit, key] of [
            ['11', 'ArrowUp'],
            ['5', 'ArrowDown'],
        ] as const) {
            query(`[data-bit="${bit}"]`).focus();
            expect(press(document.activeElement as HTMLElement, key)).toBe(true);
            expect(focused()).toBe(bit);
        }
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
            Rundungsfehler: '≈ 5.55112·10⁻¹⁸',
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
            [...document.querySelectorAll('.radix-steps h2')].map((title) => title.textContent);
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
            'Vorzeichen',
        ]);
        expect(text('#radix-panel-steps')).toContain('−5₁₆ = −101₂');
        click('[data-base-mode=DEC]');
        setWidth(8);
        type('-42');
        expect(text('#radix-panel-steps')).toMatch(/: 11010110₂.*: D6₁₆$/);
        click('#radix-tab-number');
        expect(outputs()['HEX']).toBe('D6');
    });

    it('erklärt in fester Breite die Stellen des Bitmusters', () => {
        setWidth(8);
        click('[data-base-mode=HEX]');
        type('FF');
        click('#radix-tab-steps');
        expect(text('#radix-panel-steps')).toContain('Summe: 255 − 2⁸ = −1');
        expect(text('#radix-panel-steps')).toContain('Reste von unten nach oben: 11111111₂');
    });

    it('baut den Rechenweg erst im offenen Reiter und dort auch für riesige Zahlen', () => {
        type('1<<20000');
        expect(query('#radix-panel-steps').childElementCount).toBe(0);
        click('#radix-tab-steps');
        expect(text('#radix-panel-steps')).toContain('… 19961 weitere Schritte …');
        type('6');
        expect(text('#radix-panel-steps')).toContain('110₂');
        click('#radix-tab-number');
        expect(outputs()['BIN']).toBe('110');
    });

    const example = (source: string): HTMLElement => {
        const found = [
            ...document.querySelectorAll<HTMLElement>('#view2 .report-examples button'),
        ].find((item) => item.firstElementChild?.textContent === source);
        if (found === undefined) throw new Error(source);
        return found;
    };

    it('zeigt das Beispiel 0.1 auch nach „Bits deuten“ als Gleitkommazahl', () => {
        choose('[data-radix-reading]', 'decode');
        example('0.1').click();
        expect(facts('float')['Gespeichert']).toMatch(/^0\.1000000000000000055/);
    });

    it.each([
        ['-42', 'steps'],
        ['0xF0 OR 0b1010', 'number'],
    ])('gibt den Fokus des Beispiels %s weiter', (source, tab) => {
        example(source).focus();
        example(source).click();
        expect(document.activeElement).toBe(display());
        type('');
        click('#radix-tab-number');
        // Auf einem Telefon öffnete das Textfeld die Bildschirmtastatur.
        environment.prefersReducedMotion = true;
        example(source).focus();
        example(source).click();
        expect(document.activeElement).toBe(query(`#radix-tab-${tab}`));
    });

    it('beginnt mit Beispielen', () => {
        expect(query('#view2 .report-examples').textContent).not.toContain('unten');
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

    it('unterscheidet im Verlauf gleiche Ziffern verschiedener Basen', () => {
        for (const base of ['DEC', 'BIN', 'HEX', 'OCT']) {
            type('');
            click(`[data-base-mode=${base}]`);
            type('10*11');
            click('#execute');
        }
        const entries = [...document.querySelectorAll<HTMLElement>('#view2 li button')];
        expect(entries.map(({ textContent }) => textContent)).toEqual([
            '10*11  (OCT, unbegrenzt)110',
            '10*11  (HEX, unbegrenzt)110',
            '10*11  (BIN, unbegrenzt)110',
            '10*11  (unbegrenzt)110',
        ]);
        entries[1]?.click();
        expect(outputs()['DEC']).toBe('272');
        entries[2]?.click();
        expect(outputs()['DEC']).toBe('6');
    });

    it('lässt den Verlauf nach einer neuen Rechnung offen', () => {
        const isOpen = (): boolean => query<HTMLDetailsElement>('#view2 details').open;
        type('100+100');
        click('#execute');
        expect(isOpen()).toBe(false);
        query('#view2 details').setAttribute('open', '');
        type('7');
        click('#execute');
        expect(isOpen()).toBe(true);
        click('#power');
        click('#power');
        openTab('BIN');
        type('7');
        click('#execute');
        expect(isOpen()).toBe(false);
    });

    it.each([
        ['DEC', 'free', '5', 'ANS*2', '(5)*2', '10'],
        ['DEC', 'free', '-1/3', 'ans²', '(-1/3)²', '0.(1)'],
        ['DEC', 'free', '5', '√ANS²', '√((5)²)', '5'],
        ['DEC', 'free', '-42', '√ANS**2', '√+(-42)**2', '42'],
        ['HEX', 8, 'FF', '-ANS', '-(FF)', '1'],
        ['DEC', 8, '200', 'ANS-1', '(-56)-1', '-57'],
    ] as const)(
        'hält im Verlauf den damaligen Wert von ANS fest: %s, Breite %s, %s, %s',
        (base, width, first, second, source, result) => {
            click(`[data-base-mode=${base}]`);
            setWidth(width);
            type(first);
            click('#execute');
            type(second);
            click('#execute');
            const recorded = outputs();
            type('7');
            click('#execute');
            const entry = document.querySelectorAll<HTMLElement>('#view2 li button')[1];
            expect(entry?.textContent.startsWith(`${source}  `)).toBe(true);
            entry?.click();
            expect(display().value).toBe(source);
            expect(outputs()).toEqual(recorded);
            expect(outputs()['DEC']).toBe(result);
        },
    );

    it('schneidet ANS im Verlauf auf die Wortbreite zu und kürzt lange Zahlen', () => {
        const item = (): HTMLElement => query('#view2 li button');
        type('300');
        click('#execute');
        setWidth(8);
        type('ANS*2');
        click('#execute');
        expect(item().textContent).toBe('(44)*2  (int8)88');
        type('7');
        click('#execute');
        document.querySelectorAll<HTMLElement>('#view2 li button')[1]?.click();
        expect(outputs()['DEC']).toBe('88');
        setWidth('free');
        type('1'.repeat(1000));
        click('#execute');
        const short = `${'1'.repeat(40)}…${'1'.repeat(40)}`;
        expect(item().textContent).toBe(`${short}  (unbegrenzt)${short}`);
        item().click();
        expect(display().value).toBe('1'.repeat(1000));
    });

    it('zeigt nach = denselben Wert, auch bei Tausenden Ziffern', () => {
        type('3**12500/2**100');
        const before = outputs();
        click('#execute');
        expect(status()).toBe('');
        expect(display().value).toMatch(/^\d{5000,}\.\d+$/);
        expect(outputs()).toEqual(before);
    });

    it('sagt auch nach =, dass ein irrationales ANS gerundet ist', () => {
        openTab('STD');
        type('√(2)');
        click('#execute');
        openTab('BIN');
        type('ANS*2');
        const notice = 'ANS × 2 ≈ 2.82842712475, denn ANS ist hier gerundet.';
        expect(status()).toBe(notice);
        click('#execute');
        expect(status()).toBe(notice);
    });

    /** Legt ein Ergebnis aus STD als ANS ab und kommt damit nach BIN. */
    const bring = (source: string): void => {
        openTab('STD');
        type(source);
        click('#execute');
        openTab('BIN');
    };
    const bringRoot = (): void => {
        bring('√(2)');
    };

    it('zeigt, merkt und zerlegt ein gerundetes Ergebnis nirgends als genaues', () => {
        bringRoot();
        type('ANS*2');
        const rounded = {
            HEX: '≈ 2.D413CCCFE',
            DEC: '≈ 2.82842712475',
            OCT: '≈ 2.650117146376',
            BIN: '≈ 10.1101010000010011110011001100111111101',
        };
        expect(outputs()).toEqual(rounded);
        click('#execute');
        expect(display().value).toBe('2.82842712474619');
        expect(text('#view2 li button')).toBe(
            'ANS*2  (unbegrenzt, Ans ≈ 1.41421356237)≈ 2.82842712475',
        );
        // Auch in einer anderen Basis und nach einem zweiten = bleibt das Ergebnis gerundet.
        click('[data-base-mode=HEX]');
        expect(display().value).toBe('2.D413CCCFE78');
        expect(outputs()).toEqual(rounded);
        expect(status()).toBe('Das Ergebnis ist gerundet.');
        click('#execute');
        expect(outputs()).toEqual(rounded);
        expect(document.querySelectorAll('#view2 li')).toHaveLength(1);
        click('#radix-tab-steps');
        expect(text('#radix-panel-steps')).toContain('Umgerechnet wird 2.82842712475.');
        // 2√2 = 2^1,5 hat dieselbe Mantisse wie √2.
        click('#radix-tab-float');
        expect(facts('float')).toMatchObject({ Muster: '0x4006A09E667F3BCD' });
        expect(facts('float')).not.toHaveProperty('Rundungsfehler');
        choose('[data-radix-float]', 'binary128');
        expect(facts('float')['Muster']).toBe('0x40006A09E667F3BCC908B2FB1366EA95');
        click('#radix-tab-number');
        // Was jemand selbst eintippt, ist wieder eine genaue Zahl.
        type('2.8');
        expect(outputs()).toMatchObject({ HEX: '2.8', DEC: '2.5' });
    });

    it('behält ein gerundetes Ergebnis auch bei einem Basiswechsel in fester Breite', () => {
        bringRoot();
        type('ANS*2');
        click('#execute');
        setWidth(8);
        expect(status()).toBe('Das Ergebnis ist gerundet; 8 Bit brauchen eine genaue ganze Zahl');
        click('[data-base-mode=HEX]');
        expect(display().value).toBe('2.D413CCCFE78');
        setWidth('free');
        expect(outputs()).toMatchObject({ HEX: '≈ 2.D413CCCFE', DEC: '≈ 2.82842712475' });
        click('[data-base-mode=DEC]');
        expect(display().value).toBe('2.82842712474619');
    });

    it('hält eine gerundete Rechnung auch fest, wenn vor = die Basis wechselt', () => {
        const entries = (): (string | null)[] =>
            [...document.querySelectorAll('#view2 li')].map(({ textContent }) => textContent);
        bringRoot();
        type('ANS*2');
        click('[data-base-mode=HEX]');
        click('[data-base-mode=OCT]');
        expect(entries()).toEqual([]);
        click('#execute');
        const entry = 'ANS*2  (unbegrenzt, Ans ≈ 1.41421356237)≈ 2.82842712475';
        expect(entries()).toEqual([entry]);
        click('[data-base-mode=HEX]');
        click('#execute');
        expect(entries()).toEqual([entry]);
        query('#view2 li button').click();
        expect(display().value).toBe('ANS*2');
        expect(outputs()['DEC']).toBe('≈ 2.82842712475');
        // Eine genaue Zahl steht so im Verlauf, wie sie bestätigt wurde.
        type('5*2');
        click('[data-base-mode=HEX]');
        click('#execute');
        expect(entries()[0]).toBe('A  (HEX, unbegrenzt)A');
    });

    it('zeigt von einer gerundeten Zahl weder Bits noch Kennwerte, auch wenn sie ganz aussieht', () => {
        // STD kennt beide nur als Gleitkommazahl; 116730397826141870 ist zufällig eine ganze Zahl.
        bring('x^5 = x+1');
        bring('Ans·10^17');
        type('5');
        expect(query('.radix-bits').hidden).toBe(false);
        expect(facts('number')).not.toEqual({});
        type('ANS');
        expect(outputs()['DEC']).toBe('≈ 116 730 397 826 000 000');
        expect(query('.radix-bits').hidden).toBe(true);
        expect(facts('number')).toEqual({});
    });

    it('rechnet mit dem eigenen Ergebnis so genau weiter, wie es bekannt ist', () => {
        bringRoot();
        type('ANS*2');
        click('#execute');
        type('ANS/2');
        click('#radix-tab-float');
        choose('[data-radix-float]', 'binary128');
        expect(facts('float')['Muster']).toBe('0x3FFF6A09E667F3BCC908B2FB1366EA95');
        // Auch jenseits der Gleitkommazahlen; die anderen Modi bekommen dann kein ANS.
        type('ANS*10**400');
        click('#execute');
        type('ANS/10**400');
        expect(status()).toBe('ANS ÷ 10**400 ≈ 2.82842712475, denn ANS ist hier gerundet.');
        bring('7');
        type('ANS');
        expect(status()).toBe('');
        expect(display().value).toBe('ANS');
        click('#radix-tab-number');
        expect(outputs()['DEC']).toBe('7');
    });

    it.each(['ANS*10**400', 'ANS/10**400', 'ANS/10**320'])(
        'gibt %s nicht mit falschen Ziffern weiter und sagt, warum',
        (source) => {
            bringRoot();
            type(source);
            click('#execute');
            bring('Ans·1');
            expect(text('.std-shell [role="alert"]')).toBe(
                'Das letzte Ergebnis ist für ANS zu groß oder zu klein.',
            );
        },
    );

    it('zeigt ein Gleitkommamuster nur, wenn jedes Bit feststeht', () => {
        // Die Lösung 1.16730397826141868… kennt STD nur als Gleitkommazahl.
        bring('x^5 = x+1');
        click('#radix-tab-float');
        choose('[data-radix-float]', 'binary32');
        type('ANS');
        expect(facts('float')['Muster']).toBe('0x3F956A37');
        type('ANS*5');
        expect(facts('float')['Muster']).toBe('0x40BAC4C5');
        for (const [format, name] of [
            ['binary64', 'double (64 Bit)'],
            ['binary128', 'quad (128 Bit)'],
        ] as const) {
            choose('[data-radix-float]', format);
            expect(text('.radix-float')).toBe(
                `Für ${name} ist der gerundete Wert nicht genau genug bekannt`,
            );
        }
        choose('[data-radix-reading]', 'decode');
        expect(text('.radix-float')).toBe('Kein Bitmuster mit 128 Bit');
    });

    it('rechnet eine Zeile aus dem Verlauf mit ihrem damaligen ANS', () => {
        bringRoot();
        type('ANS*2');
        click('#execute');
        type('7');
        click('#execute');
        document.querySelectorAll<HTMLElement>('#view2 li button')[1]?.click();
        expect(display().value).toBe('ANS*2');
        const notice = 'ANS × 2 ≈ 2.82842712475, gerechnet mit dem damaligen ANS ≈ 1.41421356237.';
        expect(status()).toBe(notice);
        // Wer weiterschreibt, meint das letzte Ergebnis.
        type('ANS*3');
        expect(status()).toBe('ANS × 3 = 21');
        document.querySelectorAll<HTMLElement>('#view2 li button')[1]?.click();
        openTab('STD');
        openTab('BIN');
        expect(status()).toBe(notice);
        openTab('STD');
        type('5');
        click('#execute');
        openTab('BIN');
        expect(status()).toBe('ANS × 2 = 10');
    });

    it('zeigt eine abgelehnte Eingabe nach = als Fehler am Feld', () => {
        const field = (): string | null => display().getAttribute('aria-invalid');
        const tone = (): string => query('[data-base-status]').className;
        type('2+');
        expect([tone(), field()]).toEqual(['report-message is-info', null]);
        click('#execute');
        expect([tone(), field()]).toEqual(['report-message is-error', 'true']);
        expect(status()).toBe('Ausdruck unvollständig');
        type('2+1');
        expect([tone(), field()]).toEqual(['report-message is-info', null]);
        type('2$');
        expect(field()).toBe('true');
        // Die Eingabezeile gehört auch STD.
        openTab('STD');
        expect(field()).toBeNull();
        openTab('BIN');
        expect(field()).toBe('true');
        click('#clear');
        expect(field()).toBeNull();
    });

    it('nennt bei Folgefehlern den Überlauf', () => {
        setWidth(8);
        type('1 << 200');
        expect(status()).toBe(
            'Überlauf: 200 passt nicht in int8 und zählt als −56. Schiebeweite darf nicht negativ sein',
        );
        expect(outputs()['DEC']).toBe('–');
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
        expect(text('[data-conv-status]')).toBe('ANS hat zu viele Stellen für dieses Feld.');
    });

    it('kopiert einen Wert ohne Gruppen', async () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        type('0xFFFFF');
        click('[aria-label="HEX kopieren"]');
        expect(writeText).toHaveBeenCalledWith('FFFFF');
        await Promise.resolve();
    });

    it.each([
        ['1/3', 'DEC', '1/3'],
        ['-1/6', 'HEX', '-1/6'],
        ['1/10', 'BIN', '1/1010'],
        ['1/9973', 'DEC', '1/9973'],
        ['1/8', 'DEC', '0.125'],
    ])('kopiert %s in %s so, dass sich der Wert wieder lesen lässt', (source, base, expected) => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        type(source);
        const value = outputs();
        click(`[aria-label="${base} kopieren"]`);
        expect(writeText).toHaveBeenCalledWith(expected);
        click(`[data-base-mode=${base}]`);
        type(expected);
        expect(outputs()).toEqual(value);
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
