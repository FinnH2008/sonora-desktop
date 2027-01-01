import type { StudioNavSection } from '../../App.js';
import type { RoomRoute } from '../spoken/route.js';

/** Worum es auf einer Platte geht; danach richtet sich ihre Hülle. */
export type SleeveMotif =
  | 'folder'
  | 'wide'
  | 'twins'
  | 'puck'
  | 'fingerprint'
  | 'onair'
  | 'spark'
  | 'menu'
  | 'guide'
  | 'intake'
  | 'signal'
  | 'tube'
  | 'disc'
  | 'lamp'
  | 'cassette'
  | 'strings'
  | 'skyline'
  | 'eye'
  | 'festive'
  | 'seals'
  | 'lyrics'
  | 'speakers'
  | 'first';

/** Eine Seite der Musik oder eine im Raum nebenan. */
export type NewsPlace =
  { section: StudioNavSection; subRoute?: string } | { room: RoomRoute };

export interface NewsTrack {
  /** Die Version, mit der es kam. */
  since: string;
  title: string;
  text: string;
  /** Fehlt das, gilt es überall. */
  only?: 'web' | 'desktop';
  /** Nur für alle, die Sonora verwalten. */
  isForAdmins?: boolean;
  /** Ergibt keinen Sinn, wenn die Musik nur auf diesem Rechner liegt. */
  needsServer?: boolean;
  /** Lässt sich gleich hier erleben. */
  demo?: 'start' | 'strings';
  /** Hier ist es in der App zu finden. */
  place?: NewsPlace;
}

/** Jede Version ist eine Platte: Seite A bringt Neues, Seite B Verbessertes. */
export interface NewsRecord {
  /** Ohne letzte Stelle: 1.7.1 liegt als Zugabe auf derselben Platte wie 1.7.0. */
  version: string;
  title: string;
  date: string;
  motif: SleeveMotif;
  sideA: readonly NewsTrack[];
  sideB: readonly NewsTrack[];
}

/**
 * Was die App nach einem Update zeigt, neueste Platte zuerst. Jede Version aus
 * `package.json` braucht hier mindestens einen Eintrag, sonst schlägt ein Test
 * fehl.
 */
export const NEWS: readonly NewsRecord[] = [
  {
    version: '1.22',
    title: 'Die Mappe',
    date: '2027-01-01',
    motif: 'folder',
    sideA: [
      {
        since: '1.22.0',
        title: 'Sammlungen neu',
        text: 'Die leere Seite zeigt jetzt, was eine Sammlung ist. Fertige Vorschläge legen dir mit einem Tipp eine an.',
        place: { section: 'collections' },
      },
      {
        since: '1.22.0',
        title: 'Von überall hineinlegen',
        text: 'Bei Alben, Künstlern und Titeln gibt es „In Sammlung legen“. Das Cover fliegt dabei in die Mappe.',
      },
      {
        since: '1.22.0',
        title: 'Was der Server gerade tut',
        text: 'Liest er Musik ein oder sucht Cover, steht das oben in der Leiste neben dem Titel, mit Fortschritt.',
        only: 'desktop',
        needsServer: true,
      },
    ],
    sideB: [
      {
        since: '1.22.0',
        title: 'Kleinere Menüs am Computer',
        text: 'Mehr und Profil öffnen sich als kompaktes Feld am Knopf statt über den ganzen Bildschirm.',
      },
      {
        since: '1.22.0',
        title: 'Cover mit Maß',
        text: 'Auf sehr breiten Bildschirmen ist das Cover im Player nicht mehr riesig.',
      },
      {
        since: '1.22.0',
        title: 'Mehr Platz am Handy',
        text: 'Die Zeile zur KI schwebt frei, und der Knopf zum Abschalten von Feuerwerk und Schnee steht oben.',
      },
    ],
  },
  {
    version: '1.21',
    title: 'Große Bühne',
    date: '2027-01-01',
    motif: 'wide',
    sideA: [
      {
        since: '1.21.0',
        title: 'Der ganze Bildschirm',
        text: 'Auf großen und breiten Bildschirmen nutzt Sonora jetzt die volle Fläche. Die Menüs öffnen sich als Bühne mit großen Namen, und im Player steht das Cover links neben Titel und Reglern.',
      },
      {
        since: '1.21.0',
        title: 'Leuchten und flüssiges Metall',
        text: 'Wo die KI zuhört, läuft ein farbiges Licht um den Kasten. Die Knöpfe dazu glänzen wie flüssiges Metall.',
      },
      {
        since: '1.21.0',
        title: 'Neues Bandgerät',
        text: 'Beim Einlesen drehen sich Metallspulen, das Band läuft über den Tonkopf, und zwei Zeiger schlagen mit aus.',
        isForAdmins: true,
        place: { section: 'admin' },
      },
    ],
    sideB: [],
  },
  {
    version: '1.20',
    title: 'Neu oder Klassisch',
    date: '2027-01-01',
    motif: 'twins',
    sideA: [
      {
        since: '1.20.0',
        title: 'Ein neuer Look',
        text: 'Wandernde Farben, große runde Cover, ein Player mit riesigem Titel. Und im hellen Design sind Menüs jetzt auch hell. Wer es wie früher mag, nimmt „Klassisch“: die Wahl steht im Profil.',
        place: { section: 'account' },
      },
    ],
    sideB: [],
  },
  {
    version: '1.19',
    title: 'Auf den Fernseher',
    date: '2027-01-01',
    motif: 'puck',
    sideA: [
      {
        since: '1.19.0',
        title: 'Chromecast',
        text: 'Chromecasts und Lautsprecher mit Google Cast stehen jetzt bei den Lautsprechern. Antippen, und die Musik spielt dort weiter, samt Warteschlange und Schlaftimer.',
      },
    ],
    sideB: [],
  },
  {
    version: '1.18',
    title: 'Am Klang erkannt',
    date: '2026-12-31',
    motif: 'fingerprint',
    sideA: [
      {
        since: '1.18.0',
        title: 'AcoustID',
        text: 'Ein Titel ohne Namen? Sonora hört hin und schlägt vor, wie er heißt. Wer den Server verwaltet, trägt dafür den Schlüssel unter „Dienste“ ein.',
      },
    ],
    sideB: [],
  },
  {
    version: '1.17',
    title: 'Auf Sendung',
    date: '2026-12-31',
    motif: 'onair',
    sideA: [
      {
        since: '1.17.0',
        title: 'Last.fm',
        text: 'Sonora zeigt bei Last.fm, was gerade läuft, und trägt ein, was du zu Ende hörst.',
        needsServer: true,
        place: { section: 'history' },
      },
      {
        since: '1.17.0',
        title: 'Seite „Dienste“',
        text: 'Schlüssel trägst du jetzt in der Verwaltung ein, nicht in Portainer.',
        isForAdmins: true,
        place: { section: 'admin' },
      },
    ],
    sideB: [],
  },
  {
    version: '1.16',
    title: 'Name aus Licht',
    date: '2026-12-31',
    motif: 'spark',
    sideA: [
      {
        since: '1.16.0',
        title: 'Neue Startanimation',
        text: 'Lichtspuren wirbeln zu Ringen, werden zum Namen und fliegen in die App.',
        demo: 'start',
      },
    ],
    sideB: [
      {
        since: '1.16.3',
        title: 'Rechtliches nachlesen',
        text: 'In der Hilfe steht jetzt ein Abschnitt zu Urheberrecht und Haftung, mit Links zu den ganzen Seiten.',
      },
      {
        since: '1.16.2',
        title: 'Blätter in Farbe',
        text: 'Lautsprecherwahl, Titelmenüs und Rückfragen sehen jetzt aus wie das neue Menü. Bei „Klassisch“ bleiben sie wie früher.',
      },
      {
        since: '1.16.1',
        title: 'Lange Gerätenamen',
        text: 'Im Menü bleibt „Lautsprecher“ ganz lesbar. Der Name des Geräts steht darunter.',
      },
      {
        since: '1.16.0',
        title: 'Überspringen',
        text: 'Ein Tipp auf den Bildschirm kürzt den Auftakt ab.',
      },
    ],
  },
  {
    version: '1.15',
    title: 'Neues Menü',
    date: '2026-12-31',
    motif: 'menu',
    sideA: [
      {
        since: '1.15.0',
        title: 'Menü in Farbe',
        text: 'Die Leiste unten wächst jetzt zum Menü, in den Farben des Covers, das gerade läuft.',
      },
      {
        since: '1.15.0',
        title: 'Zwei Knöpfe, zwei Aufgaben',
        text: 'Unter „Mehr“ liegt alles zum Hören. Konto, Verwaltung und Hilfe findest du hinter deinem Profil oben rechts.',
      },
    ],
    sideB: [
      {
        since: '1.15.0',
        title: 'Wegwischen',
        text: 'Ein kräftiger Wisch schließt das Menü, egal wo du ansetzt.',
      },
      {
        since: '1.15.0',
        title: 'Zurück zum alten Menü',
        text: 'Im Profil unter „Konto“ wählst du bei „Menü“ zwischen „Farbe“ und „Klassisch“.',
      },
    ],
  },
  {
    version: '1.14',
    title: 'Klarer und ruhiger',
    date: '2026-12-31',
    motif: 'guide',
    sideA: [
      {
        since: '1.14.0',
        title: 'Hilfe in der App',
        text: 'Unter „Mehr“ findest du jetzt eine Seite, die alle Funktionen erklärt. Du kannst darin suchen.',
      },
      {
        since: '1.14.0',
        title: 'Nur Symbole',
        text: 'Auf Wunsch stehen die Leiste unten und die Knöpfe zum Abspielen ohne Beschriftung. Du schaltest das beim Aussehen ein.',
      },
      {
        since: '1.14.0',
        title: 'Feuerwerk ausschalten',
        text: 'Läuft Schnee oder Feuerwerk, gibt es über der unteren Leiste einen Knopf zum Ausschalten.',
      },
    ],
    sideB: [
      {
        since: '1.14.0',
        title: 'Verständliche Texte',
        text: 'Überschriften und Hinweise sagen jetzt direkt, worum es geht.',
      },
      {
        since: '1.14.0',
        title: 'Ruhigere Galaxie',
        text: 'Sie ruckelt weniger. Links stehen ruhige Titel, rechts energiegeladene.',
      },
      {
        since: '1.14.0',
        title: 'Brennen und Updates',
        text: 'Das Menü zum Brennen ist übersichtlicher. Die Suche nach Updates zeigt jedes Mal ihr Ergebnis.',
        only: 'desktop',
      },
    ],
  },
  {
    version: '1.13',
    title: 'Aus dem Regal geholt',
    date: '2026-12-30',
    motif: 'intake',
    sideA: [
      {
        since: '1.13.0',
        title: 'CDs einlesen',
        text: 'Leg eine eigene Musik-CD ein und hol sie als FLAC, MP3 oder AAC in deine Sammlung. Namen und Cover sucht Sonora selbst. Nur für CDs ohne Kopierschutz und für dich privat.',
        only: 'desktop',
      },
      {
        since: '1.13.0',
        title: 'Nach dem Brennen nachgesehen',
        text: 'Sonora liest die fertige CD zurück und sagt dir, ob Titel, Ton und Namen stimmen.',
        only: 'desktop',
      },
    ],
    sideB: [
      {
        since: '1.13.1',
        title: 'Der Brenner sagt es vorher',
        text: 'Beim Brennen am PC: Leg einen Rohling ein und du siehst in der Windows-App, ob dein Brenner Titelnamen schreiben kann.',
      },
      {
        since: '1.13.0',
        title: 'Aus der Galaxie zurück',
        text: 'In der Galaxie gibt es jetzt „Zurück“, und der Knopf Mediathek führt wieder zu deinen Alben und Titeln.',
      },
      {
        since: '1.13.0',
        title: 'Ehrlich bei Titelnamen',
        text: 'Kann dein Brenner keine Namen auf die CD schreiben, erfährst du es jetzt gleich nach dem Brennen.',
        only: 'desktop',
      },
      {
        since: '1.13.0',
        title: 'Party-Code mit schmalerem Rand',
        text: 'Der helle Rand um den Code ist nur noch halb so breit, das Cover bekommt mehr Platz.',
      },
    ],
  },
  {
    version: '1.12',
    title: 'Vom Sofa aus',
    date: '2026-12-29',
    motif: 'signal',
    sideA: [
      {
        since: '1.12.2',
        title: 'Die KI überall beim Brennen',
        text: 'Auch im CD-Regal neben „Neue CD“ und oben in „Was soll auf die CD?“ fragst du jetzt die KI. Sie stellt dir die Playlist zusammen, du brennst sie.',
      },
      {
        since: '1.12.1',
        title: 'Von der CD direkt zur KI',
        text: 'In der Windows-App steht auf der leeren CD-Seite jetzt „Von der KI zusammenstellen“. Sag ihr, was auf die Scheibe soll, und brenn die Playlist gleich aus dem Gespräch.',
      },
      {
        since: '1.12.0',
        title: 'Dein PC steht jetzt mit in der Liste',
        text: 'Läuft auf dem Rechner die Windows-App, findest du ihn unter „Wo spielt die Musik?“ bei den Lautsprechern. Schick die Musik hin oder hol sie zurück, sie läuft an derselben Stelle weiter.',
        only: 'web',
        needsServer: true,
      },
      {
        since: '1.12.0',
        title: 'Hier übernehmen',
        text: 'Spielt drüben schon etwas, fährt über dem Player ein kleiner Streifen mit deinem PC heraus. Ein Tipp auf „Steuern“, und dein Handy hat Titel, Lautstärke und Warteschlange in der Hand.',
        only: 'web',
        needsServer: true,
      },
      {
        since: '1.12.0',
        title: 'Steuer diesen PC mit dem Handy',
        text: 'Öffne Sonora auf dem Handy, und dieser Rechner steht dort in der Geräteliste. Weiter, lauter, anderer Filter: Alles passiert hier, ohne dass du aufstehst. Die beiden finden sich über deinen Sonora-Server.',
        only: 'desktop',
      },
      {
        since: '1.12.0',
        title: 'Du siehst, wer mitsteuert',
        text: 'Hat ein Handy die Hand am Regler, leuchtet neben der Lautstärke ein kleines Zeichen. Wenn du das nicht möchtest, schalte „Vom Handy steuern“ in den Einstellungen der App aus.',
        only: 'desktop',
        needsServer: true,
      },
    ],
    sideB: [
      {
        since: '1.12.0',
        title: 'Filter wirken dort, wo die Musik spielt',
        text: 'Steuerst du einen PC, stellt das Klang-Labor den Filter am PC ein. Kommt die Musik zurück, ist dein eigener Filter wieder da.',
        needsServer: true,
      },
      {
        since: '1.12.0',
        title: 'Radio läuft weiter',
        text: 'Verbindest du dich mit einem Lautsprecher, auf dem schon Radio läuft, bleibt der Sender an.',
        needsServer: true,
      },
      {
        since: '1.12.0',
        title: 'Ein Name, den man erkennt',
        text: 'Auf dem Handy heißt dieser Rechner so wie in Windows. Steht dort nur etwas wie „DESKTOP-4F7K2“, macht Sonora daraus „PC von“ und deinen Namen.',
        only: 'desktop',
        needsServer: true,
      },
      {
        since: '1.12.0',
        title: 'Die richtige Adresse',
        text: 'Bei den App-Zugängen und beim Radio auf Lautsprechern kennt die App unter Windows jetzt verlässlich die Adresse deines Servers.',
        only: 'desktop',
        needsServer: true,
      },
    ],
  },
  {
    version: '1.11',
    title: 'Im Gespräch',
    date: '2026-12-29',
    motif: 'tube',
    sideA: [
      {
        since: '1.11.0',
        title: '„Finde ich gut, aber …“',
        text: 'Die KI bleibt jetzt neben der Playlist sitzen und hört weiter zu. Sag ihr, was anders werden soll, etwa „am Ende ruhiger“ oder „mehr Jazz und ohne Nummer 4“, und schau zu, wie die Titel umziehen.',
        place: { section: 'playlists', subRoute: 'neu-beschreiben' },
      },
      {
        since: '1.11.0',
        title: 'Die KI zieht auf deinen PC',
        text: 'In den Einstellungen der App stehen vier Röhren, von „Leicht“ bis „Sehr stark“. Such dir eine aus, Sonora lädt sie von selbst. Sobald sie glüht, denkt die KI nur noch auf diesem Rechner, ohne Konto und ohne Cloud.',
        only: 'desktop',
      },
      {
        since: '1.11.0',
        title: 'Take für Take',
        text: 'Jede Änderung ist eine eigene Fassung. Gefiel dir die vorige besser, holst du sie mit einem Tipp zurück.',
      },
      {
        since: '1.11.0',
        title: 'Eine KI für den Rechner',
        text: 'Die Windows-App bringt jetzt ihre eigene KI mit, falls dein Server zu schwach dafür ist. Du bekommst sie auf GitHub unter „sonora-desktop“.',
        only: 'web',
      },
    ],
    sideB: [
      {
        since: '1.11.0',
        title: 'Geht mit jeder Playlist',
        text: '„Mit der KI weiterarbeiten“ steht jetzt bei jeder Playlist mit bis zu 200 Titeln, auch bei denen, die du selbst zusammengestellt hast.',
      },
      {
        since: '1.11.0',
        title: 'Was dir gefällt, bleibt',
        text: 'Ausgetauscht wird nur, was deinem neuen Wunsch widerspricht. Was du aussortiert hast, kommt nicht wieder.',
      },
      {
        since: '1.11.0',
        title: 'Die Musik geht vor',
        text: 'Die KI rechnet leise im Hintergrund. Nach zehn Minuten Pause gibt sie den Arbeitsspeicher wieder frei.',
        only: 'desktop',
      },
    ],
  },
  {
    version: '1.10',
    title: 'Selbst gebrannt',
    date: '2026-12-27',
    motif: 'disc',
    sideA: [
      {
        since: '1.10.0',
        title: 'Brenn deine eigene CD',
        text: 'Oben in der Leiste steht jetzt „CDs“. Such eine Playlist oder ein Album aus, leg einen Rohling ein und schau zu, wie der Laser Titel für Titel nach außen wandert. Du kannst dabei weiter Musik hören.',
        only: 'desktop',
      },
      {
        since: '1.10.0',
        title: 'Jeder Titel ein Ring',
        text: 'Auf der Scheibe siehst du, was wo landet und wie voll die CD wird. Passt nicht alles drauf, macht Sonora zwei daraus. Als MP3-CD geht viel mehr auf eine Scheibe.',
        only: 'desktop',
      },
      {
        since: '1.10.0',
        title: 'Dein CD-Regal',
        text: 'Jede gebrannte CD stellt sich von selbst ins Regal. Zieh eine heraus und klapp sie auf. Ist eine zerkratzt, brennst du sie mit einem Klick noch einmal, änderst sie vorher oder machst eine Playlist daraus.',
        only: 'desktop',
      },
      {
        since: '1.10.0',
        title: 'CDs brennen am Rechner',
        text: 'In der Windows-App brennst du Alben und Playlists jetzt auf CD, mit eigener Hülle und einem Regal für alle deine CDs. Du bekommst sie auf GitHub unter „sonora-desktop“.',
        only: 'web',
      },
    ],
    sideB: [
      {
        since: '1.10.0',
        title: 'Hüllen aus deinen Covern',
        text: 'Mosaik, Ringe, Streifen oder nur große Schrift: Sechs Stile stehen bereit. Vorderseite, Rückseite mit allen Titeln und der runde Aufkleber kommen in Originalgröße aus dem Drucker oder als PDF.',
        only: 'desktop',
      },
      {
        since: '1.10.0',
        title: 'Auch im Auto lückenlos',
        text: 'Übergänge auf Live-Alben bleiben ohne Pause, und wenn dein CD-Player es kann, zeigt er Titel und Künstler an. Gemischte Musik wird auf Wunsch gleich laut.',
        only: 'desktop',
      },
      {
        since: '1.10.0',
        title: 'Ein Klick beim Album',
        text: '„Auf CD brennen“ steht im Menü jedes Albums und jeder Playlist.',
        only: 'desktop',
      },
    ],
  },
  {
    version: '1.9',
    title: 'Kopfkino',
    date: '2026-12-26',
    motif: 'lamp',
    sideA: [
      {
        since: '1.9.0',
        title: 'Ein zweiter Raum',
        text: 'Unter „Mehr“ gibt es eine neue Tür. Dahinter liegt Kopfkino, mit eigener Leiste und eigenem Player für alles Gesprochene. „Zur Musik“ bringt dich zurück, genau dahin, wo du warst.',
        place: { room: { page: 'start' } },
      },
      {
        since: '1.9.0',
        title: 'Podcasts',
        text: 'Such nach einem Namen oder Thema und abonniere, was dir gefällt. Neue Folgen liegen dann von selbst bereit.',
        place: { room: { page: 'search', tab: 'podcasts' } },
      },
      {
        since: '1.9.0',
        title: 'Hörbücher im Regal',
        text: 'Deine Hörbücher stehen mit dem Rücken zu dir im Regal, und je länger eines dauert, desto dicker ist es. In der Musik tauchen sie nicht auf.',
        place: { room: { page: 'shelf' } },
      },
      {
        since: '1.9.0',
        title: 'Klassiker geschenkt',
        text: 'Bei LibriVox lesen Freiwillige alte Bücher vor, kostenlos und ohne Konto. Such dir eines aus und stell es dir ins Regal.',
        place: { room: { page: 'search', tab: 'books' } },
      },
    ],
    sideB: [
      {
        since: '1.9.0',
        title: 'Immer an der richtigen Stelle',
        text: 'Auf dem Handy angefangen, am Rechner weitergehört: Jedes Buch und jede Folge geht dort weiter, wo du warst. Nach einer Pause sogar ein paar Sekunden früher, damit der Faden wieder da ist.',
        needsServer: true,
      },
      {
        since: '1.9.0',
        title: 'Licht aus',
        text: 'Zieh im Player an der Lampe und sag, wie lange du noch hören willst. Sie wird langsam dunkler, die Stimme zum Schluss leiser. Daneben stellst du ein, wie schnell vorgelesen wird.',
      },
      {
        since: '1.9.0',
        title: 'Ein Ordner für Hörbücher',
        text: 'Trag in Portainer AUDIOBOOKS_HOST_PATH ein, genau wie den Ordner deiner Musik. Oder wähl ganz unten im Regal einen Ordner, den Sonora schon kennt.',
        isForAdmins: true,
        needsServer: true,
      },
    ],
  },
  {
    version: '1.8',
    title: 'Sicher ist sicher',
    date: '2026-12-25',
    motif: 'cassette',
    sideA: [
      {
        since: '1.8.0',
        title: 'Dein Passwort ändern',
        text: 'Unter „Konto“ hängt jetzt ein Schloss. Fünf Stifte zeigen beim Tippen, wie sicher das neue Passwort ist, dann schnappt es zu. Alle anderen Geräte werden abgemeldet.',
        place: { section: 'account' },
        needsServer: true,
      },
      {
        since: '1.8.0',
        title: 'Jede Nacht eine Kassette',
        text: 'Sonora sichert Playlists, Favoriten, Verlauf und Einstellungen einmal am Tag von selbst, am liebsten nachts, dazu vor jedem Update. Im Regal stehen alle Stände, ein Tipp spult dorthin zurück.',
        isForAdmins: true,
        place: { section: 'admin', subRoute: 'backup' },
      },
      {
        since: '1.8.0',
        title: 'Passwort vergessen',
        text: 'Weiß jemand sein Passwort nicht mehr, gibst du unter „Personen“ ein neues. Es steht auf einer Abreißkarte und ist nur einmal zu sehen.',
        isForAdmins: true,
        needsServer: true,
        place: { section: 'admin', subRoute: 'people' },
      },
    ],
    sideB: [
      {
        since: '1.8.0',
        title: 'Notausgang',
        text: 'Kommst du selbst nicht mehr hinein, trag in Portainer RESET_PASSWORD_FOR mit deinem Namen ein und starte neu. Dein neues Passwort steht dann im Log.',
        isForAdmins: true,
        needsServer: true,
      },
      {
        since: '1.8.0',
        title: 'Zurück nach einem Update',
        text: 'Jede Version des Servers bleibt jetzt unter ihrer Nummer verfügbar. Mit SONORA_VERSION hältst du sie fest.',
        isForAdmins: true,
        needsServer: true,
      },
    ],
  },
  {
    version: '1.7',
    title: 'Saitenwechsel',
    date: '2026-12-25',
    motif: 'strings',
    sideA: [
      {
        since: '1.7.0',
        title: 'Flug durch die Platte',
        text: 'Beim Öffnen leuchten die Rillen einer Schallplatte auf, während deine Musik lädt. Dann fliegst du durch sie hindurch in die App.',
        demo: 'start',
      },
      {
        since: '1.7.0',
        title: 'Saiten zum Neuladen',
        text: 'Zieh eine Seite mit dem Finger nach unten. Fünf Saiten spannen sich, und beim Loslassen lädt alles neu. Hier kannst du schon mal darüberstreichen:',
        demo: 'strings',
      },
      {
        since: '1.7.1',
        title: 'Neuigkeiten als Schallplatten',
        text: 'Nach jedem Update liegt hier eine neue Platte. Alle früheren stehen unten in der Kiste. Du findest sie jederzeit unter „Mehr“.',
      },
    ],
    sideB: [
      {
        since: '1.7.2',
        title: 'Hörverlauf zählt richtig',
        text: 'Ganz gehörte Titel standen doppelt im Verlauf, und jedes Öffnen der App trug einen weiteren ein. Jetzt zählt nur, was wirklich lief. Alte Doppel sind aufgeräumt, auch in deinem Rückblick.',
        place: { section: 'history' },
      },
      {
        since: '1.7.2',
        title: 'Schnee auf der Bühne',
        text: 'Er fällt weicher, und nur noch auf „Jetzt hören“ und hinter dem Cover im Player. Listen und Texte bleiben frei.',
      },
      {
        since: '1.7.2',
        title: 'Richtige Künstler auf Samplern',
        text: 'Im Album steht unter jedem Titel, wer ihn wirklich singt. Ist es immer derselbe, bleibt die Zeile weg.',
      },
      {
        since: '1.7.2',
        title: 'Feinschliff',
        text: 'Fehlt ein Songtext, suchst du mit einem Knopf noch einmal. Zufall hat überall dasselbe Zeichen, und die Kachel „Nightcore“ ist nie mehr leer.',
      },
      {
        since: '1.7.1',
        title: 'Updates ohne Neustart',
        text: 'Gibt es auf deinem Server eine neue Fassung, holt die App sie, sobald du sie kurz verlässt. Beim nächsten Öffnen ist sie da. Laufende Musik stört das nie.',
        only: 'web',
      },
      {
        since: '1.7.1',
        title: 'Erst lesen, dann einspielen',
        text: 'Wartet ein Update, steht in den Einstellungen der App, was es bringt.',
        only: 'desktop',
      },
    ],
  },
  {
    version: '1.6',
    title: 'Skyline',
    date: '2026-12-25',
    motif: 'skyline',
    sideA: [
      {
        since: '1.6.0',
        title: 'Playlists bei Nacht',
        text: 'Jeder Titel ist ein Haus, so breit wie seine Dauer und so hoch wie sein Tempo. Ein Licht wandert mit der Musik und pulst im Takt.',
        place: { section: 'playlists' },
      },
      {
        since: '1.6.0',
        title: 'Künstler, Jahrzehnte, Übergänge',
        text: 'Unter der Skyline siehst du, woraus eine Playlist besteht. Antippen filtert die Titel, und „Umsortieren“ macht die Übergänge weicher.',
      },
      {
        since: '1.6.0',
        title: 'Die KI hört zu',
        text: 'Beim Beschreiben liest das magische Auge deinen Wunsch mit, umkreist von Covern. Der Name der Playlist steht da, bevor sie fertig ist.',
        place: { section: 'playlists', subRoute: 'neu-beschreiben' },
      },
    ],
    sideB: [
      {
        since: '1.6.1',
        title: 'KI-Playlists passen zum Wunsch',
        text: 'Wer etwas Warmes und Akustisches möchte, bekommt keinen Metal mehr. Sonora misst dafür genauer, wie akustisch, kräftig, tanzbar und fröhlich ein Titel ist.',
      },
      {
        since: '1.6.0',
        title: 'Gut gemischt',
        text: 'KI-Playlists wechseln Künstler und Alben ab, statt ganze Alben am Stück zu bringen.',
      },
      {
        since: '1.6.0',
        title: 'Feste für einen ganzen Abend',
        text: 'Bis zu 120 Titel, auf Knopfdruck neu gemischt.',
      },
    ],
  },
  {
    version: '1.5',
    title: 'Magisches Auge',
    date: '2026-12-25',
    motif: 'eye',
    sideA: [
      {
        since: '1.5.0',
        title: 'Ein Platz für die KI',
        text: 'Ein magisches Auge wie an alten Radios zeigt, wie es der KI geht. Es wärmt sich auf, wandert beim Nachdenken und zwinkert, wenn die Antwort da ist.',
        isForAdmins: true,
        place: { section: 'admin', subRoute: 'ai' },
      },
      {
        since: '1.5.0',
        title: 'Modell wählen und ausprobieren',
        text: 'Modelle laden und löschen, einen Beispielwunsch stellen und festlegen, wie gründlich die KI arbeitet.',
        isForAdmins: true,
      },
      {
        since: '1.5.0',
        title: 'Ohne Server genügt Ollama',
        text: 'Einschalten, den Rest lädt Sonora von selbst auf diesen Rechner.',
        only: 'desktop',
      },
    ],
    sideB: [
      {
        since: '1.5.0',
        title: 'Der erste Wunsch klappt sofort',
        text: 'Nach einer Pause braucht die KI einen Moment zum Wachwerden. Das passiert jetzt schon, während du schreibst.',
      },
    ],
  },
  {
    version: '1.4',
    title: 'Feste feiern',
    date: '2026-12-24',
    motif: 'festive',
    sideA: [
      {
        since: '1.4.0',
        title: 'Playlists für Feste',
        text: 'Weihnachten, Silvester, Geburtstag, Karneval, Valentinstag und Halloween füllen sich von selbst aus deiner Musik und mischen sich jeden Tag neu.',
        place: { section: 'playlists' },
      },
      {
        since: '1.4.0',
        title: 'Album prüfen',
        text: 'Liegen Titel aus verschiedenen Alben in einem Topf, sucht Sonora ihre richtigen Alben. Jeden Vorschlag kannst du ändern.',
        isForAdmins: true,
      },
      {
        since: '1.4.0',
        title: 'Alles neu taggen',
        text: 'Ein Knopf liest alle Dateien frisch und vergleicht jedes Album mit seiner ganzen Titelliste. Was du von Hand geändert hast, bleibt.',
        isForAdmins: true,
        place: { section: 'admin' },
      },
      {
        since: '1.4.0',
        title: 'KI versteht auch „aber keine Klassik“',
        text: 'Ein neues Modell liest Wünsche genauer und lädt sich selbst.',
      },
    ],
    sideB: [
      {
        since: '1.4.0',
        title: 'Alben bleiben zusammen',
        text: 'Doppelte Alben mit je einem Teil der Titel wachsen von selbst zusammen, und Sampler werden erkannt.',
      },
      {
        since: '1.4.0',
        title: 'Schnell blättern',
        text: 'Wer flott zwischen Seiten wechselt, sieht keine leere Seite mehr.',
      },
    ],
  },
  {
    version: '1.3',
    title: 'Gütesiegel',
    date: '2026-12-24',
    motif: 'seals',
    sideA: [
      {
        since: '1.3.0',
        title: 'Siegel auf den Covern',
        text: 'Champagnergold für Hi-Res, Silber für Lossless, Graphit für Lossy. In der Albumansicht stehen Bit-Tiefe und Abtastrate daneben.',
        place: { section: 'albums' },
      },
      {
        since: '1.3.0',
        title: 'Meldungen rollen herein',
        text: 'Eine kleine Platte rollt ins Bild und zieht den Text auf. Nach oben wischen schließt sie.',
      },
    ],
    sideB: [
      {
        since: '1.3.0',
        title: 'Titel wechseln ohne Hänger',
        text: 'Kommt vom Server nichts mehr, lädt der Player den Titel von selbst an derselben Stelle neu.',
      },
      {
        since: '1.3.0',
        title: 'Ton auf dem iPhone',
        text: 'Nach einem Filter bleibt die Musik nicht mehr stumm.',
        only: 'web',
      },
    ],
  },
  {
    version: '1.2',
    title: 'Zum Mitsingen',
    date: '2026-12-23',
    motif: 'lyrics',
    sideA: [
      {
        since: '1.2.0',
        title: 'Songtexte laufen von selbst mit',
        text: 'Steckt im Titel nur Text ohne Zeiten, sucht Sonora dazu allein die mitlaufende Fassung.',
      },
      {
        since: '1.2.0',
        title: 'Fortschritt in Prozent',
        text: 'Einlesen, Cover, Angaben und Klanganalyse zeigen, wie weit sie sind und wie lange es noch dauert.',
        isForAdmins: true,
        place: { section: 'admin' },
      },
      {
        since: '1.2.0',
        title: 'Der Koffer packt schneller',
        text: 'Musik kommt zuerst, Songtexte danach. Neue Favoriten sind nach etwa einer Sekunde dabei.',
        only: 'desktop',
      },
    ],
    sideB: [
      {
        since: '1.2.0',
        title: 'Ziehen und wischen mit der Maus',
        text: 'Reihen ziehst du mit gedrückter Taste zur Seite, Titel wischst du nach links oder rechts.',
      },
      {
        since: '1.2.0',
        title: 'Ruhige Filterwechsel',
        text: 'Im Klang-Labor bleibt beim Wechseln alles an seinem Platz.',
      },
    ],
  },
  {
    version: '1.1',
    title: 'Im ganzen Haus',
    date: '2026-12-23',
    motif: 'speakers',
    sideA: [
      {
        since: '1.1.0',
        title: 'Der Player ist die Fernbedienung',
        text: 'Such dir unter „Gerät“ einen Lautsprecher aus, und die Musik zieht samt Warteschlange an derselben Stelle um.',
      },
      {
        since: '1.1.0',
        title: 'Rundgang in sechs Kapiteln',
        text: 'Rund dreißig Schritte, und vieles probierst du sofort aus. Du findest ihn jederzeit unter „Mehr“.',
      },
      {
        since: '1.1.0',
        title: 'Musikordner in Portainer eintragen',
        text: 'Die App zeigt dir, wie der Pfad für dein System aussehen muss und ob dort Musik liegt.',
        only: 'web',
        isForAdmins: true,
      },
      {
        since: '1.1.0',
        title: 'Updates von selbst',
        text: 'Sonora lädt neue Fassungen und spielt sie beim Beenden ein.',
        only: 'desktop',
      },
      {
        since: '1.1.0',
        title: 'Kleiner Plattenspieler',
        text: 'Das Fenster schrumpft zu einer Platte auf dem Schreibtisch, mit Tonarm, Cover und Knöpfen.',
        only: 'desktop',
      },
    ],
    sideB: [
      {
        since: '1.1.1',
        title: 'Halb so viel Rechenleistung',
        text: 'Mit laufender Musik arbeitet die Oberfläche deutlich sparsamer.',
      },
      {
        since: '1.1.0',
        title: 'Musik spielt zuverlässig',
        text: 'Nach einigen Titeln ging bisher manchmal nichts mehr. Das ist behoben.',
        only: 'desktop',
      },
    ],
  },
  {
    version: '1.0',
    title: 'Erste Pressung',
    date: '2026-12-23',
    motif: 'first',
    sideA: [
      {
        since: '1.0.0',
        title: 'Zwölf Filterwelten',
        text: 'Jeder Filter im Klang-Labor hat seine eigene Farbe, Bewegung und einen großen Regler.',
      },
      {
        since: '1.0.0',
        title: 'Galaxie, Radio, Party und Wecker',
        text: 'Deine Musik als Sternenhimmel, Sender aus aller Welt, gemeinsam hören und mit Musik aufwachen.',
      },
      {
        since: '1.0.0',
        title: 'Der Koffer für unterwegs',
        text: 'Alben, Playlists und Favoriten mitnehmen und ohne Verbindung hören.',
        only: 'desktop',
      },
      {
        since: '1.0.0',
        title: 'Auch ohne Server',
        text: 'Musikordner auswählen, und fast alles geht auch nur auf diesem Rechner.',
        only: 'desktop',
      },
    ],
    sideB: [
      {
        since: '1.0.0',
        title: 'Kleine Extras',
        text: 'Ein Herz, das im Takt schlägt, Cover mit Tiefe, Schnee zu Weihnachten und Feuerwerk zu Silvester.',
      },
    ],
  },
];
