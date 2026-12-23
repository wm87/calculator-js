import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    click,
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

const INPUT = '[data-conv-input]';

const choose = (name: string, value: string): void => {
    const select = query<HTMLSelectElement>(`[data-conv-${name}]`);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
};
const valueOf = (selector: string): string => query<HTMLInputElement>(selector).value;
const output = (): string => text('[data-conv-output]');
const status = (): string => text('[data-conv-status]');
const units = (): string[] => ['cat', 'from', 'to'].map((name) => valueOf(`[data-conv-${name}]`));
const facts = (): Record<string, string> =>
    Object.fromEntries(
        [...document.querySelectorAll('#conv-panel-result dt')].map((term) => [
            term.textContent,
            term.nextElementSibling?.textContent ?? '',
        ]),
    );

beforeEach(async () => {
    mountApp('#conv');
    await vi.waitFor(() => query(INPUT), { timeout: 20_000 });
});
afterEach(unmountApp);

describe('CONV', () => {
    it('rechnet live und tauscht die Einheiten', () => {
        expect(output()).toBe('0.001 km');
        choose('cat', 'temperature');
        type('0', INPUT);
        expect(text('.conv-question')).toBe('0 °C =');
        expect(output()).toBe('32 °F');
        click('[data-conv-swap]');
        expect(output()).toBe('≈ −17.7777777778 °C');
        expect(facts()['Exakt']).toBe('−160/9 °C');
        choose('to', 'K');
        expect(output()).toBe('≈ 255.372222222 K');
        type('-500', INPUT);
        expect(status()).toContain('Nullpunkts');
        expect(query('.conv-answer').hidden).toBe(true);
    });

    it('übernimmt Einheiten aus der Eingabe in die Auswahl', () => {
        type('5 ft 11 in → cm', INPUT);
        expect(output()).toBe('180.34 cm');
        expect(text('.conv-question')).toBe('5 ft 11 in =');
        expect(units()).toEqual(['length', 'ft', 'cm']);
        type('100 km/h', INPUT);
        expect(units()).toEqual(['speed', 'km/h', 'm/s']);
        expect(output()).toBe('≈ 27.7777777778 m/s');
        type('100 km/h in mph', INPUT);
        expect(output()).toBe('≈ 62.1371192237 mph');
        type('7 l/100 km → mi/gal', INPUT);
        expect(facts()).toHaveProperty('Hinweis: Kehrwert');
        type('90 ° → rad', INPUT);
        expect(facts()['Exakt']).toBe('π/2 rad');
    });

    it('behält bei „in Worten“ genannte Einheiten nach einer neuen Auswahl nicht bei', () => {
        type('5 ft 6 in → cm', INPUT);
        choose('to', 'm');
        expect(valueOf(INPUT)).toBe('5.5');
        expect(output()).toBe('1.6764 m');
        type('1 ft 1 in → cm', INPUT);
        click('[data-conv-swap]');
        expect(valueOf(INPUT)).toBe('13/12');
        expect(units()).toEqual(['length', 'cm', 'ft']);
    });

    it('rechnet mit frei geschriebenen Einheiten', () => {
        choose('cat', 'custom');
        expect(query('[data-conv-from]').hidden).toBe(true);
        type('kg·m/s²', '[data-conv-custom-from]');
        type('kN', '[data-conv-custom-to]');
        type('500', INPUT);
        expect(output()).toBe('0.5 kN');
        type('kg', '[data-conv-custom-to]');
        expect(status()).toContain('Kraft, M·L·T⁻²');
        type('m/', '[data-conv-custom-to]');
        expect(status()).toBe('Einheit unvollständig');
        expect(query('[data-conv-status]').classList).toContain('is-info');
        query('[data-conv-custom-to]').focus();
        type('', '[data-conv-custom-to]');
        click('[data-conv-insert="²"]');
        expect(valueOf('[data-conv-custom-to]')).toBe('²');
        choose('cat', 'mass');
        expect(query('[data-conv-custom-to]').hidden).toBe(true);
        expect(output()).toBe('≈ 1102.31131092 lb');
    });

    it('wechselt bei unbekannten Zusammensetzungen selbst zu den freien Einheiten', () => {
        type('1 J/(kg·K) → cal/(g·K)', INPUT);
        expect(valueOf('[data-conv-cat]')).toBe('custom');
        expect(valueOf('[data-conv-custom-to]')).toBe('cal/(g·K)');
        expect(output()).toBe('≈ 0.000239005736138 cal/(g·K)');
        click('#conv-tab-table');
        expect(text('#conv-panel-table')).toContain('keine Vergleichstabelle');
        type('3 kg·m', INPUT);
        expect(output()).toBe('3 kg·m');
    });

    it('stellt die Genauigkeit ein', () => {
        type('1 km → mi', INPUT);
        choose('digits', '3');
        expect(output()).toBe('≈ 0.621 mi');
        choose('digits', '40');
        expect(output()).toBe('≈ 0.6213711922373339696174341843633182215859 mi');
        choose('digits', 'input');
        expect(output()).toBe('≈ 0.62 mi');
        type('1.500 km → mi', INPUT);
        expect(output()).toBe('≈ 0.9321 mi');
        type('5 ft 11 in → m', INPUT);
        expect(output()).toBe('1.8034 m');
    });

    it('vergleicht alle Einheiten und gibt sie als CSV aus', async () => {
        type('1 bar', INPUT);
        click('#conv-tab-table');
        const rows = [...document.querySelectorAll('.conv-table tbody tr')];
        expect(rows).toHaveLength(11);
        expect(text('.conv-table .is-target button')).toBe('psi');
        click('[aria-label="Nach Torr umrechnen: Torr"]');
        expect(valueOf('[data-conv-to]')).toBe('Torr');
        expect(valueOf(INPUT)).toBe('1');
        click('[data-conv-csv]');
        const [download] = environment.downloads;
        expect(download?.name).toBe('umrechnung.csv');
        expect(await download?.blob.text()).toContain('100000');
    });

    it('zeigt den Rechenweg', () => {
        type('20 °C → °F', INPUT);
        click('#conv-tab-steps');
        expect(document.querySelectorAll('#conv-panel-steps li')).toHaveLength(3);
        expect(text('#conv-panel-steps')).toContain('(20 + 273.15) · 1 = 293.15 K');
        type('', INPUT);
        expect(text('#conv-panel-steps')).toBe('Noch kein Rechenweg.');
    });

    it('beginnt bei leerem Feld mit Beispielen', () => {
        type('', INPUT);
        const examples = [
            ...document.querySelectorAll<HTMLElement>('#view5 .report-examples button'),
        ];
        expect(examples).toHaveLength(4);
        for (const example of examples) {
            example.click();
            expect(status()).toBe('');
            expect(output()).not.toBe('–');
        }
    });

    it('führt einen Verlauf und stellt Einträge wieder her', () => {
        type('5 ft 11 in → cm', INPUT);
        press(query(INPUT), 'Enter');
        type('3 kg → lb', INPUT);
        click('#execute');
        expect(text('#view5 summary')).toBe('Verlauf (2)');
        [...document.querySelectorAll<HTMLElement>('.conv-history-item')][1]?.click();
        expect(valueOf(INPUT)).toBe('5 ft 11 in → cm');
        expect(units()).toEqual(['length', 'ft', 'cm']);
        type('abc', INPUT);
        click('#execute');
        expect(status()).toBe('Ungültige Zahl.');
        expect(text('#view5 summary')).toBe('Verlauf (2)');
        click('#clear');
        expect(valueOf(INPUT)).toBe('');
        click('#power');
        click('#power');
        openTab('CONV');
        expect(document.querySelector('.conv-history-item')).toBeNull();
        expect(output()).toBe('0.001 km');
    });

    it('tauscht ANS mit den anderen Modi', () => {
        click('[data-conv-ans]');
        expect(status()).toBe('Noch kein ANS-Ergebnis vorhanden.');
        openTab('STD');
        type('2×21');
        click('#execute');
        openTab('CONV');
        click('[data-conv-ans]');
        expect(output()).toBe('0.042 km');
        pressKeys('0', '=');
        expect(output()).toBe('0.42 km');
        openTab('STD');
        type('ans·100');
        click('#execute');
        expect(text('[role="log"]')).toContain('42');
    });

    it('übernimmt ANS ohne Rundungsreste', () => {
        openTab('STD');
        type('1÷10');
        click('#execute');
        openTab('CONV');
        click('[data-conv-ans]');
        expect(valueOf(INPUT)).toBe('0.1');
        expect(output()).toBe('0.0001 km');
        type('1 Qm^12 → qm^12', INPUT);
        click('#execute');
        expect(output()).toContain('·10⁷²⁰');
        click('[data-conv-ans]');
        expect(valueOf(INPUT)).toBe('0.1');
    });

    it('setzt mit ÷ einen Schrägstrich zwischen Einheiten', () => {
        type('', INPUT);
        pressKeys('1', '÷', '4');
        expect(valueOf(INPUT)).toBe('1/4');
        expect(output()).toBe('0.00025 km');
    });

    it('kopiert Zahl oder Gleichung', () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        type('-1 m → km', INPUT);
        const [number, equation] = document.querySelectorAll<HTMLElement>(
            '#view5 .report-export button',
        );
        number?.click();
        equation?.click();
        expect(writeText.mock.calls).toEqual([['-0.001'], ['−1 m = −0.001 km']]);
    });
});
