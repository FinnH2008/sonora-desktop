# Sonora für Windows

Die Windows-App zu [Sonora](https://github.com/FinnH2008/Sonora). Sie bringt die ganze Oberfläche mit und braucht keinen Browser.

## Herunterladen

Unter **Releases** liegen zwei Dateien:

| Datei                  | Wofür                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `Sonora-Setup-….exe`   | Installiert Sonora für dein Windows-Konto, ohne Administratorrechte                                |
| `Sonora-Tragbar-….exe` | Startet ohne Installation, zum Beispiel vom USB-Stick. Alle Daten liegen daneben in `Sonora-Daten` |

Die Dateien sind nicht signiert, denn ein Zertifikat kostet jedes Jahr Geld. Windows zeigt deshalb beim ersten Start „Der Computer wurde durch Windows geschützt“. Über **Weitere Informationen** und **Trotzdem ausführen** geht es weiter.

## Zwei Wege zur Musik

**Mit Server.** Gib beim ersten Start die Adresse deines Servers ein, etwa `192.168.1.20:3000`, oder lass die App im Heimnetz suchen. Danach meldest du dich wie im Browser an.

**Ohne Server.** Wähle „Ohne Server starten“ und deinen Musikordner. In der App steckt derselbe Kern wie auf einem Sonora-Server. Deshalb geht fast alles auch so: Playlists samt Regeln und Mixen, Galaxie, Sammlungen, Hörverlauf, Songtexte und Karaoke, Internetradio, Party mit Gästen im WLAN, Fernbedienung für Lautsprecher, Wecker und die Verwaltung. Deine Daten bleiben auf deinem Rechner, und deine Musikdateien werden nur gelesen.

Wechseln kannst du jederzeit: oben links auf den Namen klicken.

Ohne Server gilt:

- **Wecker und Party** laufen nur, solange der Rechner an ist und Sonora läuft, zur Not im Infobereich.
- **KI-Playlists** macht ein Modell, das nur auf diesem Rechner läuft (siehe unten). Wer schon [Ollama](https://ollama.com) hat, kann auch das nehmen und trägt es in der Verwaltung unter „KI“ ein.
- **Radio, Songtexte und fehlende Cover** kommen aus dem Internet.
- **Sicherung:** Einmal am Tag und vor jedem Update sichert die App Playlists, Favoriten, Verlauf und Einstellungen. In der Verwaltung unter „Sicherung“ holst du einen früheren Stand zurück.
- Weitere Konten, Zugänge für andere Musik-Apps und Downloads gibt es nicht. Die Dateien liegen ja schon hier.
- ALAC, WMA, AIFF und APE wandelt die App beim Abspielen in MP3 mit 320 kbit/s um. Alles andere spielt sie im Original.

## Der Koffer

„Offline verfügbar machen“ im Menü eines Albums, einer Playlist oder eines Titels packt die Musik in den Koffer. Ist der Server nicht erreichbar, spielt die App von selbst daraus weiter und zeigt nur, was da ist. Playlists und Favoriten im Koffer gleicht sie alle 30 Minuten ab.

- **Original oder kompakt:** Kompakt spart Platz. Die Wahl gilt für alles, was du ab dann einpackst.
- **Gehörte Titel** aus der Zeit ohne Verbindung trägt die App später nach. Der Server vermerkt sie mit dem Zeitpunkt, zu dem die Verbindung zurückkam.
- **Offline-Modus** in den Einstellungen: Die App fragt den Server dann gar nicht erst.

## Eigene KI

Unter **Einstellungen → Wo denkt die KI?** stehen vier Modelle zur Wahl. Die App lädt das gewählte einmalig herunter, dazu die Engine (31 MB):

| Stufe      | Modell      | Download | Arbeitsspeicher        |
| ---------- | ----------- | -------- | ---------------------- |
| Leicht     | Qwen 3 4B   | 2,5 GB   | ab 8 GB, gut ab 12 GB  |
| Empfohlen  | Gemma 4 E2B | 2,8 GB   | ab 8 GB, gut ab 12 GB  |
| Stark      | Gemma 4 E4B | 4,6 GB   | ab 12 GB, gut ab 16 GB |
| Sehr stark | Gemma 4 12B | 7,2 GB   | ab 16 GB, gut ab 24 GB |

Danach läuft alles ohne Internet. Die Dateien kommen direkt von den Projekten ([llama.cpp](https://github.com/ggml-org/llama.cpp) und Hugging Face), sind auf eine Fassung festgelegt und werden vor dem Benutzen geprüft. Eine Grafikkarte mit Vulkan wird genutzt, sonst rechnet der Prozessor. Mit Server sucht weiterhin der Server die Titel aus, dieser PC beantwortet nur die Fragen dazu; dafür braucht der Server Sonora 1.11.0.

## CDs brennen

Oben rechts auf **CDs** klicken oder im Menü eines Albums oder einer Playlist „Auf CD brennen“ wählen. Es reicht jeder CD-Brenner, den Windows kennt, auch einer am USB-Anschluss. Zusätzliche Programme braucht es nicht.

- **Audio-CD** mit bis zu 80 Minuten für jeden CD-Player, ohne Lücken zwischen den Titeln und mit CD-Text. Kann ein älterer Brenner das nicht, brennt die App Titel für Titel, dann liegen zwei Sekunden Pause dazwischen.
- **MP3-CD** mit rund 700 MB für Player, die MP3 können.
- Was nicht auf eine CD passt, verteilt die App auf mehrere und fragt nach dem nächsten Rohling.
- Schon mit dem Rohling im Laufwerk steht da, ob dein Brenner **Titelnamen** schreiben kann. Viele PC-Programme unter Windows zeigen diese Namen nicht an, VLC oder ein CD-Spieler mit CD-Text schon.
- **Nach dem Brennen prüfen** liest die CD zurück und vergleicht Titel, Längen, Ton und CD-Text.
- **Hüllen** entstehen aus den Covern deiner Musik. „Hülle drucken“ gibt zwei Seiten A4 je CD in Originalgröße aus. Im Druckfenster muss „Tatsächliche Größe“ oder 100 % eingestellt sein.
- **Das CD-Regal** merkt sich jede CD samt Titelliste und Hülle, auf diesem Rechner. Die Musik selbst liegt dort nicht: Zum erneuten Brennen muss sie noch auf dem Server oder im Musikordner sein.

Geprüft wird das bei jeder Änderung auf Windows mit einem nachgebauten Laufwerk, das jeden Befehl prüft und die CD danach wieder ausliest.

## CDs einlesen

Im CD-Regal auf **CD einlesen** klicken. Die App liest die Musik-CD, sucht Namen und Cover bei [MusicBrainz](https://musicbrainz.org) und im [Cover Art Archive](https://coverartarchive.org) und legt die Titel als FLAC, MP3 (320, variabel oder 192 kbit/s) oder AAC (256 kbit/s) unter `Künstler/Album` in deinem Musikordner ab. Wer mag, lässt jede Stelle doppelt lesen. Dabei erfahren die beiden Dienste, welche CD du einliest.

> **Hinweis und Haftung:** Kopiere nur eigene CDs ohne Kopierschutz und nur für deinen privaten Gebrauch. Einen Kopierschutz zu umgehen ist verboten (in Deutschland § 95a UrhG), und Sonora tut das auch nicht: Was sich nicht normal lesen lässt, wird nicht kopiert. Gib die Dateien nicht an Fremde weiter. Du nutzt diese Funktion auf eigene Verantwortung. Die Entwickler von Sonora haften nicht dafür, was du einliest und was du damit tust, und übernehmen keine Gewähr, soweit das Gesetz das zulässt. Das ist keine Rechtsberatung.

## Vom Handy steuern

Ist die App mit deinem Server verbunden, steht dieser PC auf dem Handy unter „Wo spielt die Musik?“. Von dort steuerst du Titel, Lautstärke, Warteschlange, Schlaf-Timer und Filter, oder du schickst die Musik vom Handy hierher und wieder zurück.

- Beide Geräte müssen mit demselben Konto angemeldet sein, andere Konten sehen den PC nicht.
- Der Server braucht dafür Sonora 1.12.0. Ports am PC sind nicht nötig, alles läuft über den Server.
- Ausschalten lässt es sich in den Einstellungen der App unter „Vom Handy steuern“.

## AirPlay

Oben rechts auf **Lautsprecher** klicken, dann auf ein Gerät im Heimnetz, gern auch auf mehrere zugleich. Zu hören ist genau das, was sonst aus dem Rechner käme, also auch Filter und Equalizer.

- Klassisches AirPlay (AirPort Express, Verstärker, viele Boxen) und AirPlay 2 mit Kopplung ohne Code (HomePod und ähnliche).
- Beim HomePod muss in der Home-App der Zugriff für „Alle im selben Netzwerk“ erlaubt sein. Geräte, die einen Code auf dem Fernseher zeigen, kann die App noch nicht koppeln.
- Lautsprecher halten zwei Sekunden Ton im Vorrat. Deshalb beginnt ein Titel dort etwas später, und mitlaufende Songtexte sind so lange voraus.
- Fragt Windows beim ersten Mal nach der Firewall, erlaube Sonora den Zugriff in privaten Netzwerken.

Geprüft ist das gegen den freien Empfänger Shairport Sync, nicht gegen echte Geräte von Apple.

## Sicherheit

- Der Anmeldeschlüssel liegt mit deinem Windows-Konto verschlüsselt auf der Platte. Die Oberfläche bekommt ihn nie zu sehen.
- Die Oberfläche läuft abgeschottet ohne Zugriff auf Dateien oder Programme.
- Mit Server spricht die App nur mit ihm und den Lautsprechern, die du anklickst.
- Ohne Server hört der Kern nur auf diesen Rechner. Erst wenn du eine Party, eine Fernbedienung, einen Wecker oder die Freigabe für Fernseher benutzt, öffnet er sich im Heimnetz, und dort nur für Gäste und Lautsprecher. Für Radio, Songtexte und Cover fragt er freie Dienste im Internet: Radio Browser, LRCLIB, MusicBrainz, Wikidata und Cover Art Archive.
- Es gibt keine Messung. Für Updates fragt die App bei GitHub nach dem neuesten Release; das lässt sich in den Einstellungen abschalten. Eingespielt wird nur eine Datei, deren SHA-256-Summe zu der bei GitHub passt.

## Entwickeln

Node.js 24 und pnpm.

```sh
pnpm install
pnpm start          # bauen und starten
pnpm test           # Tests ohne Fenster, brauchen ffmpeg im Pfad
pnpm test:app       # bedient die gebaute App
pnpm run dist       # Installer und tragbare Fassung; unter Linux braucht es Wine
```

| Ordner       | Inhalt                                                                         |
| ------------ | ------------------------------------------------------------------------------ |
| `src/main`   | Hauptprozess: Verbindung, Offline-Bibliothek, Downloads, AirPlay               |
| `src/engine` | Startet den Sonora-Kern für den Betrieb ohne Server, in einem eigenen Prozess  |
| `src/shell`  | Rahmen: Titelleiste, erster Start, Koffer, Einstellungen                       |
| `src/mini`   | Der kleine Plattenspieler auf dem Schreibtisch                                 |
| `src/print`  | Die Druckseite für CD-Hüllen                                                   |
| `burner`     | Kleiner Helfer in C#, über den Windows CDs brennt                              |
| `src/web`    | Die Stellen, an denen die Oberfläche in der App anders arbeitet als im Browser |
| `vendor/`    | Oberfläche und Kern aus dem Sonora-Repository, nie von Hand ändern             |

Eine neue Fassung davon holt `pnpm sync ../sonora`. Welcher Stand drinsteckt, steht in `vendor/sonora/VERSION.json`.

Installierte Apps holen sich eine neue Version von selbst: Sie fragen beim Start und alle sechs Stunden bei GitHub nach dem neuesten Release, prüfen die SHA-256-Summe und spielen es beim Beenden ein. Version 1.0.0 kann das noch nicht und muss einmal von Hand ersetzt werden.

Eine neue Version erscheint, sobald ein Tag wie `v1.1.0` hochgeladen ist. GitHub baut sie auf Windows, bedient sie zur Probe und legt sie unter Releases ab. Den Text dazu nimmt es aus `CHANGELOG.md`.

Nach dem Update zeigt die App, was neu ist. Die Einträge dafür stehen in Sonora (`packages/web/src/features/news/news.ts`), und beide Apps tragen dieselbe Versionsnummer. Fehlt ein Eintrag oder passt die Nummer nicht, schlägt ein Test fehl.

## Rechtliches & Urheberrecht

Sonora bringt keine Musik mit. Nutze nur Inhalte, die du verwenden darfst, und kopiere nur eigene CDs ohne Kopierschutz für den privaten Gebrauch. Ohne Gewähr; die Entwickler haften nicht für deine Nutzung, soweit das Gesetz das zulässt. Alles dazu: [Rechtliches, Urheberrecht und Haftung](https://github.com/FinnH2008/Sonora/blob/main/docs/rechtliches.md).

## Lizenz

[AGPL-3.0-only](LICENSE). Die Lizenzen der enthaltenen Pakete stehen in [THIRD-PARTY.txt](THIRD-PARTY.txt). FFmpeg liegt als eigenes Programm unter der GPL-3.0 bei; `pnpm ffmpeg` holt es mit fester Prüfsumme.
