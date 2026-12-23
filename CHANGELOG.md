# Changelog

## Unveröffentlicht

### Neu

- STD ist komplett neu: exakte Ergebnisse als Formel, Gleichungen, Rechenweg, Details zu jedem Ergebnis, Variablen, Speicher, Kombinatorik, `ggT`, `kgV` und eine `2nd`-Taste. Nach `=` rechnet jedes Rechenzeichen mit dem exakten Ergebnis weiter, auch das Minus.
- Neues Gerätedesign mit Tasten zum Eindrücken, gefasstem Bildschirm und Solarzelle. Im dunklen Theme sind jetzt alle Modi und Graphen dunkel.
- Neues Hintergrundbild, vollständig berechnet: Differentialquotient, Gauß-Integral, Richtungsfeld einer Differentialgleichung und Höhenlinien der Mandelbrot-Menge.
- Neuer Startbildschirm.
- BIN ist komplett neu: Ausdrücke mit gemischten Basen und Bitoperationen, Wortbreiten von 8 bis 128 Bit mit Überlaufmeldung, umschaltbares Bitfeld, IEEE 754 in fünf Formaten, periodische Brüche, Rechenweg und Verlauf.
- TRIG ist komplett neu: Einheitskreis zum Drehen, exakte Werte aller sechs Winkelfunktionen, alle Lösungen von Gleichungen und Umkehrfunktionen mit bewiesener Periode, Dreiecke aus drei beliebigen Angaben mit Zeichnung, Rechenweg und Verlauf.
- Winkel in Gon und in Grad, Minuten und Sekunden wie `30°15′20″` sowie `cot`, `sec` und `csc`, auch in STD.
- CONV ist komplett neu: exakte Brüche und π statt gerundeter Faktoren, ganze Anfragen wie `5 ft 11 in → cm`, frei zusammengesetzte Einheiten mit Dimensionsanalyse, 22 Größen, Vergleichstabelle, Rechenweg und wählbare Genauigkeit.
- PLOT ist komplett neu: exakte Kurvendiskussion mit Symmetrie, Periode, Vielfachheiten, Asymptoten, Wendepunkten, Monotonie und Wertebereich, Schnittpunkte, Tangente und Ableitungen im Graphen, Zoom mit neu berechneter Kurve, Wertetabelle und PNG-Export.
- Modus ANA für Differential- und Integralrechnung: exakte Ableitungen, Tangenten und Stammfunktionen mit Rechenweg, bestimmte und uneigentliche Integrale mit bewiesener Einschließung oder begründeter Divergenz, Formelsatz, Graph und LaTeX.
- Live-Demo unter <https://wm87.github.io/calculator-js/>, veröffentlicht nach jedem erfolgreichen Prüflauf auf `main`.
- Direktlinks öffnen einen Modus sofort, zum Beispiel `#mat` oder `#frac`.
- MAT ist komplett neu: exakte Bruchrechnung, vier Matrizen, Ausdrücke wie `2A·B⁻¹ − 3E`, Rang, Zeilenstufenform, Kern, LU, QR, Eigenwerte und -vektoren, Gleichungssysteme, Rechenweg, Einfügen aus Tabellenkalkulationen sowie Kopieren als Tabelle oder LaTeX.
- Modus FRAC: Fractal-Viewer für Mandelbrot, Multibrot, Burning Ship und Tricorn mit ihren Julia-Mengen. Bis 10²⁵⁰-fache Vergrößerung durch Störungsrechnung, Minibrot-Suche, Punktanalyse mit Beweis, Bilddaten mit Boxdimension, vier Färbungen, Links auf jeden Ausschnitt und PNG-Export bis 4K.

### Behoben

- ANS und weiterverwendete Ergebnisse mit Exponent wurden falsch gelesen: `Ans+1` ergab nach `1e+21` rund 24,7.
- `log10(1000)` und `log2(8)` rechneten in STD, TRIG und ANA stillschweigend mit log(10)·1000 statt mit der genannten Basis; ANA kennt nun auch `log(x; 2)`.
- `mod` an beliebiger Stelle stellte der Rechnung ungefragt ANS voran.
- `--5`, `3×--2` und `.5` wurden abgelehnt; `1 000` ergab still 0 und wird nun gemeldet.
- Trigonometrie in DEG ist für Vielfache von 30° exakt; `tan(3690)` ist undefiniert statt 1,3·10¹⁴.
- PLOT: `log` ist wie auf dem Tastenfeld dekadisch, `ln` funktioniert, Kurven behalten ihre Farbe, Nullstellen sind sichtbar, Polstellen sitzen an der richtigen Stelle, Zoomen und Verschieben funktionieren.
- Die Modus-Kürzel auf dem Startbildschirm sind auch im hellen Theme lesbar.
- MAT zeigt Ergebnisse sofort sichtbar statt außerhalb des Bildausschnitts, nennt den Grund eines Fehlers und deutet ungültige Zellen nicht mehr als 0.
- TRIG zeigt auf dem Handy alle Tasten; `sinh`, `cosh` und `tanh` waren abgeschnitten.
- PLOT schneidet die Funktionswerte an der Stelle x nicht mehr ab; die Tasten darüber sind auch mit dem Finger gut zu treffen.
- Im dunklen Theme ist der aktive Modus auf dem Handy wie überall sonst gelb statt blau markiert.
- Das Tastenfeld schreibt in PLOT, MAT und CONV in das sichtbare Feld statt in ein verborgenes.

### Geändert

- STD nennt bei periodischen Gleichungen alle Lösungen mit ihrer Periode statt nur die einer Umdrehung.
- `mod` hat in STD und TRIG das Vorzeichen des Teilers: `−7 mod 3` ist 2 wie in PLOT, nicht −1. `0^0` ist nicht definiert statt 1.
- Das Tastenfeld öffnet auf Telefonen nicht mehr die Bildschirmtastatur.
- PLOT kommt ohne mathjs aus; der Modus lädt dadurch deutlich weniger Code. `1e2` heißt dort nun wie überall 1·e·2, der Zehnerexponent ist das große `E`.
- `·` gilt in allen Modi als Malzeichen, Ergebnisse aus ANA lassen sich damit überall weiterverwenden.
- Codebasis auf striktes TypeScript umgestellt und nach Rechenlogik, Modi und Oberfläche getrennt.
- `main.css` in Design-Tokens, Komponenten und Ansichten zerlegt; Cascade Layers ersetzen `!important` und Selektorketten.
- STD zeigt Fehler an und behält die Eingabe zur Korrektur.
- Ausgeschaltet reagiert nur noch der Einschalter.
- Ergebnisse schreiben den Zehnerexponenten als großes `E`.
