# KKK Chat (versie 2)

Chatsite voor jou en je vrienden. **Helemaal gratis**, geen creditcard nodig.

- Account maken met **alleen een gebruikersnaam en wachtwoord** (geen e-mail)
- Vrienden toevoegen via **gebruikersnaam** (de ander moet het verzoek accepteren)
- **Groepen** met meerdere vrienden, leden toevoegen/verwijderen, groep verlaten
- **Plaatjes en bestanden** sturen (kiezen, slepen of plakken, tot 10 MB)
- Ongelezen-bolletjes, meldingen, licht/donker (volgt je telefoon of pc), werkt op mobiel

Gebruikt: **Firebase** (login + berichten), **Cloudinary** (bestanden), **Netlify** (hosting). Alle drie op hun gratis plan.

```
index.html        de pagina
css/style.css     opmaak
js/config.js      <- hier plak je jouw gegevens (stap 1 en 4)
js/app.js         de app zelf
js/firebase.js    koppeling met Firebase
js/upload.js      uploaden naar Cloudinary
js/utils.js       hulpfuncties
firestore.rules   <- plak je in Firebase (stap 3)
netlify.toml      instellingen voor Netlify
```

---

## Instellen (ongeveer 15 minuten, één keer)

### 1. Firebase-project maken (gratis "Spark"-plan)
1. Ga naar <https://console.firebase.google.com> en klik **Project toevoegen**. Geef het een naam (bijv. `kkk-chat-2`). Google Analytics mag **uit**.
2. Klik op het **web-icoon `</>`** ("Web-app toevoegen"), geef een bijnaam en klik **Registreren**. *Firebase Hosting hoef je niet aan te zetten.*
3. Je ziet nu een blok `firebaseConfig = { apiKey: ..., ... }`. Plak die waarden in **`js/config.js`** (vervang de `PLAK_HIER`-teksten).

> Kies **niet** voor het Blaze-plan. Zolang je op **Spark** zit, kan Google je nooit geld in rekening brengen: gaat een limiet over de grens, dan stopt dat onderdeel gewoon tot de volgende dag.

### 2. Inloggen aanzetten
Firebase → **Build → Authentication → Aan de slag → Aanmeldmethode → E-mail/wachtwoord** → zet de **eerste schakelaar** aan ("E-mail/wachtwoord", *niet* "E-maillink") → **Opslaan**.

Je gebruikers hoeven geen e-mail te hebben. De site maakt van `sam` intern `sam@kkk-chat.app`. Daar wordt nooit een mail naartoe gestuurd.

### 3. Database + beveiligingsregels
1. Firebase → **Build → Firestore Database → Database maken** → kies een locatie in Europa (bijv. `eur3` of `europe-west`) → **Productiemodus** → Maken.
2. Tabblad **Regels** → verwijder alles → plak de volledige inhoud van **`firestore.rules`** → **Publiceren**.

### 4. Cloudinary (gratis, voor plaatjes en bestanden)
1. Maak een gratis account op <https://cloudinary.com> (geen creditcard).
2. Op je **Dashboard** staat linksboven je **Cloud name**. Zet die in `js/config.js` bij `cloudName`.
3. Ga naar **Settings (tandwiel) → Upload → Upload presets → Add upload preset**. Zet **Signing mode** op **Unsigned**, sla op, en zet de naam van de preset in `js/config.js` bij `uploadPreset`.
4. Ga naar **Settings → Security** en vink **"Allow delivery of PDF and ZIP files"** aan. Nieuwe accounts blokkeren dat standaard, en dan werken PDF's en zips niet.

Plak **nooit** je Cloudinary *API secret* in `config.js`. Je hebt alleen cloud name en preset nodig.

### 5. Online zetten met Netlify (gratis)
- **Makkelijkst:** ga naar <https://app.netlify.com/drop> en sleep de hele map hierheen (of koppel je GitHub-repo; er is geen build-commando nodig).
- Je krijgt een adres zoals `iets.netlify.app`.
- Ga terug naar Firebase → **Authentication → Instellingen → Geautoriseerde domeinen → Domein toevoegen** en voeg `iets.netlify.app` toe. Zonder dit kan niemand inloggen op de live site.

Klaar. Open de site, maak een account, en stuur je vrienden de link. 🎉

---

## Zo werkt het voor gebruikers
1. **Account maken:** kies een gebruikersnaam (3–20 tekens: a-z, cijfers, `_`) en een wachtwoord (min. 6).
2. **Vriend toevoegen:** tabblad *Vrienden* → typ hun gebruikersnaam → *Toevoegen*. Zodra zij accepteren, verschijnt jullie gesprek.
3. **Groep maken:** tabblad *Chats* → *Nieuwe groep* → naam + kies vrienden. Via ⓘ in de groep kun je leden toevoegen of de groep verlaten.
4. **Bestand of plaatje sturen:** 📎, of sleep het in het gesprek, of plak een screenshot (Ctrl/Cmd+V).

## Wat kost het? (niks)
| Onderdeel | Plan | Limiet (ruim genoeg voor vrienden) |
|---|---|---|
| Firebase Auth + Firestore | Spark (gratis) | ~50.000 reads en 20.000 writes per dag |
| Cloudinary | Free | maandelijks tegoed; 10 MB per bestand |
| Netlify | Starter (gratis) | ruim voldoende voor een static site |

Plaatjes worden vóór het uploaden automatisch verkleind, zodat je Cloudinary-tegoed langer meegaat. Kijk af en toe op je Cloudinary-dashboard hoeveel je gebruikt.

## Goed om te weten
- **Wachtwoord vergeten?** Zonder e-mail is er geen reset. Als beheerder kun je in Firebase → Authentication → Gebruikers het account **verwijderen**, dan kan die persoon zich opnieuw registreren met dezelfde naam (oude chats raken dan wel los van het account). Gebruikers kunnen hun wachtwoord zelf wijzigen via ⚙️.
- **Bestandslinks:** iedereen die de link van een bestand heeft, kan het openen. Behandel links als "half-privé".
- **Verwijderen:** je kunt je eigen berichten verwijderen. Een bijbehorend bestand blijft dan nog op Cloudinary staan.
- **Spam:** iedereen kan een account maken en vriendschapsverzoeken sturen of je aan een groep toevoegen. Je kunt een groep verlaten en een verzoek weigeren. Een blokkeerknop zit er (nog) niet in.
- **Gebruikersnamen zijn openbaar doorzoekbaar** voor ingelogde gebruikers. Er worden geen e-mailadressen of andere persoonsgegevens opgeslagen.
- **Veilig?** De rules in `firestore.rules` zorgen dat je alleen je eigen gesprekken kunt lezen, dat niemand zich kan voordoen als een ander, en dat je alleen kunt vrienden worden als de ander dat accepteert.
- **Foutmelding "permission-denied"?** Dan zijn de rules niet (goed) gepubliceerd: herhaal stap 3.
- **Foutmelding "auth/operation-not-allowed"?** Herhaal stap 2.
- **Kan niet inloggen op de live site?** Herhaal de laatste stap van 5 (geautoriseerd domein).
