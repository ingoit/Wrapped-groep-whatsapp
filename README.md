# Groepsapp Wrapped

Jullie WhatsApp-groep als Spotify Wrapped, plus een quiz voor op de borrel.

1. **Wrapped** – upload de chat-export en krijg een swipebare jaarstory: wie praat het meest, nachtbraker, ghoster, drukste dag, langste stilte, favoriete emoji's, kenmerkende woorden, prijzen en een roast per persoon.
2. **Wie zei het?** – een Kahoot-achtig spel. Op de tv verschijnt een echt bericht uit de groep, iedereen raadt op de eigen telefoon wie het stuurde. Snel antwoorden geeft meer punten.

De chat verlaat je server nooit. Er is geen externe dienst nodig.

## Snel starten

```bash
npm install
npm start            # http://localhost:3000
```

Geen chat bij de hand? `npm run demo` maakt `demo-chat.txt` met een verzonnen vriendengroep (8 personen, ruim 5000 berichten) om mee te proberen.

Vereist Node.js 20 of nieuwer. `better-sqlite3` levert voorgebouwde binaries voor gangbare systemen; lukt dat niet, installeer dan eenmalig `build-essential` en `python3`.

## Hoe gebruik je het

1. Exporteer de groepschat **zonder media** (iPhone: groepsnaam › *Chat exporteren*, Android: ⋮ › *Meer* › *Chat exporteren*). iOS levert een `.zip`, Android een `.txt`. Beide worden ondersteund.
2. Upload het bestand op de startpagina. Optioneel: groepsnaam en één specifiek jaar.
3. Je krijgt een Wrapped-link die je kunt delen. Onderaan staat de knop **Speel “Wie zei het?”**.
4. Open het hostscherm op de tv of laptop, kies het aantal vragen en seconden. Spelers scannen de QR-code of gaan naar `/play` en voeren de code in.

Tijdens het spel: **spatie** start het spel en gaat naar de volgende vraag. Is een bericht te pittig voor deze groep, dan vervangt **Sla dit bericht over** het meteen door een ander. Punten van die ronde vervallen.

## Instellingen (omgevingsvariabelen)

| Variabele | Standaard | Betekenis |
|---|---|---|
| `PORT` | `3000` | Poort van de webserver |
| `DATA_DIR` | `./data` | Map voor de SQLite-database |
| `UPLOAD_PASSWORD` | leeg | Als ingevuld, is dit wachtwoord nodig om te uploaden. Bekijken en spelen blijft vrij met de link. |
| `RETENTION_DAYS` | `60` | Na zoveel dagen wordt alles automatisch verwijderd |
| `MAX_UPLOAD_MB` | `25` | Maximale bestandsgrootte |
| `UPLOADS_PER_HOUR` | `20` | Rate limit per IP |
| `LLM_URL` | leeg | OpenAI-compatibele API voor roasts, bijv. `http://localhost:11434/v1` (Ollama) |
| `LLM_MODEL` | `llama3.1` | Modelnaam voor die API |
| `LLM_API_KEY` | leeg | Alleen nodig als je API er om vraagt |
| `LLM_TIMEOUT_MS` | `90000` | Hoe lang de upload wacht op het model |
| `DEBUG_GAME` | leeg | Zet op `1` voor een spellog in de console |

Zonder `LLM_URL` schrijft de app de roasts met sjablonen op basis van de cijfers. Met een lokaal model worden ze persoonlijker. Als het model niet antwoordt of rare JSON teruggeeft, valt de app automatisch terug op de sjablonen.

## Draaien op je eigen server

Voorbeeld voor een kleine LXC (Debian/Ubuntu) met een Cloudflare Tunnel ervoor:

```bash
# in de container
apt install -y nodejs npm            # of via NodeSource voor een nieuwere versie
useradd -r -m -d /opt/groepsapp-wrapped wrapped
# kopieer het project naar /opt/groepsapp-wrapped, dan:
cd /opt/groepsapp-wrapped && sudo -u wrapped npm ci --omit=dev
cp deploy/groepsapp-wrapped.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now groepsapp-wrapped
```

Pas in de unit-file `UPLOAD_PASSWORD` en eventueel `LLM_URL` aan. Wijs de tunnel naar `http://localhost:3000`. WebSockets (nodig voor de quiz) werken door Cloudflare Tunnel heen zonder extra instellingen.

**Toegang beperken:** het eenvoudigst is `UPLOAD_PASSWORD`. Wil je strenger, zet dan Cloudflare Access alleen op `/` en `/api/upload`. Laat `/play`, `/w/*`, `/host/*` en `/socket.io/` vrij, anders moeten je vrienden eerst inloggen voordat ze kunnen meespelen. De Wrapped-links zijn willekeurige codes (72 bits) en niet te raden, maar iedereen met de link kan de Wrapped zien.

## Privacy

- Het exportbestand wordt verwerkt en daarna weggegooid. De volledige chat wordt **niet** opgeslagen.
- Opgeslagen worden: de statistieken (inclusief namen), de prijzen en roasts, en een selectie berichten voor de quiz. Dat zijn maximaal 60 per persoon, 20 tot 160 tekens, zonder links, e-mailadressen, @-vermeldingen of lange cijferreeksen. De API geeft deze berichten nooit terug; alleen een lopend quizspel gebruikt ze.
- Een eventueel taalmodel krijgt alleen cijfers en namen te zien, nooit berichtinhoud.
- Alles verdwijnt na `RETENTION_DAYS` dagen. De uploader krijgt in zijn browser een geheime token en kan op de laatste slide direct alles verwijderen.
- Spelstatus staat alleen in het geheugen. Een herstart van de server beëindigt lopende spellen.
- Quizberichten komen op een groot scherm. Vraag dus even of iedereen het goed vindt dat de chat erin gaat.

## Hoe het werkt

```
src/parser.js    WhatsApp-export → berichten (iOS + Android, meerregelig, systeemmeldingen)
src/stats.js     berichten → statistieken (tellingen, tijden, emoji, woorden, reeksen)
src/awards.js    prijzen + roasts (sjablonen of lokaal LLM)
src/game.js      "Wie zei het?" via Socket.io (rondes, scores, herverbinden)
src/server.js    Express, SQLite, upload, API, QR-codes
public/          upload-pagina, Wrapped-story, host- en spelerscherm (geen buildstap)
test/            node:test, inclusief een volledig quizspel met meerdere spelers
```

Tests draaien met `npm test`.

## Goed om te weten

- Datums worden gelezen als dag-maand-jaar, tenzij de export het tegendeel bewijst (bijv. 12/25/25).
- De Wrapped toont maximaal 12 personen met elk minstens 5 berichten. Anderen tellen mee in de totalen.
- Reactietijd is de mediane tijd tot iemands antwoord binnen een lopend gesprek (minder dan 6 uur stilte), en telt pas mee vanaf 10 reacties.
- De pagina's gebruiken een strikte Content-Security-Policy: geen inline scripts of stijlen. Houd dat zo als je ze aanpast.
