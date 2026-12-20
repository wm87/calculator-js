# FX-007 · Scientific Calculator

Ein wissenschaftlicher Taschenrechner für den Browser – entwickelt als kompaktes, responsives Instrument für numerische Berechnungen, lineare Algebra, Zahlensysteme, Funktionsanalyse und Einheitenumrechnung.

Die Oberfläche bündelt sechs Arbeitsmodi in einem konsistenten Bedienkonzept. Berechnungen laufen clientseitig; es ist kein Backend erforderlich.

<p align="center">
  <img src="docs/images/fx-007-calculator.png" alt="FX-007 Taschenrechner mit der Beispielrechnung 2 + 3 × 4 = 14" width="100%">
</p>

_Screenshot der laufenden Anwendung im STD-Modus._

## Showcase

| Modus    | Im Alltag                                                                | Beispiel                                      |
| -------- | ------------------------------------------------------------------------ | --------------------------------------------- |
| **STD**  | Ausdruck eingeben, Ergebnis übernehmen und mit ANS weiterrechnen         | `2 + 3 × 4` → `14`; anschließend `+ 5` → `19` |
| **MAT**  | Matrizen anlegen, transformieren und algebraisch auswerten               | `A = [[1, 2], [3, 4]]` → `det(A) = −2`        |
| **BIN**  | Dezimal-, Binär-, Oktal- und Hexadezimalwerte direkt vergleichen         | `182₁₀` → `10110110₂` · `266₈` · `B6₁₆`       |
| **PLOT** | Funktionen plotten, untersuchen, Werte inspizieren und Daten exportieren | `x^2` im Intervall `[-10, 10]`                |
| **TRIG** | Trigonometrische Funktionen im DEG- oder RAD-Modus berechnen             | `sin(30)` im DEG-Modus → `0.5`                |
| **CONV** | Werte zwischen Einheiten umrechnen – live bei jeder Eingabe              | `1 km` → `1000 m`                             |

### Die sechs Modi im Rechner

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
        <img src="docs/images/fx-007-mat.png" alt="MAT-Modus mit Matrixoperationen und dem angezeigten Ergebnis det(A) = −2" width="100%">
        <p>Matrixoperationen und Determinante: Für <code>A = [[1, 2], [3, 4]]</code> gilt <code>det(A) = −2</code>.</p>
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
  </tbody>
</table>

### Ein Instrument, sechs Arbeitsmodi

- **STD – Standardrechnung:** Klammern, Punkt-vor-Strich, implizite Multiplikation, Vorzeichen, Potenzen, Wurzeln, Logarithmen, Konstanten `π` und `e` sowie Prozent-, Quadrat-, Kubik- und Fakultätsoperatoren im Ausdruckskern. Verlauf und ANS unterstützen Folgerechnungen.
- **MAT – Matrizen:** Matrizen von 1×1 bis 8×8 dimensionieren, addieren, subtrahieren, multiplizieren, transponieren, Determinanten berechnen und Inversen bilden. Einheitsmatrix, Zufallswerte, Verlauf und CSV-Export sind integriert.
- **BIN – Zahlensysteme:** Ganze Zahlen zwischen Dezimal, Binär, Oktal und Hexadezimal umrechnen. Die vier Darstellungen werden gleichzeitig angezeigt; ein Wechsel der aktiven Basis interpretiert die Eingabe neu.
- **PLOT – Funktionsanalyse:** Bis zu fünf Funktionen mit Semikolon oder Zeilenumbruch trennen. Graphen zoomen und verschieben, einen x-Wert inspizieren, Ableitungen und Analysewerte anzeigen sowie die berechneten Reihen als CSV exportieren.
- **TRIG – Trigonometrie:** Sinus, Kosinus und Tangens, inverse und hyperbolische Funktionen. Der Winkelmodus DEG/RAD wird berücksichtigt; undefinierte Tangenswerte werden gemeldet.
- **CONV – Einheiten:** Länge, Masse, Temperatur, Geschwindigkeit und Datenmengen. Der Konverter aktualisiert das Ergebnis live, unterstützt Einheitenwechsel und ANS-Übernahme und protokolliert Umrechnungen.

### Bedienung und Gestaltung

- Dunkles und helles Theme mit aufeinander abgestimmten Rechner-, Display- und Tastenfarben.
- Responsives Layout für Desktop- und schmale Viewports.
- Tastatureingabe im Display; `Enter` löst die Rechnung aus. `AC` löscht die Eingabe, `⌫` entfernt Zeichen.
- Im STD-Modus lässt sich mit den Pfeiltasten durch den Verlauf navigieren.
- ANS steht nach einer erfolgreichen Standardrechnung auch in TRIG und CONV zur Verfügung.
- Rechenfehler und ungültige Eingaben werden sichtbar gemeldet, statt als scheinbar gültige Ergebnisse ausgegeben zu werden.

## Schnellstart

### Voraussetzungen

- Node.js `>=22.12.0`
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
| `npm run format`        | Unterstützte Projektdateien mit Prettier formatieren     |
| `npm run format:check`  | Formatierung ohne Änderungen prüfen                      |
| `npm run lint`          | ESLint für `src/` und `tests/` ausführen                 |
| `npm test`              | Vitest-Tests einmalig ausführen                          |
| `npm run test:watch`    | Tests im Watch-Modus starten                             |
| `npm run test:coverage` | Tests mit V8-Coverage ausführen                          |
| `npm run build`         | Produktionsbuild erstellen                               |
| `npm run audit`         | npm-Abhängigkeiten auf bekannte Advisories prüfen        |
| `npm run check`         | Format, Lint, Coverage-Tests und Build kombiniert prüfen |

Die Coverage-Grenzwerte stehen in [`vite.config.js`](./vite.config.js): 75 % Statements, 68 % Branches, 80 % Funktionen und 82 % Zeilen. Tests liegen in `tests/` und verwenden Vitest mit jsdom für DOM-nahe Funktionen.

GitHub Actions führt auf Pushes und Pull Requests `npm ci`, `npm run check` und `npm audit` aus. Die Workflow-Definition liegt unter [`.github/workflows/ci.yml`](./.github/workflows/ci.yml).

## Technischer Aufbau

```text
index.html                 App-Shell und Tastenfeld
src/
  main.js                  App-Einstieg, Ansichten und Interaktionen
  core/                    Ausdrucksauswertung, Matrizen, Basen, Einheiten, Analyse
  features/                UI-Features und Untermenüs
  plot/                    Plot-Controller und Chart-Integration
  state/                   UI-Zustand
  styles/                  Themes und Ansichts-Styles
  assets/                  Technische SVG-Illustration
tests/                     Vitest-Regressionstests
```

- **Ausdrucksauswertung:** Tokenizer und Stack-basierter Evaluator sind getrennt und ohne `eval` implementiert.
- **Plot-Modul:** Plot- und Analysecode wird erst bei Bedarf geladen, wenn der PLOT-Modus geöffnet wird.
- **Build:** Vite erzeugt einen Build für moderne Browser (`es2022`) und teilt Chart- und Math-Abhängigkeiten in separate Chunks auf.
- **Datenhaltung:** Kein Server und keine Konten. Theme-Einstellung wird lokal gespeichert; Berechnungsverlauf und ANS gehören zur laufenden Sitzung.

## Grenzen und Hinweise

- Für den Produktionsbuild werden moderne Browser mit ES2022-Unterstützung vorausgesetzt.
- BIN verarbeitet in der interaktiven Ansicht sichere JavaScript-Ganzzahlen. Werte außerhalb des sicheren Ganzzahlbereichs werden nicht als exakte Werte unterstützt.
- Plot-Analysen sind numerische Näherungen innerhalb des gewählten Intervalls; sie ersetzen keinen symbolischen Beweis.
- Temperaturwerte unterhalb des absoluten Nullpunkts werden abgewiesen.

## Lizenz

Im Repository ist derzeit keine Lizenzdatei hinterlegt. Eine Nutzung oder Weiterverteilung sollte daher nicht als durch eine Open-Source-Lizenz freigegeben angenommen werden.
