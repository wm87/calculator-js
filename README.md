<div align="center">

<img src="public/favicon.svg" width="72" height="72" alt="">

# FX-007

**Wissenschaftlicher Taschenrechner im Browser – exakt, schnell und ohne Anmeldung.**

[![CI](https://github.com/wm87/calculator-js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wm87/calculator-js/actions/workflows/ci.yml)
[![Demo](https://img.shields.io/website?url=https%3A%2F%2Fwm87.github.io%2Fcalculator-js%2F&label=Demo&up_message=online&down_message=offline)](https://wm87.github.io/calculator-js/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](./tsconfig.json)
[![Barrierefreiheit](https://img.shields.io/badge/WCAG_2.2_AA-automatisch_gepr%C3%BCft-15803d)](#qualität)
[![Lizenz](https://img.shields.io/badge/Lizenz-Apache_2.0-475569)](./LICENSE)

<a href="https://wm87.github.io/calculator-js/"><img src="docs/images/live-demo.svg" width="248" height="52" alt="Live-Demo öffnen"></a>

[Modi](#die-acht-modi) · [Bedienung](#bedienung) · [Schnellstart](#schnellstart) · [Architektur](#architektur) · [Qualität](#qualität) · [Mitwirken](#mitwirken)

<a href="https://wm87.github.io/calculator-js/"><img src="public/social-preview.png" width="100%" alt="FX-007 mit Funktionsplotter, Integralrechner und Fractal-Viewer nebeneinander"></a>

</div>

## Warum FX-007?

- **Exakt statt gerundet.** Matrizen rechnen mit Brüchen beliebiger Größe, Eigenwerte erscheinen als `(5 + √33)/2` und Integrale als `√π` oder `2√3π/3`.
- **Bewiesen statt behauptet.** Jede Stammfunktion wird durch Ableiten geprüft, eigentliche Integrale erhalten eine garantierte Einschließung.
- **Nachvollziehbar.** Der Rechenweg nennt jede Zeilenumformung und jede Ableitungs- und Integrationsregel.
- **Privat.** Alles läuft lokal im Browser. Es gibt keinen Server, keine Konten und kein Tracking.
- **Für alle bedienbar.** Tastatur, Maus und Touch, helles und dunkles Theme, vom Handy bis zum großen Bildschirm.

## Die acht Modi

Jeder Modus hat einen eigenen Direktlink in die Demo.

| Modus                                                  | Wofür                                                     | Zum Ausprobieren                                        |
| ------------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------- |
| [**STD**](https://wm87.github.io/calculator-js/#std)   | Rechnen mit Verlauf und ANS                               | `2 + 3 × 4` → `14`, danach `+ 5` → `19`                 |
| [**MAT**](https://wm87.github.io/calculator-js/#mat)   | Matrizen, Zerlegungen, Eigenwerte und Gleichungssysteme   | `A = [[1, 2], [3, 4]]` → `A⁻¹ = [[−2, 1], [3/2, −1/2]]` |
| [**BIN**](https://wm87.github.io/calculator-js/#bin)   | Dezimal, binär, oktal und hexadezimal nebeneinander       | `182` → `10110110` · `266` · `B6`                       |
| [**PLOT**](https://wm87.github.io/calculator-js/#plot) | Funktionen zeichnen und untersuchen                       | `sin(x); x^2/20`                                        |
| [**ANA**](https://wm87.github.io/calculator-js/#ana)   | Ableiten und Integrieren mit Rechenweg                    | `e^(-x²)` von `-∞` bis `∞` → `√π`                       |
| [**TRIG**](https://wm87.github.io/calculator-js/#trig) | Winkelfunktionen in Grad und Bogenmaß                     | `sin(30)` → `0.5`                                       |
| [**CONV**](https://wm87.github.io/calculator-js/#conv) | Zwölf Einheitenkategorien, live umgerechnet               | `0 °C` → `32 °F`                                        |
| [**FRAC**](https://wm87.github.io/calculator-js/#frac) | Mandelbrot, Julia und verwandte Mengen stufenlos erkunden | Orte → „Tiefe Spirale“                                  |

<table>
  <tr>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#ana"><img src="docs/images/fx-007-ana.png" alt="ANA: Das Integral von 1/(2 + cos x) von 0 bis 2π ist exakt 2√3π/3, mit bewiesener Einschließung"></a><br><b>ANA</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#mat"><img src="docs/images/fx-007-mat.png" alt="MAT: Inverse einer Matrix als exakte Brüche mit Determinante und Rechenweg"></a><br><b>MAT</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#plot"><img src="docs/images/fx-007-plot.png" alt="PLOT: Graph der Parabel x² mit markiertem Tiefpunkt"></a><br><b>PLOT</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#frac"><img src="docs/images/fx-007-frac.png" alt="FRAC: Spirale in der Mandelbrot-Menge, 1040-fach vergrößert"></a><br><b>FRAC</b></td>
  </tr>
</table>

<details>
<summary><b>Weitere Ansichten:</b> STD, BIN, TRIG und CONV</summary>
<br>
<table>
  <tr>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#std"><img src="docs/images/fx-007-std.png" alt="STD: 2 + 3 × 4 ergibt 14, das Ergebnis steht im Verlauf und als ANS bereit"></a><br><b>STD</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#bin"><img src="docs/images/fx-007-bin.png" alt="BIN: 182 dezimal als 10110110 binär, 266 oktal und B6 hexadezimal"></a><br><b>BIN</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#trig"><img src="docs/images/fx-007-trig.png" alt="TRIG: sin(30) ergibt im Gradmodus 0,5"></a><br><b>TRIG</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#conv"><img src="docs/images/fx-007-conv.png" alt="CONV: 0 Grad Celsius sind 32 Grad Fahrenheit"></a><br><b>CONV</b></td>
  </tr>
</table>
</details>

<details>
<summary><b>Alle Funktionen im Detail</b></summary>

#### STD – Standardrechnung

Klammern, Punkt vor Strich, implizite Multiplikation (`2(3+4)`), Potenzen, Wurzeln, Logarithmen, `π`, `e`, `mod`, Prozent und Fakultät. Fehler nennen den Grund, die Eingabe bleibt zur Korrektur stehen.

#### MAT – Matrizen

- Vier Matrizen von 1×1 bis 8×8, frei verknüpfbar in Ausdrücken wie `2A·B⁻¹ − 3E`
- Determinante, Inverse, Transponierte, Rang, Spur, Zeilenstufenform, Kern, LU- und QR-Zerlegung, Norm und Kondition
- Eigenwerte mit Vielfachheit und Eigenvektoren, irrationale auf Wunsch mit Wurzel
- Gleichungssysteme `A·x = B` mit vollständigem Lösungsraum
- Rechenweg Schritt für Schritt
- Einfügen aus Tabellenkalkulationen, Ausgabe als Tabelle, LaTeX oder CSV

#### BIN – Zahlensysteme

Ganze Zahlen beliebiger Größe in vier Basen zugleich. Ein Wechsel der Eingabebasis rechnet den Wert um.

#### PLOT – Funktionsanalyse

Bis zu fünf Funktionen, getrennt durch Semikolon. Nullstellen, Extrema, Sattelpunkte, Pole und Sprünge werden markiert und tabellarisch aufgelistet, mit exakt berechneten Ableitungen. Dazu Zoom, x-Inspektor und CSV-Export.

#### ANA – Differential- und Integralrechnung

- **Ableiten:** erste bis dritte Ableitung als Formel, mit Produkt-, Quotienten- und Kettenregel Schritt für Schritt
- **Tangente und Normale** an jeder Stelle; Knicke, Spitzen und senkrechte Tangenten werden über einseitige Grenzwerte erkannt
- **Stammfunktionen:** Partialbrüche, partielle Integration, Substitution, Weierstraß, Wurzelintegrale und mehr. Jedes Ergebnis wird durch Ableiten geprüft, fast immer symbolisch bewiesen.
- **Nicht elementare Fälle:** Ergebnisse mit `erf`, `Si`, `Ci`, `Ei` und Fresnel-Integralen. Wo die Sätze von Liouville oder Tschebyscheff eine elementare Stammfunktion ausschließen, steht das dabei.
- **Bestimmte Integrale:** exakter Wert über den Hauptsatz, dazu eine mit Intervallarithmetik bewiesene Einschließung
- **Uneigentliche Integrale:** Konvergenz und Divergenz werden aus dem asymptotischen Verhalten begründet, bei Polen folgt der Cauchy-Hauptwert
- Formelsatz mit MathML, Graph mit eingefärbter Fläche, Verlauf, Kopieren als LaTeX oder Text

#### TRIG – Trigonometrie

Sinus, Kosinus, Tangens sowie ihre Umkehr- und Hyperbelfunktionen. Vielfache von 30° sind exakt, undefinierte Werte werden gemeldet.

#### CONV – Einheiten

Länge, Masse, Temperatur, Geschwindigkeit, Daten, Fläche, Volumen, Zeit, Druck, Energie, Leistung und Drehmoment.

#### FRAC – Fraktale

Mandelbrot, Julia, Burning Ship und Tricorn bis zur etwa billionenfachen Vergrößerung. Ein Punkt der Mandelbrot-Menge lässt sich als Konstante der Julia-Menge wählen. Dazu Farbpaletten, Detailstufen, Vollbild und PNG-Export.

</details>

## Bedienung

| Taste                 | Wirkung                                                                        |
| --------------------- | ------------------------------------------------------------------------------ |
| `Enter`               | Rechnen; in MAT zur nächsten Zelle, in ANA je nach Feld Tangente oder Integral |
| `↑` `↓`               | STD: im Verlauf blättern · MAT: Zeile wechseln                                 |
| `←` `→` `Pos1` `Ende` | Auf der Modusleiste: Modus wechseln                                            |
| `Pfeile` `+` `-` `0`  | FRAC: verschieben, zoomen, zur Übersicht                                       |
| `AC`                  | Eingabe und Ergebnis des Modus löschen                                         |
| `ANS`                 | Letztes Ergebnis einsetzen, mit voller Genauigkeit                             |

> [!TIP]
> Das kleine `e` ist die Eulersche Zahl, das große `E` der Zehnerexponent: `2e+3` ≈ 8,44, aber `2E+3` = 2000. In Matrix-Ausdrücken steht `E` für die Einheitsmatrix. In PLOT und ANA zählen Winkel im Bogenmaß.

## Schnellstart

Voraussetzung ist Node.js 22, 24 oder 26 in einer aktuellen Version, empfohlen ist die aus [`.nvmrc`](./.nvmrc).

```sh
git clone https://github.com/wm87/calculator-js.git
cd calculator-js
npm ci
npm run dev
```

Der Entwicklungsserver läuft unter <http://localhost:5173>.

| Befehl             | Zweck                                                                  |
| ------------------ | ---------------------------------------------------------------------- |
| `npm run check`    | Alles vor einem Commit: Format, Typen, Lint, Tests mit Coverage, Build |
| `npm test`         | Unit- und Integrationstests                                            |
| `npm run test:e2e` | Browser- und Barrierefreiheitstests gegen den Produktionsbuild         |
| `npm run build`    | Produktionsbuild nach `dist/`                                          |
| `npm run preview`  | Produktionsbuild lokal ansehen                                         |
| `npm run format`   | Dateien formatieren                                                    |

Die Browsertests brauchen einmalig `npx playwright install chromium`. Mit `PLAYWRIGHT_CHANNEL=msedge` oder `chrome` nutzen sie stattdessen einen installierten Browser.

## Architektur

```mermaid
flowchart LR
    keypad["Tastenfeld und Moduswahl<br>app.ts"] --> view{{"View-Schnittstelle"}}
    view --> direct["STD · BIN · TRIG · CONV<br>views/"]
    view -. "beim ersten Öffnen geladen" .-> lazy["MAT · PLOT · ANA · FRAC<br>matrix/ plot/ calculus/ fractal/"]
    direct --> core["Rechenkern ohne DOM<br>core/"]
    lazy --> core
    lazy --> worker["Web Worker<br>für Fraktale"]
    worker --> core
```

| Verzeichnis                                  | Inhalt                                                                     |
| -------------------------------------------- | -------------------------------------------------------------------------- |
| `src/core/`                                  | Ausdrücke, Brüche, Matrizen, Einheiten, Kurvendiskussion, Fraktale         |
| `src/core/calculus/`                         | Computeralgebra: Terme, Ableiten, Integrieren, Grenzwerte, Einschließungen |
| `src/views/`                                 | Ein Modul je Modus und der Stellvertreter für nachgeladene Modi            |
| `src/matrix/` `plot/` `calculus/` `fractal/` | Umfangreiche Modi, die erst bei Bedarf geladen werden                      |
| `src/ui/`                                    | DOM-Helfer, Reiter, Theme, Zwischenablage                                  |
| `src/styles/`                                | Design-Tokens, Grundgerüst und ein Stylesheet je Modus                     |
| `tests/` `e2e/`                              | Vitest für Kern und App, Playwright mit axe für echte Browser              |

**Entscheidungen**

- **Der Kern kennt keine Oberfläche.** ESLint verhindert, dass `core/` auf DOM oder Ansichten zugreift.
- **Ein Verfahren, zwei Zahlbereiche.** Matrixalgorithmen laufen exakt mit Brüchen und nur bei irrationalen Einträgen mit Gleitkommazahlen.
- **Kein Ergebnis ohne Kontrolle.** Eine Stammfunktion erscheint nur, wenn ihre Ableitung den Integranden ergibt. Ein exakter Integralwert muss zu einer unabhängigen numerischen Rechnung passen.
- **Eigene Parser statt `eval`.** Ausdrücke werden durch rekursiven Abstieg ausgewertet.
- **Kein HTML aus Zeichenketten.** Eingaben landen ausschließlich als Text im Dokument.
- **Fehler nennen ihren Grund.** Erwartete Fehler tragen eine verständliche Meldung, alles andere gilt als Programmfehler und wird nicht verschluckt.

## Qualität

Jeder Push auf `main` durchläuft dieselben Prüfungen. Erst wenn alle bestehen, wird die Demo veröffentlicht.

- **Statisch:** TypeScript im strengsten Modus, typbasierte ESLint-Regeln und Prettier
- **Unit- und Integrationstests:** auf Node 22, 24 und 26 mit verbindlichen Coverage-Grenzen
- **Zufallstests:** prüfen mathematische Gesetze wie `A·A⁻¹ = E`, `A·v = λ·v` und die Ableitungen beliebiger Funktionen
- **Integraltafel:** über 150 Integrale, deren Stammfunktion beim Ableiten nachweislich wieder den Integranden ergibt
- **Browsertests:** Desktop und Mobilgerät gegen den Produktionsbuild; Fehler in der Konsole lassen sie scheitern
- **Barrierefreiheit:** jeder Modus in beiden Themes automatisch gegen WCAG 2.2 AA (axe)
- **Lieferkette:** GitHub Actions auf Commits festgelegt, Dependabot und `npm audit`

### Sicherheit und Datenschutz

Der Build enthält eine strikte Content-Security-Policy mit Trusted Types und verbietet damit fremde Skripte und Verbindungen zu anderen Servern. Gespeichert wird nur die Theme-Auswahl, und zwar lokal im Browser.

### Unterstützte Browser

Chrome und Edge ab 110, Firefox ab 115, Safari ab 16. Diese Grenzen folgen aus den verwendeten Webfunktionen; automatisch getestet wird mit Chromium.

### Bekannte Grenzen

- QR-Zerlegung, Norm und Kondition sind immer gerundet, ebenso Matrizen mit irrationalen Einträgen wie `√2`.
- Die Kurvendiskussion in PLOT sucht Nullstellen und Extrema numerisch im gewählten Intervall und ersetzt keinen Beweis.
- ANA findet nicht jede existierende Stammfunktion und unterscheidet deshalb zwischen „nicht gefunden“ und „bewiesen: gibt es nicht“.
- Die Einschließungen setzen voraus, dass `Math.sin`, `Math.exp` und die übrigen Grundfunktionen des Browsers auf acht Einheiten der letzten Stelle genau sind. Werte uneigentlicher Integrale ohne geschlossene Form sind geschätzt und so gekennzeichnet.
- Gerechnet wird reell: `x^(1/3)` ist wie üblich nur für `x ≥ 0` erklärt.

## Mitwirken

Fehlerberichte und Ideen sind als [Issue](https://github.com/wm87/calculator-js/issues/new/choose) willkommen. Für Codebeiträge:

1. Repository forken und einen Branch anlegen
2. Änderung samt Test umsetzen
3. `npm run check` und `npm run test:e2e` ausführen
4. Pull Request öffnen

Änderungen stehen im [Changelog](./CHANGELOG.md).

## Lizenz

Veröffentlicht unter der [Apache License 2.0](./LICENSE).
