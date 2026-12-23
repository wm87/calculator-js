# FX-007 · Scientific Calculator

Ein wissenschaftlicher Taschenrechner für den Browser – entwickelt als kompaktes, responsives Instrument für numerische Berechnungen, lineare Algebra, Zahlensysteme, Funktionsanalyse und Einheitenumrechnung.

Die Oberfläche bündelt sieben Arbeitsmodi in einem konsistenten Bedienkonzept. Berechnungen laufen clientseitig; es ist kein Backend erforderlich.

<p align="center">
  <img src="docs/images/fx-007-calculator.png" alt="FX-007 Taschenrechner mit der Beispielrechnung 2 + 3 × 4 = 14" width="100%">
</p>

_Screenshot der laufenden Anwendung im STD-Modus._

## Showcase

| Modus    | Im Alltag                                                                | Beispiel                                                |
| -------- | ------------------------------------------------------------------------ | ------------------------------------------------------- |
| **STD**  | Ausdruck eingeben, Ergebnis übernehmen und mit ANS weiterrechnen         | `2 + 3 × 4` → `14`; anschließend `+ 5` → `19`           |
| **MAT**  | Exakt mit Matrizen rechnen, zerlegen und Gleichungssysteme lösen         | `A = [[1, 2], [3, 4]]` → `A⁻¹ = [[−2, 1], [3/2, −1/2]]` |
| **BIN**  | Dezimal-, Binär-, Oktal- und Hexadezimalwerte direkt vergleichen         | `182₁₀` → `10110110₂` · `266₈` · `B6₁₆`                 |
| **PLOT** | Funktionen plotten, untersuchen, Werte inspizieren und Daten exportieren | `x^2` im Intervall `[-10, 10]`                          |
| **TRIG** | Trigonometrische Funktionen im DEG- oder RAD-Modus berechnen             | `sin(30)` im DEG-Modus → `0.5`                          |
| **CONV** | Werte zwischen Einheiten umrechnen – live bei jeder Eingabe              | `1 km` → `1000 m`                                       |
| **FRAC** | Mandelbrot-, Julia- und verwandte Mengen erkunden                        | „Tiefe Spirale“ bei 650-millionenfacher Vergrößerung    |

### Die sieben Modi im Rechner

Jeder Screenshot zeigt den ausgewählten Modus, das zugehörige Rechnerdisplay und eine aussagekräftige Beispielrechnung.

<table>
  <tbody>
    <tr>
      <td align="center" width="50%">
        <h4>STD · Standardrechnung</h4>
        <img src="docs/images/fx-007-std.png" alt="STD-Modus: 2 + 3 × 4 ergibt 14; das Ergebnis steht im Verlauf und als ANS bereit" width="100%">
        <p>Operatorrangfolge, Verlauf und ANS für direkte Folgerechnungen: <code>2 + 3 × 4 = 14</code>.</p>
      </td>
      <td align="center" width="50%">
        <h4>MAT · Matrizen</h4>
        <img src="docs/images/fx-007-mat.png" alt="MAT-Modus: Die Inverse einer Matrix als exakte Brüche, dazu Determinante und aufgeklappter Rechenweg" width="100%">
        <p>Exakte Brüche statt Rundung, auf Wunsch mit Rechenweg: <code>A⁻¹</code> für <code>A = [[1, 2], [3, 4]]</code>.</p>
      </td>
    </tr>
    <tr>
      <td align="center" width="50%">
        <h4>BIN · Zahlensysteme</h4>
        <img src="docs/images/fx-007-bin.png" alt="BIN-Modus: 182 dezimal wird als 10110110 binär, 266 oktal und B6 hexadezimal angezeigt" width="100%">
        <p>Vier Zahlensysteme gleichzeitig im Blick: <code>182₁₀ = 10110110₂ = 266₈ = B6₁₆</code>.</p>
      </td>
      <td align="center" width="50%">
        <h4>PLOT · Funktionsplotter</h4>
        <img src="docs/images/fx-007-plot.png" alt="PLOT-Modus mit dem Graphen der Parabel x zum Quadrat im Intervall von minus zehn bis zehn" width="100%">
        <p>Graph und Intervall interaktiv untersuchen; hier die Parabel <code>f(x) = x²</code> auf <code>[−10, 10]</code>.</p>
      </td>
    </tr>
    <tr>
      <td align="center" width="50%">
        <h4>TRIG · Trigonometrie</h4>
        <img src="docs/images/fx-007-trig.png" alt="TRIG-Modus in DEG: sin(30) ergibt 0,5" width="100%">
        <p>Winkelmodus DEG ist aktiv: <code>sin(30°) = 0.5</code>. RAD sowie inverse und hyperbolische Funktionen sind ebenfalls verfügbar.</p>
      </td>
      <td align="center" width="50%">
        <h4>CONV · Einheitenkonverter</h4>
        <img src="docs/images/fx-007-conv.png" alt="CONV-Modus: null Grad Celsius werden in 32 Grad Fahrenheit umgerechnet" width="100%">
        <p>Live-Umrechnung zwischen Einheiten: <code>0 °C = 32 °F</code>. Kategorien und Einheiten lassen sich direkt wechseln.</p>
      </td>
    </tr>
    <tr>
      <td align="center" colspan="2">
        <h4>FRAC · Fraktale</h4>
        <img src="docs/images/fx-007-frac.png" alt="FRAC-Modus mit einer Spirale aus der Mandelbrot-Menge in 1040-facher Vergrößerung" width="50%">
        <p>Stufenlos in Fraktale hineinzoomen; hier die „Dreifachspirale“ in der Mandelbrot-Menge.</p>
      </td>
    </tr>
  </tbody>
</table>

### Ein Instrument, sieben Arbeitsmodi

- **STD – Standardrechnung:** Klammern, Punkt-vor-Strich, implizite Multiplikation, Vorzeichen, Potenzen, Wurzeln, Logarithmen, Konstanten `π` und `e` sowie Prozent-, Quadrat-, Kubik- und Fakultätsoperatoren im Ausdruckskern. Verlauf und ANS unterstützen Folgerechnungen.
- **MAT – Matrizen:** Bis zu vier Matrizen (1×1 bis 8×8) in Ausdrücken wie `2A·B⁻¹ − 3E` verknüpfen. Gerechnet wird exakt mit Brüchen, umschaltbar auf Dezimalzahlen.
    - **Funktionen:** Determinante, Inverse, Transponierte, Rang, Spur, Zeilenstufenform, Kern, LU- und QR-Zerlegung, Eigenwerte mit Eigenvektoren (irrationale mit Wurzel, etwa `(5 + √33)/2`), Norm, Kondition und Gleichungssysteme `A·x = B` samt Lösungsraum.
    - **Rechenweg:** Zeilenumformungen Schritt für Schritt für Determinante, Inverse, Rang, Zeilenstufenform, LU und Gleichungssysteme.
    - **Eingabe:** Zellen nehmen auch `1/3`, `√2` oder `sin(30)` an. Pfeiltasten und `=` führen durch die Zellen, Tabellen lassen sich aus Tabellenkalkulationen einfügen.
    - **Ausgabe:** Ergebnisse in einer Matrix speichern, als Tabelle oder LaTeX kopieren oder als CSV sichern.
- **BIN – Zahlensysteme:** Ganze Zahlen zwischen Dezimal, Binär, Oktal und Hexadezimal umrechnen. Die vier Darstellungen werden gleichzeitig angezeigt; ein Wechsel der aktiven Basis rechnet die Eingabe um. Beliebig große Ganzzahlen bleiben exakt.
- **PLOT – Funktionsanalyse:** Bis zu fünf Funktionen mit Semikolon oder Zeilenumbruch trennen. Graphen per Mausrad oder Fingergeste zoomen und verschieben (Doppelklick setzt zurück), einen x-Wert inspizieren, Ableitungen und Analysewerte anzeigen sowie die berechneten Reihen als CSV exportieren.
- **TRIG – Trigonometrie:** Sinus, Kosinus und Tangens, inverse und hyperbolische Funktionen. Der Winkelmodus DEG/RAD wird berücksichtigt; undefinierte Tangenswerte werden gemeldet.
- **CONV – Einheiten:** Länge, Masse, Temperatur, Geschwindigkeit, Datenmengen, Fläche, Volumen, Zeit, Druck, Energie, Leistung und Drehmoment. Der Konverter aktualisiert das Ergebnis live, unterstützt Einheitenwechsel und ANS-Übernahme und protokolliert Umrechnungen.
- **FRAC – Fraktale:** Mandelbrot, Julia, Burning Ship und Tricorn mit Mausrad, Ziehen, Fingergesten oder Tastatur erkunden (Pfeiltasten, `+`, `−`, `0`). „Julia wählen“ macht einen Punkt der Mandelbrot-Menge zur Konstante der Julia-Menge. Dazu Farbpaletten, Detailgrad, ausgewählte Orte, Vollbild und PNG-Export.

### Bedienung und Gestaltung

- Dunkles und helles Theme mit aufeinander abgestimmten Rechner-, Display- und Tastenfarben.
- Responsives Layout für Desktop- und schmale Viewports.
- Das Tastenfeld schreibt in das aktive Feld des Modus, auch in PLOT, MAT, CONV und FRAC. Die Modi lassen sich mit den Pfeiltasten wechseln.
- Tastatureingabe im Display; `Enter` löst die Rechnung aus. `AC` löscht die Eingabe, `⌫` entfernt Zeichen.
- Im STD-Modus lässt sich mit den Pfeiltasten durch den Verlauf navigieren.
- `e` ist die Eulersche Zahl, ein großes `E` der Zehnerexponent: `2e+3` ≈ 8,44, `2E+3` = 2000.
- ANS steht nach einer erfolgreichen Standardrechnung auch in TRIG und CONV zur Verfügung.
- Rechenfehler und ungültige Eingaben werden sichtbar gemeldet, statt als scheinbar gültige Ergebnisse ausgegeben zu werden.

## Schnellstart

### Voraussetzungen

- Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`
- npm `>=10.8.2`

Die empfohlene Node-Version ist in [`.nvmrc`](./.nvmrc) festgelegt. Abhängigkeiten werden über [`package-lock.json`](./package-lock.json) reproduzierbar aufgelöst.

### Installieren und lokal starten

```sh
npm ci
npm run dev
```

Vite zeigt die lokale URL im Terminal an (standardmäßig `http://localhost:5173`). Der Entwicklungsserver unterstützt Hot Module Replacement.

### Produktionsbuild erstellen und lokal ansehen

```sh
npm run build
npm run preview
```

Der optimierte Build wird nach `dist/` geschrieben. `npm run preview` startet einen lokalen Server für genau diesen Build; die URL wird im Terminal ausgegeben.

### Einzeiler inklusive Checks

```sh
npm ci && npm run check && npm run preview
```

Jeder Schritt läuft nur, wenn der vorherige erfolgreich war. `npm run check` führt Formatprüfung, ESLint, Tests inklusive Coverage-Schwellen und den Produktionsbuild aus. Bei Erfolg startet anschließend die Build-Vorschau.

## Qualitätssicherung

| Befehl                  | Zweck                                                    |
| ----------------------- | -------------------------------------------------------- |
| `npm run format`        | Projektdateien mit Prettier formatieren                  |
| `npm run format:check`  | Formatierung ohne Änderungen prüfen                      |
| `npm run typecheck`     | Strikte TypeScript-Prüfung                               |
| `npm run lint`          | ESLint mit typbasierten Regeln ausführen                 |
| `npm test`              | Unit- und Integrationstests einmalig ausführen           |
| `npm run test:watch`    | Tests im Watch-Modus starten                             |
| `npm run test:coverage` | Tests mit V8-Coverage ausführen                          |
| `npm run test:e2e`      | Browser- und Barrierefreiheitstests gegen den Build      |
| `npm run build`         | Produktionsbuild erstellen                               |
| `npm run check`         | Format, Typen, Lint, Coverage-Tests und Build kombiniert |

Die Browsertests benötigen einmalig `npx playwright install chromium`. Alternativ nutzt `PLAYWRIGHT_CHANNEL=msedge` oder `chrome` einen bereits installierten Browser.

Die Coverage-Grenzwerte stehen in [`vite.config.ts`](./vite.config.ts). GitHub Actions führt `npm run check` und `npm audit` auf allen unterstützten Node-Versionen sowie die Browsertests aus, siehe [`.github/workflows/ci.yml`](./.github/workflows/ci.yml).

## Technischer Aufbau

```text
index.html                 App-Shell und Tastenfeld
src/
  main.ts                  Einstieg
  app.ts                   Verbindet Tastenfeld, Moduswahl und Ein/Aus-Zustand
  core/                    Reine Rechenlogik ohne DOM-Zugriff
    expression/            Tokenizer, Parser und mathematische Funktionen
    matrix/                Brüche, Elimination, Eigenwerte und Matrix-Ausdrücke
  views/                   Ein Modul je Modus, alle mit derselben View-Schnittstelle
  matrix/                  Matrizenrechner: Eingabeblätter und Ergebnisse (nachgeladen)
  plot/                    Plot-Ansicht, Chart.js-Anbindung und Analysetabellen (nachgeladen)
  fractal/                 Fraktal-Ansicht, Renderer, Worker und Gesten (nachgeladen)
  ui/                      DOM-Helfer, Theme, Intro und Textfelder
  styles/                  Design-Tokens, Grundgerüst und ein Stylesheet je Modus
tests/                     Unit-, Property- und Integrationstests (Vitest)
e2e/                       Browser- und Barrierefreiheitstests (Playwright, axe)
```

- **Schichten:** `core/` kennt weder DOM noch Oberfläche; ESLint erzwingt diese Grenze.
- **Ausdrucksauswertung:** Ein Parser mit rekursivem Abstieg wertet Tokens direkt aus, ohne `eval`.
- **Fehler:** Erwartete Fehler sind `CalculatorError` mit deutscher Meldung. Alles andere gilt als Programmfehler und wird nicht verschluckt.
- **Styles:** Themeabhängige Farben stehen nur in `styles/tokens.css`. Cascade Layers (`base`, `components`, `views`) legen den Vorrang fest, siehe `styles/index.css`.
- **Sicherheit:** Die Oberfläche entsteht ohne HTML-Strings. Der Build trägt eine strikte Content-Security-Policy mit Trusted Types.
- **Matrizen:** Alle Verfahren sind über einem Zahlbereich formuliert und laufen exakt mit Brüchen oder, sobald irrationale Zahlen vorkommen, mit Gleitkommazahlen. Eigenwerte sind Nullstellen des exakten charakteristischen Polynoms. Zufallstests prüfen Gesetze wie `A·A⁻¹ = E` und `A·v = λ·v`.
- **Nachladen:** MAT, PLOT mit Chart.js und mathjs sowie FRAC werden erst beim ersten Öffnen geladen.
- **Fraktale:** Web Worker berechnen das Bild blockweise mit 64-Bit-Zahlen. Bis es scharf ist, zeigt der Renderer das mitbewegte letzte Bild, deshalb bleibt die Bedienung flüssig.
- **Datenhaltung:** Kein Server und keine Konten. Nur die Theme-Einstellung wird lokal gespeichert.

## Grenzen und Hinweise

- Für den Produktionsbuild werden moderne Browser mit ES2022-Unterstützung vorausgesetzt.
- Plot-Analysen sind numerische Näherungen innerhalb des gewählten Intervalls; sie ersetzen keinen symbolischen Beweis.
- MAT rechnet mit irrationalen Einträgen wie `√2` gerundet. QR-Zerlegung, Norm und Kondition sind immer gerundet.
- FRAC vergrößert bis etwa zum Billionenfachen; tiefer reicht die Genauigkeit von 64-Bit-Zahlen nicht.
- Temperaturwerte unterhalb des absoluten Nullpunkts werden abgewiesen.

## Lizenz

[Apache License 2.0](./LICENSE)
