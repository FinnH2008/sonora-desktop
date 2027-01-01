/** Die Texte der Hilfe und die Suche darin. Nur, was es in der App gibt. */

export interface HelpTopic {
  id: string;
  title: string;
  paragraphs: readonly string[];
  /** Fehlt das, gilt es überall. */
  only?: 'web' | 'desktop';
  /** Ergibt keinen Sinn, wenn die Musik nur auf diesem Rechner liegt. */
  needsServer?: boolean;
  /** Weitere Suchwörter, die nicht im Text stehen. */
  keywords?: string;
  /** Seiten zum Nachlesen, öffnen im Browser. */
  links?: readonly { label: string; href: string }[];
}

export interface HelpGroup {
  id: string;
  title: string;
  topics: readonly HelpTopic[];
}

export interface HelpReader {
  /** Läuft Sonora als App unter Windows? */
  isDesktop: boolean;
  /** Liegt die Musik nur auf diesem Rechner, ohne Server? */
  isStandalone: boolean;
}

export const HELP: readonly HelpGroup[] = [
  {
    id: 'start',
    title: 'Erste Schritte',
    topics: [
      {
        id: 'navigation',
        title: 'So ist die App aufgebaut',
        paragraphs: [
          'Unten liegen vier Bereiche: „Jetzt hören“, „Mediathek“, „Suche“ und „Mehr“.',
          'In der Mediathek wechselst du oben zwischen Alben, Künstlern, Titeln, Playlists, Galaxie, Sammlungen, Ordnern und Hörverlauf. Die Reihe lässt sich zur Seite schieben.',
          'Unter „Mehr“ findest du Radio, Party, Lautsprecher, Wecker, Hörverlauf und Kopfkino. Konto, Verwaltung und Hilfe liegen hinter deinem Profil oben rechts.',
        ],
        keywords: 'menü tabs navigation startseite',
      },
      {
        id: 'collections',
        title: 'Sammlungen',
        paragraphs: [
          'Eine Sammlung ist eine Mappe für alles, was zusammengehört: ganze Alben, Künstler und einzelne Titel. Eine Playlist ist dagegen eine Reihe von Titeln zum Durchhören.',
          'Hineinlegen geht auf der Seite eines Albums oder Künstlers über den Knopf mit der Mappe, bei einem Titel über das Menü mit den drei Punkten.',
        ],
        keywords: 'sammlung mappe ordnen album künstler',
      },
      {
        id: 'tour',
        title: 'Rundgang',
        paragraphs: [
          'Über dein Profil oben rechts startet „Rundgang“ eine Führung. Vieles probierst du dabei gleich aus. Du kannst jederzeit aufhören.',
        ],
        keywords: 'tutorial einführung anleitung',
      },
      {
        id: 'music-folder',
        title: 'Musik hinzufügen',
        paragraphs: [
          'Die Musik kommt aus Ordnern. Wer verwaltet, verbindet sie über das Profil unter „Verwaltung“, „Musik“.',
          'Neue Dateien erkennt Sonora von selbst, wenn die Ordnerbeobachtung an ist. „Neue Musik suchen“ liest sofort nach.',
          'Titel sind schnell abspielbar. Cover, Liedtexte und die Klanganalyse folgen im Hintergrund.',
        ],
        keywords: 'ordner einlesen scannen mediathek abgleichen',
      },
      {
        id: 'home-screen',
        title: 'App auf den Startbildschirm',
        only: 'web',
        paragraphs: [
          'Am iPhone oder iPad: in Safari auf „Teilen“ tippen, dann „Zum Home-Bildschirm“.',
          'Am Computer: das Installieren-Symbol in der Adressleiste des Browsers verwenden, falls es angezeigt wird.',
        ],
        keywords: 'pwa installieren ios android icon',
      },
      {
        id: 'look',
        title: 'Aussehen ändern',
        paragraphs: [
          'Im Profil wechselst du zwischen „Hell“ und „Dunkel“. Unter „Konto“ wählst du Akzentfarbe, Logo und das Menü: „Farbe“ oder „Klassisch“.',
          'Das Aussehen des Players änderst du im großen Player oder auf der Seite deines Kontos.',
          'Dort schaltest du auch „Nur Symbole“ ein, wenn die Knöpfe ohne Beschriftung stehen sollen, und „Schnee und Feuerwerk“ aus.',
        ],
        keywords: 'theme dunkel hell farbe design',
      },
    ],
  },
  {
    id: 'listen',
    title: 'Hören',
    topics: [
      {
        id: 'player',
        title: 'Player und Warteschlange',
        paragraphs: [
          'Die kleine Leiste zeigt den laufenden Titel. Ein Tipp öffnet den großen Player. Wischen zur Seite wechselt den Titel.',
          '„Als Nächstes“ zeigt die Warteschlange. Dort kannst du Titel verschieben, entfernen und die Liste als Playlist sichern.',
          'Die drei Punkte an einem Titel bieten „Als Nächstes abspielen“, „Zur Warteschlange hinzufügen“, „Radio zu diesem Titel“ und „Zu Favoriten“.',
        ],
        keywords: 'queue reihenfolge abspielen herz wiederholen zufall',
      },
      {
        id: 'sound',
        title: 'Klang und Equalizer',
        paragraphs: [
          '„Klang“ im großen Player öffnet zwölf Filterwelten, einen Equalizer mit zehn Bändern und deine gespeicherten Klänge.',
          'Die Filter rechnet dein Gerät selbst. Solange ein Lautsprecher spielt, sind sie ausgeblendet.',
          'Am iPhone kann gefilterter Ton bei gesperrtem Bildschirm anhalten. Ohne Filter läuft die Musik zuverlässig weiter.',
        ],
        keywords: 'dsp eq nightcore slowed reverb lofi bass',
      },
      {
        id: 'quality',
        title: 'Qualität und Schlaf-Timer',
        paragraphs: [
          'Die Angabe zur Klangqualität im großen Player zeigt den Weg der Musik bis zu dir.',
          'Dort wählst du Qualität und Tempo, stellst den Schlaf-Timer und schaltest „Automix“ ein. Automix blendet Titel wie beim DJ ineinander.',
          'Auf iPhone und iPad gibt es Automix und Überblenden nicht.',
        ],
        keywords: 'signalweg crossfade replaygain lautstärke einschlafen',
      },
      {
        id: 'lyrics',
        title: 'Liedtext und Karaoke',
        paragraphs: [
          '„Songtext“ im großen Player zeigt den Text. Hat er Zeitmarken, läuft er mit.',
          '„Karaoke“ öffnet die große Ansicht. Dort regelst du mit „Stimme“, wie viel vom Gesang zu hören ist.',
        ],
        keywords: 'lyrics mitsingen text',
      },
      {
        id: 'speakers',
        title: 'Auf einem Lautsprecher spielen',
        paragraphs: [
          'Tippe im großen Player auf „Gerät“ oder unter „Mehr“ auf „Lautsprecher“. Die Liste „Wo spielt die Musik?“ zeigt die erkannten Geräte.',
          'Gefunden werden Lautsprecher, Receiver und Fernseher mit UPnP/DLNA im Heimnetz. Fehlt ein Gerät, lässt es sich per Adresse hinzufügen.',
        ],
        keywords: 'cast streamen box sonos fernseher',
      },
      {
        id: 'offline',
        title: 'Offline hören',
        needsServer: true,
        paragraphs: [
          '„Offline verfügbar machen“ im Menü eines Titels oder Albums speichert die Musik auf diesem Gerät.',
          'In der Windows-App liegt sie im „Koffer“ oben rechts. Ist der Server nicht erreichbar, spielt die App daraus weiter.',
        ],
        keywords: 'download herunterladen speichern flugmodus',
      },
      {
        id: 'radio',
        title: 'Internetradio',
        paragraphs: [
          'Unter „Mehr“, „Radio“ suchst du Sender weltweit, merkst dir Favoriten oder trägst eine eigene Stream-Adresse ein.',
        ],
        keywords: 'sender stream',
      },
      {
        id: 'galaxy',
        title: 'Galaxie',
        paragraphs: [
          'In der Galaxie ist jeder Titel ein Stern. Links stehen ruhige Titel, rechts energiegeladene. Ähnlich klingende Titel liegen nah beieinander.',
          'Tippe einen Stern an, um ihn zu hören. Eine Linie durch die Sterne wird zu einer Playlist.',
        ],
        keywords: 'sterne entdecken ähnlich',
      },
      {
        id: 'shortcuts',
        title: 'Tastatur',
        paragraphs: [
          'Die Leertaste startet und pausiert. M schaltet den Ton stumm. Die Pfeiltasten spulen.',
          'Das Fragezeichen zeigt alle Tastenkürzel. ⌘K oder Strg+K öffnet „Befehle & Schnellsuche“.',
        ],
        keywords: 'tastenkürzel shortcuts computer',
      },
    ],
  },
  {
    id: 'playlists',
    title: 'Playlists und KI',
    topics: [
      {
        id: 'create-playlist',
        title: 'Playlist anlegen',
        paragraphs: [
          'Öffne „Mediathek“, „Playlists“ und tippe auf „Neu“.',
          '„Leere Playlist“: du wählst die Titel selbst. „Mix“: aus Künstlern und Alben, die du magst. „Klangreise“: fließend von einem Titel zum anderen.',
          '„Automatisch“ füllt sich nach deinen Regeln. „Importieren“ liest eine M3U-Datei.',
        ],
        keywords: 'liste smart regeln m3u import',
      },
      {
        id: 'ai',
        title: 'Playlist mit KI',
        paragraphs: [
          'Unter „Neu“, „Beschreiben“ schreibst du in eigenen Worten, was du hören willst. Die KI sucht nur Titel aus deiner Mediathek aus.',
          '„Mit der KI weiterarbeiten“ ändert eine Playlist mit bis zu 200 Titeln, etwa „am Ende ruhiger“.',
          'Dafür muss eine KI eingerichtet sein. Der erste Download des Modells dauert.',
        ],
        keywords: 'künstliche intelligenz ollama wunsch',
      },
      {
        id: 'own-ai',
        title: 'KI auf diesem PC',
        only: 'desktop',
        paragraphs: [
          'In den Einstellungen der App wählst du unter „Wo denkt die KI?“ ein Modell für diesen Rechner.',
          'Die App lädt es einmal herunter, je nach Modell mehrere Gigabyte. Danach braucht die KI kein Internet.',
        ],
        keywords: 'lokal modell gemma qwen download',
      },
      {
        id: 'export',
        title: 'Playlist weitergeben',
        paragraphs: [
          'Im Menü einer Playlist speichert „Als M3U-Datei sichern“ die Liste als Datei.',
          '„Für alle sichtbar“ zeigt eine Playlist auch anderen Konten.',
        ],
        keywords: 'exportieren teilen freigeben',
      },
    ],
  },
  {
    id: 'party',
    title: 'Party und Fernbedienung',
    topics: [
      {
        id: 'party-start',
        title: 'Party starten',
        paragraphs: [
          'Unter „Mehr“, „Party“ gibst du einen Namen ein und tippst auf „Party starten“.',
          'Mit „Gäste ohne Konto“ kommen Gäste über den QR-Code herein. Ihr Handy muss den Server erreichen, meist im selben WLAN.',
          'In den „Regeln“ legst du fest, ob Wünsche direkt drankommen, ob du entscheidest oder alle abstimmen.',
        ],
        keywords: 'jam gäste wünsche qr code jukebox',
      },
      {
        id: 'party-join',
        title: 'Bei einer Party mitmachen',
        paragraphs: [
          'Scanne den QR-Code. Oder gib unter „Mehr“, „Party“ den Code der Party ein und tippe auf „Mitmachen“.',
        ],
        keywords: 'beitreten gast',
      },
      {
        id: 'remote-pc',
        title: 'PC vom Handy steuern',
        needsServer: true,
        paragraphs: [
          'Läuft auf dem PC die Windows-App, steht er auf dem Handy unter „Wo spielt die Musik?“. Beide brauchen dasselbe Konto.',
          'Spielt der PC schon, erscheint am Handy ein Streifen. „Steuern“ übernimmt Titel, Warteschlange, Lautstärke, Schlaf-Timer und Filter.',
          'In den Einstellungen der Windows-App lässt sich das mit „Vom Handy steuern“ ausschalten.',
        ],
        keywords: 'fernbedienung remote computer',
      },
      {
        id: 'alarm',
        title: 'Wecker',
        paragraphs: [
          'Unter „Mehr“, „Wecker“ wählst du Uhrzeit, Wochentage, Lautsprecher und Musik. Die Lautstärke steigt langsam an.',
          'Der Wecker spielt auf einem Lautsprecher im Haus. Der Server muss dafür laufen.',
        ],
        keywords: 'aufwachen alarm morgen',
      },
    ],
  },
  {
    id: 'spoken',
    title: 'Podcasts und Hörbücher',
    topics: [
      {
        id: 'room',
        title: 'Kopfkino öffnen',
        paragraphs: [
          '„Mehr“, „Kopfkino“ ist der Bereich für Podcasts und Hörbücher, mit eigenem Player. „Zur Musik“ führt zurück.',
          'Sonora merkt sich die Stelle in jedem Buch und jeder Folge.',
        ],
        keywords: 'hörspiel weiterhören',
      },
      {
        id: 'podcasts',
        title: 'Podcasts abonnieren',
        paragraphs: [
          'Suche unter „Stöbern“ einen Podcast und tippe auf „Abonnieren“. Neue Folgen kommen von selbst.',
        ],
        keywords: 'abo folgen',
      },
      {
        id: 'audiobooks',
        title: 'Hörbücher',
        paragraphs: [
          'Eigene Hörbücher kommen aus einem eigenen Ordner. Wer verwaltet, kann ihn im Regal ändern.',
          'Freie Hörbücher von LibriVox findest du unter „Stöbern“. „Ins Regal“ nimmt ein Buch auf.',
          'Im Player gibt es Kapitel, „Tempo“ und einen Schlaf-Timer.',
        ],
        keywords: 'librivox buch regal m4b',
      },
    ],
  },
  {
    id: 'admin',
    title: 'Verwaltung',
    topics: [
      {
        id: 'admin-area',
        title: 'Wo ist die Verwaltung?',
        paragraphs: [
          'Profil, „Verwaltung“. Nur Administratoren sehen diesen Bereich.',
          'Er enthält unter anderem Musik, Geräte & Apps, KI, Einstellungen, Sicherung und Protokoll.',
        ],
        keywords: 'admin server einstellungen',
      },
      {
        id: 'people',
        title: 'Personen einladen',
        needsServer: true,
        paragraphs: [
          'Unter „Verwaltung“, „Personen“ legst du mit „Konto anlegen“ ein Konto an oder stellst eine Einladung aus.',
          'Dort gibst du auch ein neues Passwort, wenn jemand seines vergessen hat.',
        ],
        keywords: 'benutzer konto nutzer',
      },
      {
        id: 'password',
        title: 'Passwort ändern',
        needsServer: true,
        paragraphs: [
          'Im Profil unter „Konto“ tippst du auf „Passwort ändern“. Alle anderen Geräte werden dabei abgemeldet.',
        ],
        keywords: 'kennwort sicherheit',
      },
      {
        id: 'other-apps',
        title: 'Andere Musik-Apps',
        needsServer: true,
        paragraphs: [
          'Apps mit OpenSubsonic, etwa Symfonium oder Amperfy, können deine Mediathek abspielen.',
          'Unter „Konto & Zugänge“ legst du dafür im Schlüsselbund einen Schlüssel an.',
        ],
        keywords: 'subsonic api schlüssel feishin',
      },
      {
        id: 'backup',
        title: 'Sicherung',
        paragraphs: [
          'Sonora sichert Playlists, Favoriten, Verlauf und Einstellungen von selbst. Musikdateien sind nicht enthalten.',
          'Unter „Verwaltung“, „Sicherung“ kannst du „Jetzt sichern“ oder mit „Zurück zu diesem Stand“ einen früheren Stand holen.',
        ],
        keywords: 'backup wiederherstellen kassette',
      },
    ],
  },
  {
    id: 'discs',
    title: 'Windows-App: CDs',
    topics: [
      {
        id: 'burn',
        title: 'CD brennen',
        only: 'desktop',
        paragraphs: [
          'Klicke oben rechts auf „CDs“ oder wähle im Menü eines Albums oder einer Playlist „Auf CD brennen“.',
          '„Audio-CD“ fasst bis zu 80 Minuten und läuft in jedem CD-Player. „MP3-CD“ fasst viel mehr, braucht aber einen Player, der MP3 kann. Passt nicht alles, verteilt die App auf mehrere CDs.',
          'Mit einem Rohling im Laufwerk steht da, ob der Brenner Titelnamen schreiben kann. „Nach dem Brennen prüfen“ liest die CD zurück.',
          'Mit „Hülle drucken“ druckst du ein Cover. Stelle im Druckfenster „Tatsächliche Größe“ ein.',
        ],
        keywords: 'rohling brenner regal cd-text',
      },
      {
        id: 'rip',
        title: 'CD einlesen',
        only: 'desktop',
        paragraphs: [
          'Klicke im CD-Regal auf „CD einlesen“. Die App holt Namen und Cover von MusicBrainz und speichert die Titel als FLAC, MP3 oder AAC in deinen Musikordner.',
          'Kopiere nur eigene CDs ohne Kopierschutz und nur für den privaten Gebrauch. CDs mit Kopierschutz werden nicht kopiert.',
        ],
        keywords: 'rippen importieren laufwerk',
      },
    ],
  },
  {
    id: 'windows',
    title: 'Windows-App: AirPlay und Updates',
    topics: [
      {
        id: 'airplay',
        title: 'AirPlay',
        only: 'desktop',
        paragraphs: [
          'Klicke oben rechts auf „Lautsprecher“ und wähle ein oder mehrere Geräte. Filter und Equalizer sind dort mit zu hören.',
          'Beim HomePod muss die Home-App den Zugriff für „Alle im selben Netzwerk“ erlauben. Geräte, die einen Code auf dem Fernseher zeigen, lassen sich nicht koppeln.',
          'Der Ton startet dort etwa zwei Sekunden später. Fragt die Windows-Firewall, erlaube Sonora private Netzwerke.',
        ],
        keywords: 'homepod apple airport lautsprecher',
      },
      {
        id: 'update-desktop',
        title: 'Windows-App aktualisieren',
        only: 'desktop',
        paragraphs: [
          'Die App sucht selbst nach neuen Fassungen und spielt sie beim Beenden ein.',
          'Klicke oben links auf den Namen, um die Einstellungen zu öffnen. Dort gibt es „Nach Updates suchen“, „Jetzt einspielen“ und „Automatisch aktualisieren“.',
        ],
        keywords: 'update version neu',
      },
      {
        id: 'windows-app',
        title: 'Die Windows-App',
        only: 'web',
        paragraphs: [
          'Für Windows gibt es eine eigene App, „sonora-desktop“ auf GitHub. Sie kann zusätzlich CDs brennen und einlesen und Musik an AirPlay-Geräte senden.',
        ],
        keywords: 'airplay cd pc download desktop',
      },
    ],
  },
  {
    id: 'legal',
    title: 'Rechtliches',
    topics: [
      {
        id: 'copyright',
        title: 'Urheberrecht und Haftung',
        paragraphs: [
          'Sonora bringt keine Musik mit. Nutze nur Inhalte, die du verwenden darfst, und gib Zugänge nicht an Fremde weiter.',
          'Kopiere nur eigene CDs ohne Kopierschutz und nur für den privaten Gebrauch.',
          'Sonora kommt ohne Gewähr. Für deine Nutzung haften die Entwickler nicht, soweit das Gesetz das zulässt. Das ist keine Rechtsberatung.',
        ],
        links: [
          {
            label: 'Rechtliches und Copyright',
            href: 'https://github.com/FinnH2008/Sonora/blob/main/docs/rechtliches.md',
          },
          {
            label: 'Lizenz (AGPL-3.0)',
            href: 'https://github.com/FinnH2008/Sonora/blob/main/LICENSE',
          },
          {
            label: 'Lizenzen der Bausteine',
            href: 'https://github.com/FinnH2008/Sonora/blob/main/THIRD-PARTY.md',
          },
          {
            label: 'Privatkopie, § 53 UrhG',
            href: 'https://www.gesetze-im-internet.de/urhg/__53.html',
          },
        ],
        keywords: 'copyright disclaimer haftung lizenz recht gema',
      },
    ],
  },
  {
    id: 'updates',
    title: 'Updates',
    topics: [
      {
        id: 'news',
        title: 'Was ist neu?',
        paragraphs: [
          'Nach einem Update zeigt die App die Neuigkeiten. Du findest sie jederzeit im Profil unter „Neuigkeiten“. Dort steht auch die Versionsnummer.',
        ],
        keywords: 'update version änderungen',
      },
      {
        id: 'update-server',
        title: 'Server aktualisieren',
        needsServer: true,
        paragraphs: [
          'Den Server aktualisiert, wer ihn betreibt, zum Beispiel mit „docker compose pull“ und „docker compose up -d“ oder über Portainer.',
          'Vor einem Update sichert Sonora die Datenbank von selbst. Die App lädt danach die neue Fassung.',
        ],
        keywords: 'docker update version',
      },
    ],
  },
];

/** Macht Groß- und Kleinschreibung sowie Umlaute für die Suche egal. */
function fold(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function isShown(topic: HelpTopic, reader: HelpReader): boolean {
  if (topic.needsServer === true && reader.isStandalone) return false;
  if (topic.only === undefined) return true;
  return (topic.only === 'desktop') === reader.isDesktop;
}

/** Die Gruppen für diese Fassung der App, gefiltert nach allen Suchwörtern. */
export function filterHelp(
  query: string,
  reader: HelpReader,
  groups: readonly HelpGroup[] = HELP,
): HelpGroup[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return groups
    .map((group) => ({
      ...group,
      topics: group.topics.filter((topic) => {
        if (!isShown(topic, reader)) return false;
        const text = fold(
          [
            group.title,
            topic.title,
            topic.keywords ?? '',
            ...topic.paragraphs,
          ].join(' '),
        );
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter((group) => group.topics.length > 0);
}
