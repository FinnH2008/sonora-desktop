# Sonora für Windows

Die Windows-App zu [Sonora](https://github.com/FinnH2008/Sonora---Audio). Sie bringt die ganze Oberfläche mit und braucht keinen Browser.

## Herunterladen

Unter **Releases** liegen zwei Dateien:

| Datei                  | Wofür                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `Sonora-Setup-….exe`   | Installiert Sonora für dein Windows-Konto, ohne Administratorrechte                                |
| `Sonora-Tragbar-….exe` | Startet ohne Installation, zum Beispiel vom USB-Stick. Alle Daten liegen daneben in `Sonora-Daten` |

Die Dateien sind nicht signiert, denn ein Zertifikat kostet jedes Jahr Geld. Windows zeigt deshalb beim ersten Start „Der Computer wurde durch Windows geschützt“. Über **Weitere Informationen** und **Trotzdem ausführen** geht es weiter.

## Zwei Wege zur Musik

**Mit Server.** Gib beim ersten Start die Adresse deines Servers ein, etwa `192.168.1.20:3000`, oder lass die App im Heimnetz suchen. Danach meldest du dich wie im Browser an.

**Ohne Server.** Wähle „Ohne Server starten“ und deinen Musikordner. Playlists, Favoriten, Hörverlauf, Filter und Equalizer funktionieren auch so. Alles bleibt auf deinem Rechner, und deine Musikdateien werden nur gelesen. Party, Lautsprecher im Netz, Wecker, Internetradio und KI-Playlists brauchen den Server und sind dann ausgeblendet.

Wechseln kannst du jederzeit: oben links auf den Namen klicken.

Ohne Server spielt die App MP3, FLAC, AAC/M4A, Ogg Vorbis, Opus und WAV. ALAC, WMA, AIFF und APE kann sie nicht spielen und zählt sie in den Einstellungen nur auf.

## Der Koffer

„Offline verfügbar machen“ im Menü eines Albums, einer Playlist oder eines Titels packt die Musik in den Koffer. Ist der Server nicht erreichbar, spielt die App von selbst daraus weiter und zeigt nur, was da ist. Playlists und Favoriten im Koffer gleicht sie alle 30 Minuten ab.

- **Original oder kompakt:** Kompakt spart Platz. Die Wahl gilt für alles, was du ab dann einpackst.
- **Gehörte Titel** aus der Zeit ohne Verbindung trägt die App später nach. Der Server vermerkt sie mit dem Zeitpunkt, zu dem die Verbindung zurückkam.
- **Offline-Modus** in den Einstellungen: Die App fragt den Server dann gar nicht erst.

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
- Die App spricht nur mit deinem Server und den Lautsprechern, die du anklickst. Es gibt keine Messung und keine automatischen Updates.

## Entwickeln

Node.js 24 und pnpm.

```sh
pnpm install
pnpm start          # bauen und starten
pnpm test           # Tests ohne Fenster
pnpm test:app       # bedient die gebaute App
pnpm run dist       # Installer und tragbare Fassung, nur unter Windows
```

| Ordner      | Inhalt                                                                         |
| ----------- | ------------------------------------------------------------------------------ |
| `src/main`  | Hauptprozess: Verbindung, Offline-Bibliothek, Downloads, Einlesen von Ordnern  |
| `src/shell` | Rahmen: Titelleiste, erster Start, Koffer, Einstellungen                       |
| `src/web`   | Die Stellen, an denen die Oberfläche in der App anders arbeitet als im Browser |
| `vendor/`   | Die Weboberfläche aus dem Sonora-Repository, nie von Hand ändern               |

Eine neue Fassung der Oberfläche holt `pnpm sync ../Sonora---Audio`. Welcher Stand drinsteckt, steht in `vendor/sonora/VERSION.json`.

Eine neue Version erscheint, sobald ein Tag wie `v1.1.0` hochgeladen ist. GitHub baut sie auf Windows, bedient sie zur Probe und legt sie unter Releases ab.

## Lizenz

[AGPL-3.0-only](LICENSE). Die Lizenzen der enthaltenen Pakete stehen in [THIRD-PARTY.txt](THIRD-PARTY.txt).
