# Sicherheit

Unterstützt wird immer die gerade veröffentlichte Fassung: der Stand von `main` und die
[Demo](https://wm87.github.io/calculator-js/).

## Eine Lücke melden

Bitte nicht öffentlich beschreiben, sondern vertraulich über **Security → Report a vulnerability** in
diesem Repository melden. Wird das dort nicht angeboten, genügt ein
[Issue](https://github.com/wm87/calculator-js/issues/new/choose) ohne Einzelheiten mit der Bitte um
einen vertraulichen Weg.

Hilfreich sind Browser und Version, die Schritte zum Nachstellen und was sich damit anrichten lässt.

FX-007 läuft ganz im Browser, ohne Server und ohne Konten. Als Lücke zählt vor allem, was fremden Code
ausführt, die Content-Security-Policy umgeht oder Eingaben an andere Server schickt. Rechenfehler sind
gewöhnliche Fehler und gehören in ein öffentliches Issue.
