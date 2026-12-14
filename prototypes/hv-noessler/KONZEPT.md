# Konzept: Website + Kundenportal – Hausverwaltung Nössler GmbH

Stand: Entwurf zur Abstimmung. Klickbarer Prototyp: `index.html` (einfach im Browser öffnen, keine Installation nötig).

## Ziel
Eigentümer (ca. 40+) in Oberhausen und Umgebung gewinnen und halten.
Kernbotschaft: **„Persönlich vor Ort, digital rund um die Uhr."**
Abgrenzung zu typischen Verwaltungen: erreichbar, verständlich, alle Unterlagen online.

## Zielgruppe & Gestaltung
- Eigentümer von Wohnungen, Mietshäusern und Gewerbeobjekten, eher 40+.
- Große Schrift (18 px Grundgröße), hohe Kontraste, große Klickflächen.
- Ruhige, seriöse Farben (Dunkelblau + klares Blau), warmer Sandton als Hintergrund.
- Keine Fachbegriffe, kurze Sätze, Telefonnummer überall sichtbar.

## Seitenaufbau (Startseite)
1. **Kopf:** Logo, Menü, „Kundenportal"
2. **Einstieg:** Nutzenversprechen, „Angebot anfordern", Vorschau des Portals
3. **Problem → Lösung:** Nicht erreichbar / Abrechnung unklar / Papierchaos
4. **Leistungen:** Miet-, WEG-, Gewerbeverwaltung, Hausmeister & Reinigung (aus den Registerdaten bestätigt)
5. **Digitaler Service (Vorschlag):** Online-Unterlagen, Schadensmeldung mit Foto, Online-Abstimmung, monatliche Verbrauchsinfo, Instandhaltungsplan, DSGVO
6. **Verwalterwechsel in 4 Schritten**
7. **Über uns:** Bodo Nössler, Büro Biefangstraße
8. **Häufige Fragen** (auch für Google/KI-Suche)
9. **Kontakt:** Telefon, Fax, E-Mail, Adresse, Anfrageformular
10. **Fußzeile:** Impressum-Angaben (AG Duisburg, HRB 30079), Ratgeber-Links

> **Stand 14.12.2026:** Das Kundenportal ist aus dem klickbaren Entwurf herausgenommen (Wunsch Henri). Stattdessen gibt es „Schaden melden“ als Formular und eine Einzugsgebiet-Box (angelehnt an videlis-immo.de). Das Portal unten bleibt als spätere Ausbaustufe im Konzept.

## Kundenportal (spätere Ausbaustufe)
| Bereich | Was der Eigentümer sieht/tut |
|---|---|
| Übersicht | Hausgeld-Status, Rücklage, offene Meldungen, Termine, offene Abstimmung, Notfallnummer |
| Dokumente | Abrechnungen, Protokolle, Wirtschaftspläne, Verträge – mit Suche und Filter |
| Meldungen | Schaden melden (mit Foto), Status-Verlauf je Meldung |
| Abstimmungen | Umlaufbeschlüsse online, Unterlagen, Zwischenstand, Beschluss-Archiv |
| Hausgeld & Konto | Zahlungen, Kontostand, Anteil Rücklage, Aufteilung des Hausgelds |
| Nachrichten | Direkter Draht zum Ansprechpartner |

Mehrere Objekte pro Eigentümer werden über die Auswahl oben rechts gewechselt.

## Spätere Umsetzung (Vorschlag)
- **Next.js + Supabase** (Server in der EU, Frankfurt), Hosting z. B. Vercel (EU-Region).
- **Anmeldung:** E-Mail + Passwort oder Anmelde-Link per E-Mail; Konten legt nur die Verwaltung an (kein freies Registrieren).
- **Rollen:** Eigentümer, Mieter (später), Beirat, Verwaltung (Admin).
- **Daten (grob):** `objekte`, `einheiten`, `personen`, `zuordnungen` (Person ↔ Einheit ↔ Rolle), `dokumente` (Supabase Storage, privat), `meldungen` + `meldung_verlauf`, `abstimmungen` + `stimmen`, `buchungen`, `nachrichten`, `termine`.
- **Zugriffsschutz:** Row Level Security – jede Person sieht nur Daten ihrer Einheiten/Objekte; Dokumente nur über zeitlich begrenzte Links.
- **Verwaltungs-Oberfläche:** Dokumente hochladen (auch für ein ganzes Objekt auf einmal), Meldungen bearbeiten, Abstimmungen anlegen.
- **Schnittstelle zur Verwaltungssoftware** (z. B. Buchhaltung) klären – sonst Import per CSV.

## Offene Fragen an Herrn Nössler
1. Welche Leistungen genau, welche Objektarten, wie viele Einheiten? Seit wann am Markt?
2. Bürozeiten und Notdienst-Nummer?
3. Welche Verwaltungssoftware wird heute genutzt (Daten-Export möglich)?
4. Sollen auch Mieter Zugang bekommen oder nur Eigentümer?
5. Online-Abstimmungen und hybride Versammlungen gewünscht?
6. Logo, Fotos (Team, Büro, Objekte), Farbwünsche?
7. Domain hv-noessler.de vorhanden – wer verwaltet sie?

## Rechtliches (vor Livegang)
Impressum, Datenschutzerklärung, Auftragsverarbeitungsverträge (Supabase, Hosting, E-Mail), keine externen Schriften/Karten ohne Einwilligung (deshalb im Prototyp Systemschriften und nur ein Link zu Google Maps).
