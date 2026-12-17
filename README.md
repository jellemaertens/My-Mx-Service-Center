# BOSS Service: machines & werkbonnen in één app

**Online (GitHub Pages):** https://jellemaertens.github.io/My-Mx-Service-Center/. Elke wijziging in deze repo staat daar binnen een minuut. De gegevens blijven in je eigen browser (IndexedDB) en in de gedeelde mappen; in deze repo staat alleen de app zelf.

Een nieuwe, losstaande app die de **Shakerregistratie (Machine database)** en de **Werkbonnen-app** samenbrengt. De twee bestaande apps zijn niet aangepast. Deze app is er ook niet mee verbonden: ze heeft een eigen opslag (IndexedDB-database `boss-service`), praat niet met SharePoint, OneDrive of Supabase, en deelt geen code of bestanden met de originelen.

## Kan het samen? Ja, en het past goed

| | Shakerregistratie | Werkbonnen-app |
|---|---|---|
| Doel | Welke machines staan bij welke klant, in welke staat? | Een interventie bij de klant vastleggen, laten tekenen, factureren |
| Klanten | Klantenlijst (CSV) gegroepeerd per winkel | Klantenlijst (zelfde ERP-bron) |
| Machines | Merk, type, serienummer, bouwjaar, cycli, staat (algemeen, klemplaat, nozzels, borstel), opmerking, foto's | Model, fabrikant, soort, serienummer |
| Foto's | Per machine | Per werkbon |
| Opslag | Gesynchroniseerde SharePoint-map | Toestel + SharePoint-map (+ Supabase, uitgeschakeld) |

De kern is **dezelfde**: klanten met machines, herkenbaar aan een serienummer. De Shakerregistratie weet *hoe* een machine eraan toe is. De Werkbonnen-app weet *wat er aan gedaan is*. Samen geven ze per machine de volledige levensloop. In de echte gegevens bleek dat ook: van de 85 shakerregistraties werden er 69 automatisch herkend als een machine die al in de werkbon-klantenlijst stond (zelfde klant, zelfde serienummer of type).

### Wat je erbij wint door ze samen te brengen

- **Staat van de machine op de werkbon (stap 3).** Tijdens het bezoek duidt de monteur de staat aan (algemeen, klemplaat of nozzels/borstel, tellerstand). Bij het afronden komt die automatisch in de machinedatabase. Een aparte registratie is dan niet meer nodig.
- **Historiek per machine**: elke registratie en elke werkbon, met wat er veranderde (bv. klemplaat *slecht* → *redelijk*).
- **Machinefiche (PDF)**: gegevens, huidige staat, historiek en foto's op één blad.
- **"Aandacht nodig" op het overzicht**: machines in matige of slechte staat en openstaande werkbonnen, samen op één scherm.
- **Eén klantenlijst, één machinelijst, één plek voor foto's.**
- **Heropenen of verwijderen** van een werkbon zet de staat van de machine terug.

## Zo is de app opgebouwd

Bovenaan staat één menu: **Overzicht** · **Klanten** · **Werkbonnen** · **Machines** · **Dispenser Insights**. Onder **☰** vind je Onderdelen, Instellingen en "Van monteur wisselen". Rechtsboven staat de status van de gedeelde mappen.

**Klanten zoeken: de snelzoeker in de bovenbalk.** Er is geen vaste klantenkolom meer, zodat de klant, Klant info en Dispenser Insights de volle breedte krijgen.
- **Openen:** het zoekveld staat op elk scherm. Je springt erin met **Ctrl+K** (Mac: Cmd+K) of **/**.
- **Zoeken:** op naam, gemeente, postcode, klantnummer, adres en klantgroep (alle woorden moeten voorkomen). Vanaf 4 tekens zoekt het ook op serienummer: dan opent het resultaat de machine.
- **Bedienen:** de resultaten tonen meteen de badges. Met ↑/↓ kies je, Enter opent, Esc sluit. Enter zonder resultaat opent *Klanten*, gefilterd op wat je typte.
- **Recent:** in een leeg zoekveld zie je de recent geopende klanten. Bij een klant staat naast *← Klanten* een regel *Recent:* om snel te wisselen. Dit wordt per toestel bewaard.

**Klanten (tabel).** Het tabblad *Klanten* toont alle klanten in een tabel met naam (groep, klantnummer), gemeente, onderhoud van dit jaar (als het klantenbestand gekoppeld is), laatste bezoek en signalen.
- **Sorteren:** klik op een kolomkop.
- **Filteren:** typ in het filterveld, of kies een snelfilter (*To-do*, *Aandacht nodig*, *Open werkbon*, *Dispenser-alarm*).
- **Badges:**
  - ⚠ foutmelding in de Driverdatabase;
  - ⚙ rode punten;
  - ! een machine in matige of slechte staat;
  - 📋 open to-do's;
  - 🧾 een werkbon in concept;
  - het aantal machines.

**Overzicht (startscherm)** toont de **opvolging** (`js/opvolging.js`):
- **Foutmeldingen in de Driverdatabase** (met ✓ gelezen), zoals hieronder beschreven.
- **Onderhoud <jaar>**, uit het klantenbestand (kolommen *OH <jaar>*, *Status*, *Servicecontract*). Het toont hoeveel actieve klanten dit jaar al onderhoud kregen (bv. 111 van 128, 87%) en hoeveel er nog te doen zijn. Ook het aantal waarbij het vorige onderhoud langer dan een jaar geleden is, het nodige tempo tot eind december, en per maand hoeveel onderhouden er gebeurden. Elke site telt één keer, ook als er twee klanten in BOSS bij horen (M1/M2).
- **Onderhoud te doen:** een actieve klant (Status *Actief*) zonder iets in *OH <dit jaar>* staat als **te doen**, met of zonder servicecontract. *gn onderhoud …* telt als geen onderhoud nodig.
- **Klanten**: klanten die in Excel niet *Actief* zijn (non-actief, gestopt …), worden in de klantenlijst verborgen. Bovenaan staat hoeveel er verborgen zijn, met een knop *tonen* / *verbergen*. Via het zoekveld bovenaan blijven ze te vinden.
- **Opvolging: per klant de volgende stap.** Een werklijst met per klant: onderhoud van dit jaar (gedaan op … / te doen, met de vorige datum), laatste bezoek (de nieuwste werkbon of onderhoudsdatum) en de acties. Elke actie is een knop naar de juiste plek:
  - **nu** (rood): een foutmelding E51/4410 van de dispenser, een machine in slechte staat;
  - **binnenkort** (oranje): rode punten van de dispenser (bv. piston voorbij het vervangpunt), een machine in matige staat, een werkbon in concept, minstens 2 storingen (storing, software, klantmelding, onderdeel) in de laatste 14 dagen; één storing in de laatste 14 dagen staat als *plannen* (blauw). Oudere storingen telt het overzicht niet mee, onderhoud dat langer dan een jaar geleden is;
  - **plannen** (blauw): onderhoud van dit jaar nog te doen;
  - **ter info** (grijs): de dispenser stuurde al meer dan 14 dagen geen back-up, of geen bezoek in meer dan een jaar.
- **Opbouw van het overzicht:**
  - **Tegels:** *Dispenser-fouten*, *Piston binnenkort*, *Blijft liggen*, *Geen back-up* en *To-do's*. Rood of oranje als er iets is. Een klik op een tegel filtert de kaart en de lijst; nog een klik toont weer alles.
  - **Kaart en werklijst naast elkaar:** links een kaart (OpenStreetMap) met per klant een pin in de kleur van het dringendste punt (rood nu, oranje binnenkort, blauw plannen, grijs ter info, groen niets te doen). Een klik op een pin toont de acties met een link naar de klant. Met de muis over een klant in de lijst gaat zijn pin open. Rechts een compacte lijst: per klant een bolletje, de gemeente, het onderhoud en het laatste bezoek op één regel, en korte labels (de volledige uitleg staat in de tooltip).
  - **Helemaal bovenaan:** het vak *Onderhoud <jaar>* (gedaan, nog te doen, nodig tempo en het onderhoud per maand); daaronder de tegels, de kaart en de lijst.
- **Coördinaten:** elk adres wordt één keer omgezet in coördinaten via OpenStreetMap (Nominatim, maximaal één adres per seconde). Dat gebeurt op het eerste gekoppelde toestel dat het overzicht opent, op de achtergrond (voor ±145 klanten enkele minuten). De coördinaten worden bij de klant bewaard (veld `geo`) en gedeeld via de machinemap. Een gewijzigd adres wordt opnieuw opgezocht. Lukt het adres niet, dan wordt het opnieuw geprobeerd zonder wat na het huisnummer staat (bv. *bus 3*), en anders wordt de gemeente gebruikt. Daarvoor gaat het adres van de winkel naar OpenStreetMap; zonder internet blijft de kaart leeg en werkt de lijst gewoon.
- Tabbladen filteren de werklijst:
  - *Alles met een actie*, *To-do's*;
  - **Blijft liggen (> 14 d):** to-do's die te laat zijn of al meer dan 14 dagen open staan zonder planning, en werkbonnen die al meer dan 14 dagen in concept staan;
  - *Onderhoud te doen* (oudste vorige onderhoud eerst). Daarboven staan de klanten **per regio** (Belgische provincie uit de postcode, Nederland, of het land), met per regio een knop **Route ↗**: een route in Google Maps langs de winkels (maximaal 10 per route, anders Route 1, 2 …);
  - **Piston binnenkort:** dispensers waarvan de volgende piston binnen 60 dagen aan vervanging toe is, of al voorbij het vervangpunt (rood bij 14 dagen of minder);
  - **Geen back-up:** dispensers die al meer dan 14 dagen geen back-up naar de Driverdatabase-share stuurden (rood na 60 dagen);
  - *Dispenser-fouten* (foutmeldingen en rode punten), *Storingen (14 d)*, *Open werkbonnen*.
- De **staat van shakers en mengers** (uit de Shakerregistratie, bv. klemplaat of algemene staat matig/slecht) telt op het overzicht niet mee: niet in de lijst, niet voor de kleur van de pinnen op de kaart, en er is geen filter *Machines* meer. Bij de machine zelf en in de klantenlijst blijft de staat zichtbaar.
- Gestopte klanten (Status in Excel) krijgen geen onderhouds- of bezoekactie.
- Op een telefoon staan het onderhoud en de eerste 5 rijen van de werklijst boven de klantenlijst (*Alle … tonen* voor de rest).

**Een klant** toont bovenaan zijn gegevens, het aantal machines en werkbonnen en het laatste bezoek. Daar zitten ook de knoppen **＋ Werkbon**, **＋ Incident** en **⋯** (bewerken, machine registreren, verwijderen). Daaronder staan de tabbladen, met **Klant info** als eerste (dat tabblad opent als je een klant kiest):

| Tabblad | Inhoud |
|---|---|
| **Machines** | De geregistreerde machines met foto, staat, Driverdatabase-label en het laatste incident; **＋ Machine registreren** |
| **Werkbonnen** | Alle werkbonnen van de klant |
| **Tijdlijn & to-do's** | De open to-do's en de historiek van alle machines van de klant, te filteren per machine; **＋ Incident toevoegen**, **＋ To-do** |
| **Klant info** | De rij van de klant uit *Opvolging onderhoud MYMX.xlsx* (zie hieronder): raadplegen en aanpassen |
| **⚙ Dispenser Insights** | De volledige analyse van de Driverdatabase van deze winkel (kanalen, Autodrive 2, colorants, fouten, verbruik…). Ze opent meteen: alleen de back-up van deze winkel wordt gelezen, zonder eerst de hele share te overlopen of de andere winkels te scannen. De analyse gebruikt de volle breedte en het kader is zo hoog als de inhoud, dus er is geen schuifbalk binnen het kader: je scrolt gewoon de pagina. Bij meerdere dispensers kies je er een. Nog niet gekoppeld? Dan stelt de app back-ups voor met de naam van de klant. |

**Een machine** heeft drie tabbladen:
- **Overzicht**: gegevens, staat, foto's, de Driverdatabase-kaart en het laatste op de tijdlijn.
- **Tijdlijn**.
- **⚙ Dispenser Insights** (bij dispensers).

**De tijdlijn: historiek per machine.** Met **＋ Incident** zet je iets op een datum naar keuze, met een soort (storing, onderhoud, onderdeel vervangen, inspectie, klantmelding, installatie/verhuis, opmerking), een korte omschrijving en details. Je kunt het incident aan een werkbon koppelen, of met **→ Werkbon maken** meteen een werkbon maken met de melding en details al ingevuld. Ook dit komt vanzelf op de tijdlijn:
- werkbonnen, met de staat die erop aangeduid werd;
- registraties van de staat, ook uit de Shakerregistratie;
- piston- en piston & tube-vervangingen die de dispenser zelf in de Driverdatabase bijhoudt. Die worden na het inlezen bij de dispenser zelf bewaard (veld `driverVervangingen`, gedeeld via de map *machines*). Ze blijven dus op de tijdlijn staan, ook als Dispenser Insights nog niet geladen of gescand is, en collega's zien ze ook. Een volgende scan voegt alleen meldingen toe die er nog niet waren (zelfde tijdstip, kanaal en soort), dus zonder dubbels. Een kortere scanperiode verwijdert er ook geen. Vervangingen die vóór deze versie al ingelezen waren, worden bij het opstarten één keer overgenomen.

**Externe werkbonnen (bv. Eskens).** De werkbonnen van een externe servicepartner staan mee bij *Werkbonnen* en op de tijdlijn; hun facturen worden als document bij de werkbon bewaard.
- **Inlezen:** sleep de mail van de partner uit Outlook in het kader **📥 Sleep hier de mail of de documenten …**. Dat kader staat altijd bovenaan de pagina *Werkbonnen* en het tabblad *Werkbonnen* van een klant, ook als er al werkbonnen zijn; klik erop om bestanden te kiezen. Slepen kan ook elders op die pagina's, of op een to-do met *Wie = Eskens Service*. Je kunt ook **＋ Externe werkbon** (of **🛠️ Werkbon Eskens Service** bij de to-do) kiezen en de .msg, .eml of losse documenten (PDF, Excel) selecteren.
- **De originele mail en bonnen blijven ongewijzigd bewaard:** de mail zelf en de bijlagen, bv. `00012345 Klant X.pdf`, `00012345 kosten.xlsx` en `00012345 checklist.xlsx`. Afbeeldingen uit de handtekening worden overgeslagen. Je opent ze met **Openen**, en met **📎 Document toevoegen** of door te slepen komen er later nog documenten bij.
- **BOSS vult zelf in en jij bevestigt:**
  - de partner, aan het afzenderadres (eskens.com → Eskens; de partners zijn de vaste ontvangers in `mailOntvangers`);
  - de bezoekdatum, uit het onderwerp ("Bezoek Klant X 07-12-2026");
  - de klant, aan de naam in het onderwerp of in de kostenlijst;
  - het werkbonnummer, uit de bestandsnaam van de bijlage;
  - het ordernummer, de kostenregels en het totaal, uit de kostenlijst;
  - een open to-do voor die partner bij die klant, om te koppelen (die to-do is dan afgehandeld).
- **Het servicerapport (PDF) wordt gelezen:** de velden (monteur, bezocht op, starttijd, werktijd, aanleiding, machine, serienummer, serviceorder), de regels onder **Bevindingen** en **Werkzaamheden**, en de gebruikte materialen (artikelnummer, omschrijving, aantal). Op de detailpagina staan ze in het blok *Servicerapport*. Zonder kostenlijst staat dat blok bovenaan, met daaronder *Gebruikte materialen*; met kostenlijst staan eerst de *Kosten*. Een externe werkbon die al vroeger werd ingelezen, krijgt het rapport bij het openen.
  - Zowel het huidige formaat (velden met dubbelpunt) als het oudere formaat (bv. *Serviceorder nummer*, *Bezoek datum*, *Configuratie:*, een werkregel met start, einde en uren) wordt gelezen. In de materialentabel tellen alleen rijen met een artikelcode en een aantal; werkzaamheden stoppen bij de handtekening en de voettekst van de partner. Een kostenlijst in Excel mag twee indelingen hebben: *Item | Description | Date | Qty | Amount* vanaf kolom A, of de oudere *Artikel | Omschrijving* vanaf kolom B met het aantal in D en het bedrag in E (ordernummer uit *Order: …* bovenaan, totaal op de laatste regel). Een kostenlijst als PDF wordt ook gelezen: *Item Description Date Qty Amount*, of een rapport met een kolom *Bedrag* (bv. *PrintActivity.pdf*, formaat 2022, met *Probleem / Diagnose / Oplossing*, of zonder kopjes: dan is de vrije tekst onder de tabel de uitgevoerde werkzaamheden). Tekstregels in de tabel zonder aantal of bedrag tellen niet als kostenregel. Externe werkbonnen die met een oudere versie van de lezer werden ingelezen, worden bij het openen één keer opnieuw gelezen (ook de kostenlijst; onderdelen die je zelf uit de onderdelenlijst toevoegde blijven staan).
  - Het serienummer uit het rapport stelt de machine voor (dezelfde dispenser in BOSS), en zo nodig ook de klant. De bezoekdatum en het werkbonnummer komen ook uit het rapport als het onderwerp ze niet heeft.
  - Zonder kostenlijst worden de gebruikte materialen uit het rapport de regels, **zonder kost**: de partner vermeldde geen prijs. Dan staan er alleen code, omschrijving en aantal, zonder kost, totaal of prijs uit de onderdelenlijst. Bij een kostenlijst telt een regel zonder bedrag ook niet mee; daar staat de prijs uit de onderdelenlijst er alleen ter vergelijking.
  - In de lijsten en op de tijdlijn staan de bevindingen, de eerste werkzaamheden, de monteur en de werktijd.
- **Kosten: de kostenlijst van de partner gaat voor.** De bedragen komen uit hun kostenlijst (bv. `00012345 kosten.xlsx`), ook € 0 (bv. werkuren onder contract), en het totaal is hun *Total*. Elke regel wordt op artikelnummer gekoppeld aan de onderdelenlijst (`FF/1234567SP` vindt ook `1234567SP`). Die prijs staat er alleen ter vergelijking naast.
  - Een regel die niet in de kostenlijst staat, zet je met **＋ Regel uit de onderdelenlijst**. Die krijgt de prijs uit de onderdelenlijst en een *.
  - Voeg je later de kostenlijst van de partner toe als document, dan vervangt die de kostenregels.
- **Waar je ze ziet:**
  - in *Werkbonnen*, met de filter *Extern (partner)*;
  - op het tabblad *Werkbonnen* van de klant;
  - op de tijdlijn: *🛠️ Werkbon Eskens 00012345* met de werkzaamheden en het totaal.
- **Factuur:** een factuurmail van de partner sleep je op dezelfde manier binnen. BOSS herkent ze als factuur, stelt de werkbon voor (op order- of werkbonnummer) en bewaart de factuur als document bij die werkbon.
- **Delen:** externe werkbonnen staan in de werkbonnenmap (`BOSS Service/extern/`), de documenten in `BOSS Service/fotos/` met hun eigen extensie. Ze gaan niet naar de Werkbonnen-app.

**Mail bij een incident.** Bijvoorbeeld als een klant iets telefonisch meldt: je registreert het incident en mailt de klant vanuit het incident.
- **✉️ Mail** (bij het incident op de tijdlijn en in de kaart *Open to-do's*) vraagt eerst **naar wie**: de klant (zijn e-mailadres uit de klantgegevens) of **Eskens Service** (service@eskens.com). Daarna opent je standaard mailprogramma (Outlook) met een nieuwe mail:
  - aan de gekozen ontvanger. Naar Eskens Service staan ook de klant (naam, nummer), het adres en het telefoonnummer in de tekst;
  - met onderwerp `[INC-jjmmdd-xxxx] <incident> — <klant>`;
  - met een korte samenvatting: wat, machine, datum, referentie, details en de geplande opvolging. Er staat geen afsluiting of handtekening in, want Outlook voegt zijn eigen handtekening toe.
- Op de tijdlijn komt één regel *✉️ Mail gestart aan <ontvanger(s)> · INC-… · 🔍 Zoek in Outlook*, ook als je meerdere keren een mail startte (de tijdstippen staan in de tooltip). **🔍 Zoek in Outlook** kopieert de referentie: plak ze in het zoekveld van Outlook om de verzonden mail en de antwoorden te vinden. Een browser kan Outlook niet uitlezen, dus de regel is geen bewijs dat de mail echt verzonden werd.
- **De verzonden mail koppelen:** sleep de mail uit Outlook (*Verzonden items*) op het incident of op de to-do, of kies **📎 Mail koppelen** en een `.msg`- of `.eml`-bestand. BOSS leest onderwerp, ontvanger en datum. **✓ ref** betekent dat het onderwerp de referentie van dit incident bevat. Een antwoord van de klant koppel je op dezelfde manier.
- **Bewaren en openen:** de mail wordt als bijlage bij het incident bewaard. In de gedeelde map Machines staat ze als `BOSS Service/fotos/<id>.msg`, zodat collega's ze ook zien. Met **Openen** opent ze in Outlook; met ✕ koppel je ze los (in Outlook blijft ze staan).
- Andere vaste ontvangers dan Eskens Service staan in de instelling `mailOntvangers` (`js/app.js`, lijst van naam + e-mail).
- **De referentie** staat onder elk incident. Zoek ze in Outlook om alle mails over dat incident te vinden.
- **Lukt slepen niet** (bv. in de nieuwe Outlook)? Sla de mail op als bestand, of sleep ze eerst naar het bureaublad, en kies ze dan met **📎 Mail koppelen**.

**To-do's: van incident naar interventie en werkbon.** Een incident, bij een machine of algemeen bij de klant, kan een **to-do** krijgen: er moet nog iets gebeuren.
- **Aanmaken:** met **＋ To-do** bovenaan de klant, of in het tabblad *Tijdlijn & to-do's*. Je kunt ook bij **＋ Incident** het vakje *Er moet nog iets gebeuren* aanvinken.
- **Inhoud:** de actie (🚐 interventie ter plaatse, 📞 klant terugbellen, 🖥️ op afstand oplossen, 📦 onderdeel bestellen, 📝 andere), wat er moet gebeuren, wie het doet (een monteur, of extern: **Eskens Service**) en wanneer het gepland is.
- **Status:**
  - *Open*: nog niet gepland.
  - *Gepland*: met een datum.
  - *Te laat*: de geplande datum is voorbij.
  - *Werkbon in opmaak*: er is een gekoppelde werkbon in concept.
  - *Afgehandeld*: de gekoppelde werkbon is afgerond, of je koos **✓ Afhandelen**, bijvoorbeeld als het telefonisch opgelost werd.
- **→ Werkbon maken** maakt een werkbon voor de klant en de machine. De melding is ingevuld (incident + wat er moet gebeuren), net als de bevindingen. De datum is de geplande datum als die in de toekomst ligt, en het type wordt *Storing* of *Interventie*. **Koppel aan werkbon** koppelt een bestaande werkbon of ontkoppelt hem. In de werkbon staat bij *Uitgevoerde werken* bij welk incident of welke to-do hij hoort.
- **Waar je ze ziet:**
  - een kaart *Open to-do's* bovenaan het tabblad *Tijdlijn & to-do's* van de klant en van de machine;
  - een balk boven de tabbladen van de klant, en de 📋-teller op het tabblad;
  - een 📋-badge bij de klant in de lijst (rood als er een te laat is) en de filter *To-do*;
  - op het startscherm het tabblad *To-do's* in de werklijst: te laat = nu, open of binnen 7 dagen gepland = binnenkort, later = plannen.

**Punten verwijderen.** Elk punt op de tijdlijn heeft een knop **Verwijderen**:
- Een **incident** wordt echt verwijderd (je krijgt eerst een vraag ter bevestiging).
- Een **werkbon**, een **registratie van de staat** of een **vervanging uit de Driverdatabase** wordt alleen van de tijdlijn gehaald. De werkbon blijft bij Werkbonnen, de staat van de machine verandert niet, en in de Driverdatabase verandert niets. Zo'n punt blijft ook weg na een nieuwe scan.

Onderaan de tijdlijn staat hoeveel punten er van de tijdlijn gehaald zijn, met **Terugzetten** om ze terug te tonen.

Incidenten en verborgen punten worden gedeeld via de machinemap, zodat collega's dezelfde historiek zien.

**Klant info: het klantenbestand van Servicebeheer.** Het tabblad *Klant info* toont de rij van de klant uit **Opvolging onderhoud MYMX.xlsx**, werkblad *Onderhouden* (SharePoint › Diensten › General › MyMx › Servicebeheer › Onderhouden MY-MX). De velden staan per onderwerp: contact, onderhouden per jaar (de laatste 4 jaar; oudere jaren via *Oudere jaren tonen*), contract, MY-MX (serienummer, type, firmware, Innovatint, licenties, installatie, Pomp W1W), vervangingen en overige. Het vak *Schudders* wordt niet getoond (lijst `VERBORGEN_GROEPEN`). De kolommen *Aankoop nieuwe machine ?*, *SC … GF ?* (elk jaartal), *Service contract ontvangen?*, *Service*, *Gerekend 2014*, *Herhaalbezoek 2014*, *Licentie nr. innovatint M2* en *Vorig contr. schudder* worden niet getoond (ze blijven wel in het bestand); extra kolommen verbergen kan in `js/klantinfo.js` (lijst `VERBORGEN_NAMEN`).

De vakken staan in twee kolommen: links *Contact*, *MY-MX* en *Vervangingen*; rechts een **kaart (Google Maps) met een pin op het adres** van de winkel (Adres, Postcode en Plaats uit de Excel-rij, anders het adres van de klant in BOSS), met een link *Openen in Google Maps*. Daarvoor stuurt de app het adres naar Google Maps; zonder internet blijft de kaart leeg. Onder de kaart staan *Onderhouden*, *Contract* en eventuele overige vakken.

Onderaan het vak *MY-MX* staan ook de gegevens van het werkblad **Login PC's** (bv. *Pin* en *Wachtwoord*, gemarkeerd met *(Login PC)*), maar alleen de velden die voor die winkel ingevuld zijn. Staat er niets, dan verschijnen ze niet. Pin en wachtwoord blijven verborgen (••••••••) tot je erop klikt; nog eens klikken verbergt ze weer. Deze gegevens worden alleen gelezen: aanpassen doe je in Excel. De winkel wordt woord per woord gekoppeld aan de rij in *Onderhouden*, omdat de namen in beide werkbladen anders geschreven zijn (bv. *Colora Charleroi* ↔ *Colora Gozée ( Charleroi)*, *Sint Pieters Leeuw* ↔ *St-Pieters-Leeuw*). Een winkel zonder M1/M2 geldt voor alle machines van die winkel; *Colora Roeselare M2* alleen voor de rij van M2.
- **Eén keer koppelen:** synchroniseer de map *Onderhouden MY-MX* met OneDrive. Kies daarna het bestand bij *Klant info* (knop **Bestand kiezen**) of in **Instellingen › Gedeelde mappen › Klantenbestand**.
- **Rij vinden:** de rij wordt gevonden op klantnummer en naam. Lukt dat niet, dan kies je de juiste rij eenmalig zelf.
- **Bewerken:** pas velden aan en kies **Bewaren in Excel**. Alleen in de bewerkmodus staan de knoppen **✓ Onderhoud <jaar> vandaag**, die de datum van vandaag invult in de kolom van dit jaar (bewaren met **Bewaren in Excel**), en **Naam uit Excel overnemen** (zie hieronder).
- **In beide richtingen gelijk (⇄):** adres, postcode, plaats (gemeente), telefoon, GSM, e-mail, openingsuren en sluitingsdag lopen gelijk tussen de klantgegevens in BOSS (kop van de klant, *Klantgegevens bewerken*, werkbonnen) en de rij in het Excel-bestand.
  - Pas je ze aan in *Klantgegevens bewerken*, dan schrijft de app ze meteen in de Excel-cel. Pas je ze aan in Klant info of rechtstreeks in Excel, dan neemt BOSS ze over: bij het bewaren, elke 30 seconden en wanneer je naar het venster terugkeert. Een gewijzigd Excel-bestand wordt dan ook meteen opnieuw getoond.
  - Per veld onthoudt elk toestel beide waarden van de laatste keer. Gewijzigd aan één kant gaat naar de andere kant; aan beide kanten tegelijk gewijzigd: het Excel-bestand wint.
  - De eerste keer neemt BOSS de Excel-waarden over (waar Excel iets invult) en schrijft het niets in Excel. Een gecombineerd telefoonnummer wordt dan gesplitst in *Telefoon* en *GSM*. Alleen extra spaties tellen niet als verschil.
  - De Werkbonnen-app kent geen GSM-veld: daar staat *telefoon / gsm* samen in het telefoonveld, zoals vroeger. Leest BOSS dat terug, dan blijven ze gesplitst.
  - Is het bestand open in Excel op deze pc, dan lukt schrijven niet: Klant info toont een melding en de app probeert opnieuw bij de volgende synchronisatie.
- **Naam:** de naam synchroniseert niet vanzelf, omdat de kolom *Site* de sleutel van de koppeling is. Verschilt de naam in BOSS van de *Site* in Excel, dan staat er in de bewerkmodus van Klant info een knop **Naam uit Excel overnemen**. Die zet de naam in BOSS gelijk aan Excel en houdt de koppeling. De nieuwe naam gaat ook naar de Werkbonnen-app en naar collega's.
- **Nieuwe rijen worden nieuwe klanten:** een rij in Excel waarvoor BOSS nog geen klant heeft, wordt bij de volgende synchronisatie een klant in BOSS, met naam (*Site*), klantnummer, groep (*Type POS* + *zelfstandig/eigen*, bv. "Colora (zelfstandig)") en de gegevens hierboven, gekoppeld aan die rij.
  - Enkel rijen met *Status* **Actief**. Gestopte, weg of non-actieve sites worden overgeslagen.
  - Geen nieuwe klant als BOSS hem waarschijnlijk al heeft: een klant met dezelfde naam, of met hetzelfde klantnummer die nog geen eigen rij heeft (koppel die dan zelf in Klant info). Bijvoorbeeld *Winkel X* in Excel en *Winkel X M1* in BOSS.
  - Pas als het toestel alle klanten heeft. Staan er nog geen klanten op het toestel (bv. net na het installeren), of is de gedeelde machinemap nog niet volledig ingelezen, dan maakt Excel geen klanten aan. Anders zou elke rij een kopie worden van een klant die al bestaat.
  - **Dubbele klanten worden vanzelf samengevoegd.** Een klant die uit Excel gemaakt werd (id `ki-…`) en een bestaande klant met dezelfde naam (en hetzelfde klantnummer) vormen één klant. Bij een klantnummer en een naam die alleen in M1/M2 verschilt (*Colora Ninove* ↔ *Colora Ninove M1*) gebeurt dat alleen als er precies één bestaande klant past. De bestaande klant blijft over en neemt de koppeling met de Excel-rij en de Werkbonnen-app over. Ook de machines, werkbonnen, incidenten en externe werkbonnen van de kopie gaan naar hem. De kopie wordt verwijderd, ook in de gedeelde map, zodat ze bij collega's ook verdwijnt. Dit gebeurt bij het opstarten en na elke synchronisatie.
  - Een klant die zo werd aangemaakt en die je in BOSS verwijdert, wordt niet opnieuw aangemaakt. Twee toestellen maken dezelfde klant (de id komt uit de rij), dus geen dubbels.
  - Nieuwe klanten gaan niet automatisch naar de Werkbonnen-app; pas wanneer ze daar nodig zijn (een werkbon of machine).
  - Een rij die uit Excel verdwijnt, verwijdert de klant in BOSS niet. Nieuwe klanten in BOSS worden geen nieuwe rijen in Excel.
- **Het Excel-bestand blijft de bron.** BOSS Service schrijft alleen de cellen die je wijzigde; al de rest blijft byte voor byte gelijk (opmaak, andere werkbladen, draaitabellen, grafieken, opmerkingen). Een datum wordt een echte Excel-datum in de opmaak van die kolom; tekst blijft tekst. Cellen met een formule kun je hier niet wijzigen.
- **Veiligheid:**
  - Vlak voor het bewaren leest de app het bestand opnieuw. Wijzigde een collega intussen dezelfde cel, dan wordt die niet overschreven en krijg je een melding; jouw andere wijzigingen worden wel bewaard.
  - De versie van vóór de laatste keer bewaren wordt bijgehouden: **Laatste wijziging ongedaan maken**.
- Sluit het bestand in Excel op je eigen pc voor je in BOSS Service bewaart. Excel houdt een geopend bestand vast.

Getest op een kopie van het bestand (oktober 2026): alle 143 klanten vonden hun rij. Na het bewaren waren 75 van de 76 onderdelen van de werkmap byte voor byte gelijk, en in het werkblad waren alleen de 4 gewijzigde cellen anders. De bescherming tegen gelijktijdige wijzigingen en het ongedaan maken werkten.

**Dispenser Insights** (menu): het overzicht van alle winkels op de Driverdatabase-share. Het opent de eerste keer op *Machine overview*. De tool heeft geen eigen donkere kopband meer en ziet eruit als een deel van BOSS Service.

## Wat de app kan

- **Machines**: registreren per soort (shaker, mixer, dispenser, andere) met de velden die bij die soort horen; foto's (bestand of camera van het toestel); tijdlijn; CSV-export van de machinedatabase.
- **Werkbonnen**: zoals in de Werkbonnen-app: klant & machine, bezoek (werkuren automatisch per kwartier), uitgevoerde werken met snelteksten, foto's, onderdelen, aanrijkost/brandstoftoeslag/extra kosten, 100% korting (garantie), handtekening of afronden zonder handtekening, werkbon-PDF en pro forma, CSV-export voor de facturatie.
- **Onderdelen**: lijst met prijzen, CSV-import.
- **Instellingen**: monteurs en voorvoegsel, nummering, bedrijfsgegevens, tarieven, lijsten; back-up downloaden en terugzetten; gegevens importeren; alles wissen.
- Werkt **offline** (service worker) en is te installeren als app op pc, tablet en smartphone.

## Gedeelde mappen: werkbonnen en machines elk in hun eigen map

**Instellingen › Gedeelde mappen**: kies een map voor de werkbonnen en een andere map voor de machines. Neem mappen die OneDrive synchroniseert (bv. een SharePoint-map waarop je **Synchroniseren** klikte). Collega's die dezelfde twee mappen kiezen, werken samen op dezelfde gegevens.

BOSS Service zet al haar bestanden in de submap **`BOSS Service`** van de gekozen map:

| Map | Inhoud van `BOSS Service/` |
|---|---|
| Werkbonnenmap | `werkbonnen/` (één JSON per werkbon, bv. `SV-2026-0012 <id>.json`, met de handtekening), `fotos/` (foto's van werkbonnen: `.jpg` + `.json`), `onderdelen/`, `monteurs/` |
| Machinemap | `klanten/`, `machines/` (met staat en historiek), `incidenten/`, `driverdata/` (toestand per dispenser uit Dispenser Insights, met "gelezen" van de foutmeldingen), `fotos/` (foto's van machines) |

Daarin staat ook `boss-service.json`, zodat de app herkent welke map wat is. Pas de bestanden niet met de hand aan.

### Iedereen werkt op dezelfde gegevens

De app wordt door meerdere personen gebruikt. Er is daarom maar één set gegevens: die in de twee gedeelde mappen. Elk toestel houdt een kopie bij om ook offline te kunnen werken, en synchroniseert die. Zo ontstaan er geen dubbele klanten of machines:

- **Eerst de gedeelde mappen.** Een toestel dat niet aan beide gedeelde mappen gekoppeld is, krijgt op elke pagina een rode melding: wat je er invoert, staat dan alleen op dat toestel. *Gegevens importeren* (back-up van de Werkbonnen-app, map van de Shakerregistratie, klantenlijst, onderdelenlijst) en nieuwe klanten uit *Opvolging onderhoud MYMX.xlsx* wachten tot het toestel aan beide mappen gekoppeld is en ze in deze sessie zonder fouten heeft ingelezen.
- **Vaste id's bij het inlezen uit de oude apps.** Elk toestel leest de mappen van de Shakerregistratie en de Werkbonnen-app mee in. Een nieuwe registratie krijgt daarom een id die uit de bron volgt (`sr-…` voor de Shakerregistratie, `wa-…` bij een botsing met de Werkbonnen-app, `mt-…` voor monteurs, `kl-…` uit een klantenlijst). Twee toestellen die dezelfde registratie inlezen, maken zo hetzelfde record en de synchronisatie houdt er één over. Ook een registratie die BOSS naar de Shakerregistratie terugschrijft, krijgt een vaste id (`bs-<machine-id>`).
- **De oude apps pas met alle gegevens.** De inlezers van de Shakerregistratie en de Werkbonnen-app (en het terugschrijven ernaar) lopen alleen als beide gedeelde mappen gekoppeld zijn en in die ronde zonder fouten ingelezen werden. Een nieuw toestel dat eerst alleen de werkbonnenmap koppelt, maakt zo geen nieuwe klanten of machines die later de gedeelde (met historiek) zouden overschrijven.
- **Nieuwe klant of machine** aanmaken kan pas op een toestel dat aan beide gedeelde mappen gekoppeld is.
- **Monteurs**: wie zich aanmeldt, krijgt een vaste id uit de naam (mt-…). Twee monteurs met dezelfde naam worden vanzelf één (de oudste blijft); werkbonnen verwijzen naar de naam.
- **Dispenser Insights wordt gedeeld.** De toestand per dispenser (`driverdata/`) en "gelezen" bij een foutmelding staan in de machinemap. Een collega die zelf niet scande, ziet dezelfde toestand en meldingen. Na een scan worden alleen de dispensers geschreven waarvan iets veranderde.
- **Vangnet.** Ontstaat er toch een kopie van een klant vanuit Excel (`ki-…`), dan voegt de app die vanzelf samen met de bestaande klant (zie *Klant info*).

Persoonlijk per toestel blijven: wie het toestel gebruikt, de recent geopende klanten, en de instellingen voor de foutmeldingen op het startscherm (welke foutcodes, hoeveel dagen).

### Delen met de Werkbonnen-app en de Shakerregistratie

Je mag de bestaande mappen kiezen: **Werkbonnen Boss** als werkbonnenmap en **Shakers en mengers klanten** als machinemap. De app herkent ze vanzelf (in Instellingen staat dan 🔗 *Gedeeld met de …*).

- **De oude apps blijven gewoon werken.** BOSS Service schrijft alleen in de submap `BOSS Service`. De oude apps lezen die submap niet en ruimen ze ook niet op: de Werkbonnen-app werkt enkel in `App-gegevens/` en haar eigen `Klanten/<klant>/<bezoek>`-mappen, de Shakerregistratie enkel met `machines/`, `klanten*.csv` en haar fotomappen.
- **In twee richtingen.** Bij elke synchronisatie schrijft BOSS Service eerst wat jij hier wijzigde terug naar de oude apps. Daarna leest ze wat daar veranderde (alleen als hun bestanden veranderden).

**Wat er naar de oude apps gaat**

| Je doet in BOSS Service | Shakerregistratie (`machines/<id>.json`) | Werkbonnen-app (`App-gegevens/…`) |
|---|---|---|
| Machine registreren of bewerken, staat aanduiden op een werkbon | Staat, cycli, merk, type, serienummer, bouwjaar, opmerking. Een nieuwe machine verschijnt als registratie zodra ze een staat heeft (shakers, mixers en dispensers). | Machine in `lijsten.json` (model, fabrikant, soort, serienummer) |
| Foto bij een machine | In de fotomap van de winkel, gekoppeld aan de registratie | – |
| Werkbon maken, invullen, ondertekenen | – | `werkbonnen/<id>.json` (+ foto's in `fotos/`); de klant en de machine komen mee in `lijsten.json` |
| Klant, onderdeel of monteur wijzigen of toevoegen | – | `lijsten.json` |
| Iets verwijderen | De registratie wordt verwijderd | Werkbon-bestand weg, of gemarkeerd als verwijderd in `lijsten.json`, net zoals de Werkbonnen-app dat zelf doet |

**Wat er uit de oude apps komt:** uit de Werkbonnen-app klanten, machines, onderdelen, monteurs, werkbonnen en foto's; uit de Shakerregistratie de klantenlijst, machines met hun staat, en foto's. Wat al bestaat, wordt herkend (zelfde id, klantnummer of serienummer) en niet dubbel toegevoegd.

**Regels die je gegevens beschermen**
- **Alleen wat jij in BOSS Service wijzigt, gaat terug.** Wat BOSS Service uit de ene app inlas, wordt nooit naar de andere geschreven. Zo overschrijven verschillende schrijfwijzen elkaar niet, bv. "HA480" in de Werkbonnen-app en "HA 480" in de Shakerregistratie.
- **De laatste wijziging wint.** Werd hetzelfde in de oude app later gewijzigd dan in BOSS Service, dan wint die van de oude app en wordt ze hier ingelezen.
- **Velden van de oude apps blijven behouden.** BOSS Service vult hun bestanden aan; het klantensleutel- en fotoveld van de Shakerregistratie blijft bijvoorbeeld staan.
- **`lijsten.json` wordt per record samengevoegd**, op dezelfde manier als de Werkbonnen-app dat zelf doet. Vlak voor het schrijven controleert BOSS Service dat niemand anders het bestand intussen bewaarde; anders probeert ze het bij de volgende synchronisatie opnieuw.
- **Wat in een oude app verwijderd is, haalt BOSS Service nooit terug.** Het blijft wel in BOSS Service staan.
- Een werkbon die je open hebt in BOSS Service, wordt pas geschreven als je hem sluit.
- Omdat de werkbonnen van BOSS Service nu ook in de Werkbonnen-app staan, gebruiken beide apps één doorlopende nummering.

**Niet terug te schrijven**
- De PDF's in de map `Klanten/<klant>/<bezoek>` maakt enkel de Werkbonnen-app. Voor werkbonnen uit BOSS Service maak je de PDF met de knop in BOSS Service.
- De klantenlijst-CSV van de Shakerregistratie is een export uit het ERP en blijft ongewijzigd.

**Getest op kopieën van de echte mappen, met de echte (ongewijzigde) oude apps**
- Alleen inlezen wijzigt 0 bestanden.
- Een werkbon met staat van de machine, een nieuwe dispenser met foto, een telefoonnummer en een onderdeelprijs uit BOSS Service: de Shakerregistratie en de Werkbonnen-app openen ze zonder fouten en tonen ze correct.
- Een wijziging in de Werkbonnen-app (referentie, contactpersoon) komt terug in BOSS Service. De staat van de machine die BOSS Service op die werkbon bewaarde, blijft daarbij staan.
- Verwijderen in BOSS Service verdwijnt ook in beide oude apps en komt niet terug.
- Een volgende synchronisatie schrijft niets meer, en de historiek van een machine krijgt geen dubbele regels.
- Een tweede toestel krijgt alles zonder dubbels.

**Zo synchroniseert het**
- Alles wordt eerst op het toestel bewaard, dus je kan ook zonder netwerk verder werken. OneDrive stuurt de bestanden door zodra er verbinding is.
- De app vergelijkt toestel en mappen bij het openen, elke 30 seconden, kort na elke wijziging en met **Nu synchroniseren**. Rechtsboven zie je de status: `✓ 14:05`, `↑ 40` (bezig met wegschrijven), `🔒 Toegang geven` of `⚠ Map`.
- Per klant, machine, werkbon, onderdeel of foto wint de laatste wijziging. Wat je verwijdert, wordt in de map gemarkeerd als verwijderd, zodat het ook op de andere toestellen verdwijnt.
- Een conflictkopie van OneDrive (bv. `m1-LAPTOP.json`) wordt samengevoegd en opgeruimd.
- Vóór een nieuwe werkbon haalt de app eerst de nieuwste nummers op (max. 5 seconden), zodat alle monteurs één doorlopende reeks delen. Wie offline een werkbon begint, kan toch een nummer krijgen dat een collega al gebruikt.
- Een werkbon die je open hebt, wordt niet overschreven terwijl je hem invult.
- Kies je mappen op een toestel dat al gegevens heeft, dan worden die in de mappen gezet. Een nieuw toestel haalt alles uit de mappen.

**Goed om te weten**
- Werkt in **Edge of Chrome op een pc of laptop**, ook met het losse bestand `BOSS-Service.html`. Op een telefoon of iPad kan een browser geen map openen.
- Na het herstarten van de browser vraagt de app soms opnieuw toegang (knop **Toegang geven**). Biedt de browser **Altijd toestaan** aan, kies dat dan.
- Werkbonnenmap en machinemap moeten twee verschillende mappen zijn.
- Synchroniseren gebeurt alleen terwijl de app open staat.
- De tijd op de toestellen moet ongeveer juist staan: bij twee wijzigingen aan hetzelfde record wint de laatste volgens de klok van het toestel.

## Dispensers: de Driverdatabase (HA Dispenser Insights)

De pagina **Dispensers** bevat de volledige tool **HA Dispenser Insights**: de analyse van de `DeviceDriverDatabase.mdf`-back-ups van de HA180/HA480-dispensers op de share `\\stbosspaintsmymxddbp.file.core.windows.net\devicedriverdatabase`. Alle tabbladen van de tool werken zoals voorheen: Pump < 10%, W1W travel, Colorant age, Wear prediction, Machine overview, Shops en de analyse per machine. In *Pump < 10%* staat bij elk contact (*Contacted*, *earlier*, *last contacted*) tussen haakjes de colorant van de meldingen waarover het ging, bv. *(9 R2A)*: de meldingen tussen het vorige contact en dat contact. De regel *earlier* toont alleen contacten van de laatste 7 dagen; alle contacten staan in de tooltip. Dit wordt berekend, er wordt niets extra bewaard (brug in `build-insights.ps1`). De tool wordt alleen geladen als je de pagina (of de tab bij een klant of machine) opent, of met *Scan again*. Komen er intussen wijzigingen binnen via de gedeelde mappen, dan worden die op de achtergrond bewaard, maar wordt de pagina niet opnieuw getekend: zo worden niet telkens alle back-ups opnieuw ingelezen.

**Eerste keer:** klik in de tool op **Choose share folder**, plak het share-pad in de adresbalk van het mapvenster en kies **Select Folder**. Na een herstart van de browser vraagt de tool soms opnieuw toegang (één klik).

**Wat BOSS Service ermee doet**
- **Na elke scan komt de toestand per winkel binnen**, met dezelfde punten als *Machine overview · all shops*: kanalen na te kijken, pomp < 10%, fouten per 1.000 tints, tints sinds de borstelreiniging, oudste colorant, bussen op minimum, volgende piston en de ouderdom van de back-up.
- **Koppelen gebeurt vanzelf op serienummer.** Een back-up wordt gekoppeld aan de dispenser met hetzelfde serienummer (getest: 3 van de 3 winkels juist gekoppeld). Klopt het niet, of heeft de machine geen serienummer, kies dan de juiste map bij de machine.
- **Bij de machine:** een kaart *Driverdatabase* met de punten en cijfers, **Volledige analyse openen** (opent precies die winkel in de tool) en **＋ Werkbon met deze bevindingen**. Die werkbon heeft de melding en bevindingen al ingevuld.
- **In de werkbon (stap 3):** de punten van de gekoppelde dispenser, met **In bevindingen zetten**.
- **Op het overzicht:** *Driverdatabase: actie nodig*, de winkels met rode punten. In de machinelijst staat bij gekoppelde dispensers een ⚙-label (rood, oranje of ok).
- De tool toont voor gekoppelde back-ups de klantnaam uit BOSS Service als winkelnaam (enkel als de tool er zelf nog geen had).
- De punten worden in het Nederlands getoond; de tool zelf blijft in het Engels.

**Foutmeldingen bewaken (E51, 4410).** Bij elke scan bewaart de tool per winkel de foutmeldingen van de laatste 60 dagen. Komt een bewaakte foutcode voor in de laatste 7 dagen, dan verschijnt bovenaan het startscherm een rode melding **⚠ Foutmeldingen in de Driverdatabase**. Die meldt per winkel welke fout, hoe vaak, op welk kanaal en wanneer het laatst. Dat geldt op elk kanaal, niet alleen kanaal 8.
- Een fout zonder kanaal (zoals *4410 Stepper not home*) krijgt het kanaal van de andere fouten binnen 3 minuten, gemarkeerd als *(afgeleid)*.
- Klik op de melding: de analyse van die winkel opent meteen op het tabblad **Errors**.
- Daarnaast toont de app een teller *Foutmeldingen (7 d)* bij de cijfers van vandaag, een ⚠-label bij de klant in de lijst (ook via de filter *Dispenser-alarm*), de lijst van fouten op de Driverdatabase-kaart van de machine, en de fouten in de bevindingen bij *Werkbon met deze bevindingen*.
- De bewaakte codes (standaard **E51** en **4410**) en het aantal dagen pas je aan in **Instellingen › Lijsten**.
- **Gelezen:** met de knop **✓** naast een winkel in de melding markeer je die als gelezen. De melding, de teller en het ⚠-label bij de klant verdwijnen. Komt er bij die winkel later een nieuwe bewaakte fout bij, dan verschijnt de melding opnieuw, alleen met de nieuwe fouten. Onder de begroeting staat dan *✓ … gelezen foutmeldingen verborgen · Opnieuw tonen*. De kaart van de machine blijft alle fouten tonen. *Gelezen* wordt per toestel bewaard, niet in de gedeelde map.

Getest op de echte share: in de laatste 7 dagen had één winkel E51 *Pump too many retries* en 4410 *Stepper not home* (telkens op kanaal 8); in de 60 dagen daarvoor nog enkele andere winkels, ook op andere kanalen.

**Goed om te weten**
- De toestand en de foutmeldingen worden bijgewerkt telkens je de pagina Dispenser Insights opent en de tool de share scant. Na deze aanpassing leest de eerste scan alle back-ups één keer opnieuw. Bij de machine staat wanneer dat laatst gebeurde.
- De toestand per winkel staat enkel op dit toestel. De koppeling machine ↔ back-upmap staat bij de machine en gaat dus mee met de gedeelde mappen.
- Werkt in **Edge of Chrome op een pc** (de share moet vanaf die pc bereikbaar zijn), ook met het losse bestand `BOSS-Service.html`, waarin de tool ingebouwd zit. Het sluiten van `it_pos_app.exe` (alleen met het hulpscript van de oorspronkelijke tool) kan een browser niet; voor de back-ups op de share is dat niet nodig.
- De *Contacted*-vinkjes van de tool werken zoals voorheen (bestand `HA Dispenser Insights contacts.json` op de share).

**Nieuwe versie van de tool:** de originele map *Driverdatabase integration* blijft ongewijzigd. BOSS Service werkt met een kopie in `insights/insights.html`, met een kleine brug. Komt er een nieuwe versie (bv. *HA Dispenser Insights 8.0.html*), voer dan uit:

```
powershell -ExecutionPolicy Bypass -File build-insights.ps1
powershell -ExecutionPolicy Bypass -File build-single.ps1
```

Het eerste script neemt de hoogste versie uit die map en zet de brug erin, het tweede maakt `BOSS-Service.html` opnieuw.

## Gegevens overnemen uit de bestaande apps (eenmalig, enkel lezen)

**Instellingen › Gegevens importeren**. De app leest alleen de bestanden die je zelf kiest. Ze schrijft nooit iets terug.

1. **Back-up van de Werkbonnen-app**: in de Werkbonnen-app *Instellingen › Back-up downloaden*, en hier dat bestand `werkbonnen-backup-….json` kiezen. Je krijgt klanten, machines, onderdelen, monteurs, werkbonnen en foto's. Bedrijfsgegevens, tarieven en lijsten worden enkel overgenomen zolang ze hier nog op de standaardwaarde staan.
2. **Map van de Shakerregistratie**: kies de gesynchroniseerde map *Shakers en mengers klanten*. Je krijgt de machines met staat en foto's, plus de klantenlijst. Een registratie die bij dezelfde klant hoort als een machine uit stap 1 (zelfde serienummer, of als enige machine van hetzelfde type) wordt samengevoegd tot één machine.

Je kunt beide gerust opnieuw inlezen: wat al ingelezen is, wordt herkend en niet dubbel toegevoegd (getest met de echte gegevens: 2e keer 0 nieuwe klanten, 0 nieuwe machines, 0 nieuwe foto's). Volgorde 1 → 2 geeft het beste resultaat.

## Starten

**Eenvoudigst: één HTML-bestand.** `BOSS-Service.html` (naast deze map) bevat de volledige app: alle opmaak, code en het logo. Dubbelklik erop en het opent in Edge of Chrome, zonder webserver. Na een wijziging aan de code maak je het opnieuw met:

```
powershell -ExecutionPolicy Bypass -File build-single.ps1
```

Let op: de browser bewaart de gegevens per bestandslocatie. Open het bestand dus altijd vanaf dezelfde plek. Verplaats je het, dan begint de app leeg (zet dan een back-up terug). Offline werkt het bestand gewoon. Alleen het lettertype Mona Sans komt van internet; zonder internet valt de app terug op Arial.

**Of met de kleine webserver** (nodig om de app te installeren als app):

```
powershell -ExecutionPolicy Bypass -File serve.ps1
```

Open daarna http://localhost:8070 in Edge of Chrome. Om de app op tablets en smartphones te gebruiken, zet je de map op een https-adres (bv. een nieuwe, eigen GitHub Pages-repository, los van de bestaande).

## Belangrijk om te weten

- Zonder gedeelde mappen staat **alles enkel op het toestel**, in de browser. Maak dan regelmatig een **back-up** (Instellingen). Wis je de browsergegevens, dan zijn de gegevens weg.
- De werkbonnummering loopt verder op het hoogste nummer van het jaar (ook geïmporteerde nummers), met het voorvoegsel van de monteur.
- PDF maken: de knop opent het printvenster; kies daar *Opslaan als PDF*.

## Mogelijke volgende stappen

- Synchroniseren ook op telefoon en iPad: aanmelden bij Microsoft (Graph) in plaats van een gesynchroniseerde map. Daarvoor is een app-registratie door IT nodig.
- Een leesbare PDF van elke afgeronde werkbon mee in de werkbonnenmap.
- Herinneringen voor periodiek onderhoud op basis van de historiek of het aantal cycli.

## Bestanden

| Bestand | Inhoud |
|---|---|
| `index.html` | Startpagina |
| `css/app.css` | Opmaak (BOSS-huisstijl, licht/donker, tablet en smartphone) |
| `js/util.js` | Hulpfuncties (CSV, getallen, datums, foto's verkleinen) |
| `js/db.js` | Opslag op het toestel (IndexedDB `boss-service`) |
| `js/sync.js` | Synchronisatie met de werkbonnenmap en de machinemap |
| `js/opvolging.js` | Startscherm: onderhoud van dit jaar en de werklijst per klant |
| `js/klanten.js` | Startscherm (kader), klantenlijst, klant- en machinepagina met tabbladen |
| `js/tijdlijn.js` | Tijdlijn, incidenten en to-do's |
| `js/mail.js` | Mail bij een incident: mailknop met referentie, verzonden mail (.msg / .eml) koppelen; lezen van .msg / .eml met bijlagen |
| `js/extern.js` | Externe werkbonnen (bv. Eskens): mail inlezen, originele bonnen bewaren, kosten, facturen als document |
| `js/klantinfo.js` | Tabblad Klant info (Opvolging onderhoud MYMX.xlsx) |
| `js/xlsx.js` | Excel lezen en enkel gewijzigde cellen terugschrijven |
| `js/insights.js` | Dispenser Insights insluiten, koppeling met de Driverdatabase, kaarten bij machine en werkbon |
| `insights/insights.html` | Kopie van HA Dispenser Insights met de brug (gemaakt door `build-insights.ps1`) |
| `build-insights.ps1` | Maakt `insights/insights.html` uit de nieuwste versie van de tool |
| `build-single.ps1` | Maakt het losse bestand `BOSS-Service.html` |
| `js/app.js` | Overzicht, klanten, machines, onderdelen, instellingen, opstarten |
| `js/werkbon.js` | Werkbonnen: lijst, invullen, staat machine, handtekening, afronden |
| `js/fotos.js` | Foto's, camera en fotoviewer |
| `js/print.js` | Werkbon, pro forma en machinefiche (A4) |
| `js/import.js` | Back-up, CSV-import en eenmalig inlezen uit de bestaande apps |
| `js/signature.js` | Handtekeningveld |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline werking en installeren |
| `serve.ps1` | Kleine webserver om lokaal te starten |
