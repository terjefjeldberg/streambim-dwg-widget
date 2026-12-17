# DWG-widget for StreamBIM

2D-visning av én eller flere DWG-filer sammen i samme modellrom. Widgeten bruker automatisk prosjektet den er aktivert i. Prosjekt-ID og StreamBIM-region hentes fra den aktive vertstilkoblingen.

## Kjør lokalt

Node.js 22 eller nyere anbefales.

```powershell
npm install
npm run dev
```

Åpne http://127.0.0.1:5173 og velg **Koble til StreamBIM**. Lim inn prosjektets StreamBIM-nettadresse når du blir bedt om det. Et eget StreamBIM-vindu bruker innloggingen din. Hold det åpent mens widgeten brukes. Lokale DWG- og DXF-filer kan også legges til uten StreamBIM.

Velg ønskede filer og trykk **Åpne valgte sammen**. Filene legges over hverandre med sine opprinnelige XY-koordinater. Tegninger med ulike koordinatsystemer blir ikke automatisk justert. **Tilpass alle** viser alle synlige filer. Hver fil kan skjules og fjernes separat. Nye valg legges til den eksisterende visningen. Originalfarger kan slås på; ellers brukes én farge per tegning.

## Bygg og drift

### GitHub Pages og StreamBIM-konfigurasjon

GitHub Actions bygger widgeten og publiserer **innholdet i `dist/`** til GitHub Pages. Velg **GitHub Actions** som publiseringskilde i Pages-innstillingene. Publisering direkte fra rotmappen på `main` leverer utviklingskoden og gir et tomt vindu.

Bruk `streambim-widget.config.json` som konfigurasjon. `messageKey` er ikke nødvendig for denne widgeten, siden den bruker StreamBIMs aktive innlogging og ikke en egen OIDC-innlogging.

GitHub Pages kan levere brukergrensesnittet og hente dokumentlisten gjennom StreamBIMs widget-API. DWG-filene må enten være tilgjengelige med CORS fra StreamBIM eller hentes gjennom en filserver. GitHub Pages kjører ikke Node-serveren i dette repositoriet.

### Filserver med Cloudflare Workers

Worker-koden ligger i `cloudflare/worker.mjs`. Den videresender filene som en strøm og bruker ingen database eller fillagring. Den tar bare imot lesekall til validerte StreamBIM-dokumentstier. Ingen StreamBIM-innloggingstoken eller cookies sendes til Workeren. Midlertidige signerte fillenker behandles av Workeren; logging av forespørsler er slått av i konfigurasjonen.

Publiser på en Cloudflare-konto med Workers aktivert:

```powershell
npx wrangler login
npx wrangler deploy --config cloudflare/wrangler.jsonc
```

`WIDGET_ALLOWED_ORIGINS` angir hvilke widget-nettsteder som får hente filer. Standardverdien i konfigurasjonen er `https://terjefjeldberg.github.io`. Den må endres hvis widgeten flyttes.

Når Workeren er publisert, legg **den faktiske Worker-adressen** inn som `fileServer` i widgetens `rootUrl`, for eksempel `https://terjefjeldberg.github.io/streambim-dwg-widget/?fileServer=` etterfulgt av URL-kodet HTTPS-adresse. Alternativt kan GitHub-repositoriets Actions-variabel `VITE_FILE_SERVER` settes til Worker-adressen, og widgeten bygges på nytt. Ikke legg tokens i konfigurasjonen.

### Alternativ: Node-server

```powershell
npm run build
npm start
```

Serveren leverer `dist/` på port 4173. Sett `PORT` og eventuelt `HOST` i driftsmiljøet. Legg HTTPS og eventuell organisasjonsinnlogging foran serveren ved publisering. Hele `dist/`, `server/`, `src/project-context.mjs`, `package.json` og låsefilen skal leveres sammen. Ikke bruk bare statisk hosting: serveren trengs for nedlasting av signerte StreamBIM-filer uten CORS-problemer.

Den ferdige HTTPS-adressen må registreres/godkjennes som widget i StreamBIM og aktiveres i ønskede prosjekter. Samme widget-adresse kan gjenbrukes i flere prosjekter. Inne i StreamBIM kobler widgeten seg automatisk til foreldrevinduet med det offisielle `streambim-widget-api`. Brukeren må ha lesetilgang til dokumentene. Koden endrer ikke prosjektets dokumenter eller innstillinger.

## Integrasjon og personvern

- Dokumentlisten hentes sidevis fra `/project-{aktiv-prosjekt-ID}/api/v1/v2/documents`, også fra undermapper. DWG-filene filtreres lokalt, og slettede dokumenter utelates.
- Ny midlertidig nedlastingslenke hentes ved åpning. Filer hentes gjennom en server med validert StreamBIM-region, aktiv prosjekt-ID og begrenset dokumentsti. Ingen innloggingstoken eller nettleser-cookies sendes til denne serveren. Filene strømmes og lagres ikke på disk av serveren.
- CAD-tolkning skjer i nettleseren med LibreDWG WebAssembly. Tegninger sendes ikke til CAD-tjenester. Fonter kan hentes fra MLightCADs offentlige fontsamling, og UI-fonter fra Google Fonts. For isolert drift kan fontene leveres lokalt.
- Serverens filrute krever gyldige signerte nedlastingslenker fra StreamBIM. Den avviser andre domener, prosjektstier som ikke samsvarer med valgt prosjekt, og andre API-endepunkter. Den er ikke en generell proxy. Ikke logg query-strengen: den kan inneholde midlertidige nedlastingstokener.

## Viewer og begrensninger

[MLightCAD](https://github.com/mlightcad/cad-viewer) brukes sammen med [LibreDWG-konverteren](https://github.com/mlightcad/libredwg-converter). LibreDWG er GPL-3.0-or-later; pakken er derfor merket GPL-3.0-or-later. Bevar tredjepartslisenser og gjør tilsvarende kildekode tilgjengelig ved distribusjon. Se `THIRD_PARTY_NOTICES.md`.

Hver fil tolkes fullt som et eget skrivebeskyttet dokument. Vi samler ferdig konvertert modellgeometri i én visningsscene for å unngå at viewerens enklere overlay-funksjon utelater INSERT-blokker og mål. Kildedokumentene beholdes i minnet gjennom nettleserøkten, også når de fjernes fra visningen, slik at delte grafikkressurser ikke frigis for tidlig. Fjernede filer gjenbrukes ved ny åpning. Last siden på nytt for å frigjøre hele tegningsbufferen. Dette gir høyere minnebruk ved mange store filer. Samvisningen bruker versjonsbundne THREE-scenegrensesnitt og må testes ved oppgradering av MLightCAD.

Kun modellrommet vises i samvisningen. Eksterne DWG-underlag hentes automatisk fra den tilgjengelige prosjektlisten ved filnavn; treff i samme mappe foretrekkes. Innsettingens flytting, rotasjon og skalering beholdes. Sirkelreferanser og svært dype referansekjeder stoppes, og manglende eller tvetydige underlag gir melding. Filer uten synlig modellgeometri registreres ikke som vellykket åpnet. Manglende SHX-fonter, proxyobjekter, papirark og enkelte DWG-entiteter kan fortsatt kreve ekstra støtte. Identiske filnavn i ulike mapper holdes adskilt gjennom dokument-ID. Originale DWG-enheter og koordinater beholdes uten automatisk enhetskonvertering eller georeferering.

## Kontroller

```powershell
npm test
npm run build
```

Testene dekker prosjektvalg på tvers av prosjekter og regioner, sidevis innhenting, duplikater, slettede filer, DWG-filtrering og nedlastingslenker. Visuell kontroll med reelle prosjektfiler skal gjentas ved vieweroppgraderinger.

## PDF-verktøy

Fanen **PDF-verktøy** bruker samme prosjektforbindelse og filserver som DWG. Den henter PDF-er fra Documents og bygger mappetreet fra prosjektets `folders`-ressurs, inkludert tomme mapper. Klikk et filnavn for å åpne; søket finner både filer og mapper. Lokale PDF-er kan åpnes uten tilkobling.

- **Visning:** flere sider, zoom, tilpass side og dra for å panorere. Ctrl/rull zoomer. PDF-motoren lastes først når PDF-fanen åpnes. PDF.js-worker, fonter, CMaps og WASM leveres fra samme widgetadresse.
- **Måling:** klikk to punkter med kjent avstand og oppgi lengden i meter, centimeter eller millimeter. Kalibreringen gjelder én side. Lengde og polygonareal bruker sidekoordinater og påvirkes ikke av zoom. Arealfelt fullføres med knappen **Fullfør felt**, Enter, dobbeltklikk eller ved å klikke startpunktet. Beregningene forutsetter samme målestokk i begge retninger på den aktuelle siden; ark med flere målestokker må behandles deretter.
- **Markeringer:** frihånd, markering, pil, rektangel, ellipse, tekst og transparente polygonfelt. Farge og strektykkelse kan endres på valgt markering. Velg-verktøyet flytter markeringer; dobbeltklikk tekst for å redigere. Markeringslisten navigerer mellom sider. Angre/gjør om og sletting er tilgjengelig.
- **Utkast:** IndexedDB lagrer markeringer og sidekalibrering i denne nettleseren, adskilt per StreamBIM-region, prosjekt, dokument, revisjon og PDF-fingeravtrykk. Original-PDF-en lagres ikke i IndexedDB. Statuslinjen varsler hvis nettleseren avviser lagringen. Utkast er ikke delt mellom brukere/enheter.
- **PDF:** Last ned eller lagre en ny PDF i valgt Documents-mappe. Originaldokumentet overskrives ikke. Originalens vektortegning beholdes; markeringene legges som et transparent bildelag (opptil 3× sideoppløsning, begrenset til 24 megapiksler). Filen inneholder original-PDF og markeringer som vedlegg for videre redigering i widgeten. Dette øker filstørrelsen. Andre PDF-visere viser markeringene, men redigerer ikke widgetens markeringer separat.
- **Capture:** Dra et utsnitt, eller klikk for hele siden. Forhåndsvisningen inkluderer markeringer og mål. Bildet kan lastes ned som PNG eller brukes til en ny Capture i prosjektets offentlige kanal. Brukeren velger bygg og status og skriver tittel/beskrivelse. Et utkast opprettes, bildet legges ved, og Capture publiseres. Ved feil beholdes mottatt Capture-ID for gjenforsøk mens dialogen er åpen. Capture er knyttet til kildedokument og sidenummer gjennom beskrivelsen; ingen 3D-posisjon blir gjettet.

### Skrivetilgang og integrasjon

Documents-lagring og Capture bruker autentiserte `makeApiRequest`-kall gjennom den aktive StreamBIM-verten. Opplastingsbilletter opprettes i `/v2/upload-tickets`; bytes sendes med PUT til billettens signerte lagringsadresse uten innloggingscookies. Siste steg oppretter dokumentet eller Capture-vedlegget. Dette krever brukerens relevante skrivetilgang og at fillageret tillater PUT fra widgetens opprinnelse (CORS). Filserveren for nedlasting er fortsatt skrivebeskyttet.

Ressurser: `folders`, `documents`, `upload-tickets`, `buildings`, `topic-statuses`, `topics` og `attachments`. Capture publiseres med PATCH til det opprettede utkastet. Lagring vises som vellykket først når API-et bekrefter resultatet. Ved feil tilbys fortsatt lokal nedlasting.

API-formene er kontrollert mot [n8n StreamBIM-integrasjonens implementasjon](https://github.com/byggstyrning/n8n-nodes-streambim), særlig `streamBimUploadTicket.ts`, `topic.ts` og `attachment.ts`, og widgetens eksisterende dokumentintegrasjon. De nye skriveoperasjonene er testet med mock av nettverk/API, men ikke mot et autentisert StreamBIM-prosjekt i utviklingsmiljøet. Verifiser mappevalg, CORS, rettigheter, Capture-status og publisering i testprosjekt før bred bruk.

PDF-flyten er kontrollert i nettleser med tre sider, inkludert rotasjon og beskåret side: åpning, kalibrering, lengde/areal, norske tekster, PDF-eksport, redigerbar gjenåpning og PNG-capture. Automatisk kontroll av eksport bekrefter plasseringen av markering på rotert side.

### Automatisk vektorgeometri og snapping (1.2)

Hver PDF-side analyseres ved første åpning. Eksisterende PDF-stier leses før PDF.js gjør dem om til interne Path2D-objekter. Linjer, rektangler og kurver transformeres til samme sidekoordinater som markeringene, inkludert roterte sider, CropBox, grafikkstakk, form-XObjects og klipping. Vanlige PDF-tekstoperasjoner behandles ikke som egne tegningslinjer. Kurver tilnærmes med korte segmenter med inntil ca. 0,15 PDF-punkts avvik. Valgfrie PDF-lag følger standard synlighet. PDF.js-versjonen er låst fordi det pakkede stiformatet er versjonsavhengig.

**Snapp til tegningen** er slått på fra start. Lengde, areal, kalibrering, pil, rektangel, ellipse og fargefelt kan feste seg til endepunkter, midtpunkter, lokale linjekryss og nærmeste punkt på linje/kurve. Snappetoleransen er 10 skjermpiksler og følger zoom. En markør og etikett viser treffet. Hold Alt eller slå av avkryssingen for fri plassering. **Vis linjer** viser de gjenkjente linjene oppå originaltegningen; dette endrer ikke PDF-filen.

Sider uten PDF-stier, og sider der et bilde dekker mer enn 45 % av arket, får i tillegg automatisk bildegjenkjenning. Et bilde på inntil 1400 piksler langs lengste side analyseres i en egen worker: terskling, fortynning til linjeskjelett og forenklede polylinjer. Dette er omtrentlig vektorisering, ikke gjenoppretting av originale CAD-objekter. Tekstkonturer kan også bli gjenkjent som linjer. Skannede og blandede sider merkes tydelig med gule bildelinjer og omtrentlige mål. Eksisterende PDF-geometri prioriteres foran bildelinjer. Nye mål på skannede og blandede sider merkes også med ≈ i markeringene, PDF-eksporten og capture-bildene. Målestokk må fortsatt kalibreres per side, og skannede mål kontrolleres mot målsettingen i tegningen.

Bilder med tett mørkt innhold avvises som usikre. En analyse begrenses til 90 000 PDF-segmenter og 24 000 bildesegmenter. Bildeanalysen har tidsgrense og avbrytes ved dokument-/sidebytte; frie mål og markeringer forblir tilgjengelige. Resultatene gjenbrukes ved zoom og når siden åpnes igjen i samme dokumentøkt. Geometriindeksen er bare i nettleserminnet, og dokumentet sendes ikke til en vektoriseringstjeneste.

Lagring og Capture fungerer som før. Den opprinnelige PDF-en bevares, mens målepunktene som lagres, bruker koordinatene man snappet til. Avledede bildelinjer blir ikke en ny CAD-fil ved PDF-eksport.

Tester dekker ekte PDF-path-ekstraksjon, 0/90/180/270 graders rotasjon, beskjæring, nestede transformasjoner, klipping, kurver, treffgrenser, linjekryss og bildebasert linjegjenkjenning. Nettleserkontroll dekker synlig endepunktsmarkør, kalibrering, snappet lengdemåling, skannet PDF og blandet PDF.
