# État du projet Kreno — passation (11 novembre 2026)

Document de reprise pour une nouvelle session. À lire avec `CLAUDE.md`.
Le propriétaire du projet (Fabio) écrit en français, n'est pas développeur :
expliquer simplement, étape par étape, sans jargon. Il veut qu'on avance
à sa place sur tout ce qui ne demande pas ses identifiants.

## 1. Où on en est

PR #53 à #56 fusionnées dans `main`. Le travail du 11 novembre (ci-dessous) est sur
`claude/beautiful-edison-u9lm2z`, en PR à fusionner. Tests : **230 Jest + 9 Flutter**, verts en CI (GitHub Actions,
`.github/workflows/tests.yml`, sur chaque PR et push sur `main`).

### Offre « Fidélité » (22 décembre 2026, prix du 23 décembre)

- Prix et contenu des formules : `lib/plans.js` (fidelite 29, starter 39, pro 59, premium 89 ; les abonnés d'avant gardent 20 / 49, voir `monthlyPrice`). La carte de fidélité
  est incluse dans Fidélité, Pro et Premium. Un salon Starter qui l'utilisait déjà la garde (`loyalty.kept`).
- Formule `fidelite` : aucune réservation (site, portail, app) ; `/s/<slug>` mène à `/carte/<slug>`.
- `/carte/<slug>` : le client crée sa carte (QR code du portail → Mes Clients → QR code). Si le numéro ou l'e-mail
  existe déjà, le lien n'est jamais affiché : il part à l'adresse enregistrée.
- Tampon : le QR code de la carte du client ouvre sa fiche dans le portail (`/pro?carte=<id>`), puis « +1 tampon ».

### App fidélité à part (23 décembre 2026, branche `claude/project-thread-chnw2j`)

- Dossier `fidelite_app/` (Flutter), marque Fidelmo (UE et France non vérifiées), rose et noir, logo provisoire, voir son `README.md`. Même serveur et mêmes comptes que Kreno.
- Démarrage guidé (24 déc. 2026) : un commerce créé en formule Fidélité a `loyalty.setup: true` ; l'app montre alors au propriétaire métier, récompenses, look, et enregistre tout en une fois. Tout enregistrement des réglages (app ou web) retire ce champ. La carte de test (`lib/demo.dart`) reste dans le téléphone, rien n'est envoyé.
- Faire revenir (24 déc. 2026) : cadeau de bienvenue (`loyalty.welcome`, `welcomePoints`, éteint par défaut ; événement `by: 'welcome'`, qui n'est pas un passage), dernier passage de chaque client (`lastVisitAt`), message par WhatsApp ou e-mail. Un message (`loyalty/send` avec `text`) est refusé sans `client.offers.ok`, que seul le client peut donner (inscription ou bas de sa carte). Aucun envoi automatique.
- Comptoir (24 déc. 2026) : retour automatique au scanner après 4 s quand il n'y a rien à offrir (toucher l'écran l'arrête ; coupé avec un lecteur d'écran), une carte restée devant la caméra n'est pas renvoyée, page Équipe (comptes employés de Kreno, limite de la formule comprise), nom de la personne dans l'historique.
- `salon.loyalty.mode` : `stamps` (tampons, comme avant) ou `points` (`pointsPerChf`, `rewards`), voir `lib/loyalty-points.js`.
- Scan : `POST …/clients/:id/loyalty/scan`. Deuxième scan dans les 10 min = confirmation demandée.
- `salon.loyalty.cardColor` : couleur propre à la carte, réglée dans l'app.
- Historique d'une carte et chiffres du mois : `lib/loyalty-activity.js`. Affiche A4 du comptoir : `/carte/<slug>/affiche`.

### Fidélité dans Kreno : onglet, points et passage depuis la formule Fidélité (23 décembre 2026)

- Points avec l'agenda : recalculés à partir des rendez-vous faits (prix × points par franc), jamais enregistrés un par un.
  Une visite annulée ou « Absent » les reprend. `salon.loyalty.pointsRates` garde le tarif par date : changer le tarif ou
  revenir aux tampons ne touche pas aux visites passées, et une visite ne compte que dans un système.
- `POST …/loyalty/scan` avec un rendez-vous le jour même : `recent` + `reason: 'booking'`, à confirmer (`force`).
- Fidélité → formule avec agenda (`PUT /api/admin/salons/:id/plan`) : `loyaltyWithBooking` garde les cartes et ne compte
  que les visites à partir de ce jour (un historique importé ne donne pas de tampons en double). L'abonnement Stripe
  n'est pas changé par cette route.
- `findOrCreateClient` reconnaît un numéro écrit autrement (079… / +41 79…), sinon le client perdrait sa carte.
- App Kreno : choix « Clients / Fidélité » en haut de l'onglet Clients (`clients_tab.dart`, `loyalty_screen.dart`) pour garder « Nouveau » au centre, réglages communs avec la page Salon
  (`loyalty_settings_sheet.dart`). Caché en Starter si la carte n'est pas utilisée. Portail : mêmes réglages.

### Fait le 22 décembre 2026 (branche `claude/project-thread-q0eugs`) — carte de fidélité : design + envoi

- Look tiré du salon (`lib/wallet/theme.js`) : même thème pour Wallet, page client, portail et app. Fond du site
  par défaut, ou fond dans la couleur principale (`salon.loyalty.cardStyle` = `site` / `color`).
- Logo du salon dans la carte (`salonLogo`, cache 1 h) ; logo absent ou illisible = nom du salon.
- Images des tampons faites avec `sharp`.
- Fiche client → « Envoyer la carte au client » : WhatsApp (message prérempli, le salon appuie sur Envoyer),
  e-mail, SMS (1 crédit). Route `POST …/clients/:id/loyalty/send`, date dans `client.loyaltySentAt`.

### Fait le 21 décembre 2026 (branche `claude/project-thread-lmqwq2`) — e-mail d'avis + fidélité dans l'app
- Retour de Divio : l'e-mail « après la prestation » arrivait au nom d'Osmo et menait à la page d'avis Kreno.
- **Réglage par salon** `salon.emailSettings = { senderName, replyTo, googleReviewUrl }` (`lib/email-settings.js`),
  portail pro → Avis clients → « ✉️ E-mail après la prestation » (+ bouton « Envoyer un e-mail de test »).
  Sans `senderName`, chaque e-mail garde l'expéditeur d'avant (autres salons non touchés).
- From = « Nom du salon <adresse vérifiée Kreno> » + Reply-To = e-mail du salon. L'adresse du salon passe en From
  seulement si son domaine est dans `RESEND_VERIFIED_DOMAINS` (domaine vérifié chez Resend). S'applique à la
  confirmation, au rappel, à l'annulation, au report et à l'e-mail d'avis.
- `googleReviewUrl` (g.page/r/…/review, search.google.com/local/writereview?placeid=…, ou Place ID) :
  le bouton devient « Laisser un avis sur Google ». Vide = page d'avis Kreno comme avant.
- App : section « Carte de fidélité » dans Mon Salon (interrupteur + réglages, mêmes données que le portail,
  employé en lecture seule). Nécessite un nouveau build TestFlight.
- Wallet : les cartes déjà ajoutées se mettent aussi à jour quand le salon change les réglages de la carte,
  quand un RDV passé est saisi ou déplacé (`walletRefreshSalon`, `client.walletAdded`).

### Fait le 12 décembre 2026 (branche `claude/project-thread-q0eugs`) — carte de fidélité (PR 1)
- **Désactivée par défaut** (`salon.loyalty.enabled`) : sans activation, rien ne change.
- Le propriétaire l'active dans le portail pro → Clients → « 🎁 Carte de fidélité » : nombre de
  visites (2 à 50), récompense, compter ou non les visites passées (sinon départ au jour d'activation).
- Un tampon = une visite faite (pas annulée, pas « Absent »), calcul serveur `loyaltyCard`.
  Récompense offerte / ±1 tampon : `client.loyaltyEvents` + `loyaltyVersion` (évite le double clic).
- Carte du client : `kreno.ch/fidelite/<clientId>/<signature>` (lien signé avec `JWT_SECRET`),
  look repris de la vidéo du client ; bloc « carte de fidélité » dans l'email de confirmation.
- App : carte sur la fiche client (récompense offerte, ±1, copier le lien). Réglages seulement sur le portail.
- **Apple Wallet + Google Wallet** (15 déc.) : boutons sur la page carte et dans l'email, mise à jour
  automatique (`walletRefresh`). Inactif tant que les clés ne sont pas dans Render : voir `docs/WALLET.md`.
- Idées suivantes vues dans la vidéo du client : parrainage (tampons si on ramène un pote),
  relance auto après 4 semaines.

### Fait le 9 décembre 2026 (branche `claude/project-thread-6oemor`) — créneaux site = app
- Retour de Divio (Da Cutzz) : l'app proposait des heures toutes les 15 min que le site ne
  proposait pas. Cause : le site applique « pas » + « trou minimum » (Da Cutzz : 45 / 45),
  l'app non. Maintenant **un seul calcul côté serveur** (`daySlots` dans `server.js`, grille de
  `website/js/slots.js`) : `GET /api/salon/:slug/available-slots?service=…` renvoie `slots`
  (le site les affiche) et `GET /api/pro/salon/:salonId/free-slots` pour l'app.
- La grille repart de la fin de chaque RDV / de la pause (plus de 11:00/11:15 après un RDV
  fini à 10:45). L'app montre à part, en gris, les « autres heures libres » (qui laissent un
  trou) pour les exceptions.
- Sans employé choisi sur le site, tous les RDV comptent (comme `hasConflict` à la réservation).
- Nécessite une nouvelle version de l'app (TestFlight) pour la partie app.

### Fait le 11 novembre 2026 (branche `claude/beautiful-edison-u9lm2z`, PR à fusionner)
- **Nom du salon comme expéditeur des SMS** (`sms.js` `smsSenderName` / `senderFor`) :
  activé par `TWILIO_ALPHA_SENDER=true` dans Render (désactivé par défaut = rien ne change).
  Seulement pour les numéros suisses (+41) et du Liechtenstein (+423) ; les autres pays
  gardent `TWILIO_PHONE_NUMBER`. Si Twilio refuse le nom, le SMS repart depuis le numéro.
  Règles Twilio : 11 caractères max, lettres sans accents / chiffres / espaces.
  Le client **ne peut pas répondre** à ces SMS. L'alerte au propriétaire part en « Kreno ».
  Portail pro → Crédits SMS : champ « Nom affiché comme expéditeur » (visible seulement si activé).
- **Réglages SMS** (`PUT /sms-settings`) : seuls les champs envoyés sont modifiés
  (l'app mobile n'efface plus le nom d'expéditeur ni le reste).
- **Badge « Télécharger dans l'App Store »** sur la page d'accueil (carte app + bas de page),
  badge officiel Apple en français (`saas/images/app-store-badge-fr.svg`). **Caché** tant que
  `APP_STORE_URL` est vide dans `saas/js/app-links.js` : le jour J, coller le lien `apps.apple.com/...`.
- **SEO** : `kreno.ch/sitemap.xml` et `robots.txt` servaient d'anciens fichiers pointant vers
  `salonpro.osmodigital.ch` (le générateur dynamique n'était jamais appelé). Ils sont maintenant
  générés avec `https://kreno.ch` (ou `BASE_URL`) et listent les pages des salons actifs.
  `kreno.ch/faq` (annoncé dans le sitemap) renvoyait 404 : corrigé.
- **Textes** : confidentialité disait « disponible sur l'App Store et Google Play » → « pour iPhone » ;
  FAQ « application mobile » mentionne l'app iPhone.
  **Anti-hameçonnage** : noms de banques, TWINT, opérateurs, Poste, CFF, grandes marques, police
  jamais utilisés comme expéditeur (`isProtectedSenderName`, refusés à l'enregistrement, ignorés
  si c'est le nom du salon → « Kreno »). Changements de nom journalisés (`sms_sender_changed`).
  Un **employé** ne peut pas changer le nom d'expéditeur, le numéro ni l'alerte du propriétaire.
- **Flutter figé à 3.47.9** (CI GitHub + `codemagic.yaml`) : Flutter 3.50 (sorti le 10-11 nov.)
  déclare obsolète `package:flutter/material.dart` et faisait échouer la CI. Montée de version
  à faire volontairement plus tard (migration vers `material_ui`).
- Tests : **230 Jest** (nouveaux : `sms-sender`, `sms-settings`, `static-pages`).

### Fait pendant la session précédente
- **Réservation publique** : validation serveur (nom, prestation existante, date
  non passée, jours de fermeture), contrôle de conflit avec la durée **du serveur**
  (avant : double réservation possible), garde-fous sur le paiement en ligne.
- **Routeur** : la route la plus spécifique gagne (`/bookings/ical` ne marchait pas).
- **SMS** : messages GSM-7 en 1 segment (les emojis faisaient payer 2 SMS),
  chaque SMS réserve un crédit de façon atomique avant l'envoi (remboursé si échec),
  crédits achetés conservés au renouvellement, par défaut **seul le rappel J-1**
  part par SMS (confirmation par email). Packs : **100/12, 300/33, 600/60 CHF**.
  Admin : bouton « + Offrir » des SMS.
- **Heure suisse** : `process.env.TZ = 'Europe/Zurich'` au démarrage du serveur
  (Render tourne en UTC). Dates locales partout (`localDateStr` serveur,
  `localDateStr` site, `localYMD` portail pro). Rattrapage du rappel le jour même
  si le serveur dormait la veille. Fermetures (vacances) décalées d'un jour sur
  le site : corrigé.
- **Popup de réservation sur le site d'un salon** : `website/embed.js`
  (`<script src="https://kreno.ch/embed.js">` + liens vers `kreno.ch/s/<slug>`,
  option `?service=`). Seules les pages `/s/<slug>?embed=1` sont intégrables.
- **Import depuis WP Amelia / CSV** : `scripts/import-bookings.js` (simulation
  par défaut, `--commit` pour écrire) + guide `docs/MIGRATION_AMELIA.md`.
- **App mobile** : planning du jour dans l'ordre, « prochain RDV » correct,
  bande de dates sur aujourd'hui, prix du forfait retiré, **boutons de paiement
  externe retirés** (risque de refus Apple), bouton **« Supprimer mon compte »**
  (demande enregistrée, email à `ADMIN_EMAIL` et à l'utilisateur, traitement
  sous 30 jours, visible dans l'admin), **iPhone uniquement** pour la v1.
- **Android** : `build.gradle.kts` lit `android/key.properties` (avant : release
  signée avec la clé debug).
- **Page d'accueil** : faux témoignages, « +150 salons », « 4,9/5 », « −70 % »,
  « Planity prend 20 % » et « sans carte bancaire » supprimés (loi LCD) ; remplacés
  par des faits vérifiables. Champ « domaine personnalisé » (non fonctionnel)
  retiré du portail pro.
- **Forfaits alignés partout** : Starter 39 CHF = vous + 1 employé ;
  Pro 59 CHF = vous + 5 (200 SMS/mois) ; Premium 89 CHF = illimité (400 SMS/mois).
- **Admin** : bouton « 🍎 Compte démo App Store » (`POST /api/admin/demo-seed`)
  qui recrée `demo@kreno.ch` / `demo1234` sans terminal.
- **App Store** : 6 captures 1320×2868 de la vraie app dans
  `docs/appstore/screenshots/` + fiche complète `docs/appstore/FICHE_APP_STORE.md`
  (textes dans les limites, notes pour Apple, confidentialité).
- `package-lock.json` resynchronisé (manquait `firebase-admin`), fichiers de debug
  supprimés.

## 2. Infrastructure

| Élément | État |
|---|---|
| Hébergement | **Render gratuit** (service `barberpro-saa`, `barberpro-saa.onrender.com`). S'endort après 15 min sans visite. Fabio ne veut pas payer Starter (~7 $/mois) pour l'instant. |
| Domaine | `kreno.ch` chez **Hostinger** : A → 216.24.57.1 (Render), `www` → CNAME onrender. Emails Hostinger. Pas de sous-domaines `admin.`/`pro.` : l'admin est sur `kreno.ch/admin`, le portail pro sur `kreno.ch/pro`. |
| Base | MongoDB (Atlas), `MONGODB_URI` dans Render. |
| SMS | Twilio, prix réel Suisse **0,0769 $ / segment** (≈ 0,073 CHF). Seuil de perte du pack 600 : 0,102 $. |
| Emails | Resend. |
| Images | Cloudinary si `CLOUDINARY_*` configuré (sinon perdues au redémarrage : **à vérifier dans Render**). |
| Builds mobiles | Codemagic (`codemagic.yaml`), compte perso gratuit. Bundle iOS `ch.kreno.app`, Android `com.kreno.app`. |
| Déploiement | Render n'a pas déployé automatiquement une fois : vérifier « Auto-Deploy = Yes, branche main », sinon « Manual Deploy → Deploy latest commit ». |

## 3. Ce que Fabio doit faire (ses identifiants)

1. Render → Environment : ajouter `ADMIN_EMAIL` (son adresse) ; vérifier `CLOUDINARY_*` et `TWILIO_*`.
2. `kreno.ch/admin` → « 🍎 Compte démo App Store ».
3. UptimeRobot (ou cron-job.org) : surveiller `https://kreno.ch/api/health` toutes les 5 min (garde Render gratuit éveillé).
4. Codemagic → « iOS TestFlight » sur `main` → tester sur iPhone via TestFlight.
5. App Store Connect → soumettre avec la fiche et les captures.
6. Quand l'app est validée : envoyer le lien App Store → le coller dans `saas/js/app-links.js`
   (le badge est déjà en place, caché) + redéployer.
6 bis. (Optionnel) Nom du salon comme expéditeur SMS : Render → `TWILIO_ALPHA_SENDER=true`.
   Avant, envoyer un SMS de test : si le compte Twilio refuse les expéditeurs alphanumériques,
   les SMS repartent automatiquement depuis le numéro (rien ne se perd).
7. Client pilote (salon sur WP Amelia) : démo popup + app, puis migration
   (`docs/MIGRATION_AMELIA.md`). Migration gratuite + accompagnement.

## 4. Prochaines tâches possibles (côté code)

- ~~Badge App Store~~ (en place, caché, attend le lien) ; ~~expéditeur SMS = nom du salon~~ (fait,
  à activer). Si tous les clients sont suisses, le numéro Twilio pourrait ensuite être résilié
  (garder un numéro tant que des clients ont un portable étranger, ex. +33).
- E-mails de contact du site encore en `info@osmodigital.ch` (FAQ, CGU, confidentialité, 404) :
  à garder ou passer en `@kreno.ch` selon le choix de Fabio.
- FAQ : « assistance prioritaire … temps de réponse garanti sous 4h » (Premium) — engagement à
  confirmer ou retirer (règle : aucune affirmation non tenue).
- Publication Android / Google Play (fichier `google-services.json`, compte Play 25 $,
  captures Android comme pour iOS).
- Plus de tests (≈ 20 % de `server.js` couvert ; beaucoup d'anciens tests sont permissifs).
- Render Starter dès qu'il y a des clients payants.

## 5. À savoir pour travailler

- **Tests backend** : `mongodb-memory-server` ne peut pas télécharger MongoDB dans
  le bac à sable. Lancer MongoDB via Docker (`dockerd &` puis
  `docker run -d --name kreno-mongo -p 27017:27017 mongo:7`) et
  `TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npx jest --forceExit`.
  Les workers Jest sont en `TZ=Europe/Zurich` (`tests/global-setup.js`).
  **Sur le PC Windows de Fabio** (pas de Docker) : `npx jest --forceExit --runInBand`
  (mongodb-memory-server télécharge MongoDB ; en parallèle, ~75 tests échouent par lenteur).
- **Flutter** n'est pas installé par défaut : télécharger le SDK stable
  (storage.googleapis.com est accessible). Build web pour captures :
  `flutter build web --release --no-web-resources-cdn`.
- **kreno.ch est bloqué** par le réseau du bac à sable par défaut. Un environnement
  cloud « barberpro-saa » (autorise kreno.ch + `npm install` au démarrage) a été
  créé : le choisir pour vérifier la production.
- Chromium/Playwright préinstallés ; pour les ressources Google (polices, CanvasKit)
  lancer Chromium avec le proxy `HTTPS_PROXY` et `ignoreHTTPSErrors`.
- Branche de travail : `claude/beautiful-edison-u9lm2z` (repartir de `origin/main`).
  Fabio demande en général de fusionner lui-même ou dit « fusionne ».
- Règles produit décidées : rappel SMS seul par défaut ; pas de lien de paiement
  dans l'app ; aucune affirmation marketing non vérifiable ; demandes de
  suppression de compte traitées à la main sous 30 jours.
