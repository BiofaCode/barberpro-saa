# Bascule Da Cutzz → Kreno — mode d'emploi pas à pas

> Pour : Fabio. Bascule le **lundi 7 décembre 2026** (salon fermé le lundi → une journée entière pour vérifier).
> Salon Kreno : `dacutzz` (Divio seul). Ottilie garde son système (co-labs) : on ne touche pas à ses réservations.
> Principe : **une seule porte d'entrée à la fois**. Jusqu'au 7, les clients réservent sur Amelia ; à partir du 7, sur Kreno.
> Si quelque chose cloche : retour arrière en 2 minutes (section 5), aucun RDV perdu.

Liens utiles :

| Quoi | Où |
|---|---|
| Page de réservation | https://kreno.ch/s/dacutzz |
| Portail pro (compte de Divio) | https://kreno.ch/pro |
| Console admin Kreno | https://kreno.ch/admin |
| Santé du serveur | https://kreno.ch/api/health (doit afficher `"status":"ok"`) |
| Serveur | dashboard.render.com → service **salonpro** |
| Site WordPress | hPanel Hostinger → dacutzz.ch (Gestionnaire de fichiers, phpMyAdmin, WordPress admin) |
| Code de bascule du site | `docs/demo/kreno-dacutzz.php` (même code que `docs/demo/wordpress-golive-snippet.html`) |
| Requête d'export Amelia | `docs/migration/amelia-export.sql` |

---

## 0. Avant tout (une seule fois)

1. **Fusionner la PR « bascule Da Cutzz »** sur GitHub (elle contient l'option `--utc` et les corrections de l'import).
2. Sur ton PC, ouvrir **PowerShell** et mettre à jour le dossier de travail :
   ```powershell
   cd C:\Users\fabio\CascadeProjects\barber-salon\.worktrees\production-launch
   git pull
   ```
   C'est ce dossier (il contient déjà le fichier `.env` qui donne accès à la base) qu'on utilise pour tous les imports.
   Sans ce `git pull`, l'option `--utc` n'existe pas et les heures seraient décalées d'1 h.

---

## 1. J-7 → J-1 (lundi 30 nov. → dimanche 6 déc.)

### 1.1 Vrai test SMS (lun 30 nov. ou mar 1er déc.)

⚠️ `TWILIO_TEST_MODE` est un réglage **du serveur entier** : en le passant à `false`, **tous** les salons
peuvent envoyer de vrais SMS (tant qu'ils ont des crédits).

1. **Vérifier que seuls les vrais salons ont des crédits** : https://kreno.ch/admin → liste des salons →
   colonne crédits SMS. Doivent être à **0** : `kreno-demo`, `maison-lea`, `te-maire-spa`, `test-3`
   (déjà faits le 24 nov.) **et aussi `dacutzz-demo`** (il contient les vrais clients de Divio importés pour la démo :
   un SMS d'annulation partirait chez un vrai client). S'il reste des crédits sur un salon de test : le noter,
   et demander à Claude de les remettre à 0 (pas de bouton « retirer » dans l'admin).
2. **Render** : dashboard.render.com → **salonpro** → **Environment** → ligne `TWILIO_TEST_MODE` → **Edit** →
   valeur `false` → **Save Changes** (le serveur redémarre tout seul, ~2 min ; https://kreno.ch/api/health doit
   répondre à nouveau).
3. **Crédits SMS de Divio** : se connecter sur https://kreno.ch/pro avec le compte `dacutzz` → menu **SMS** →
   **Pack 100 SMS — CHF 15** → **Acheter** → payer (Stripe est en **mode réel** : c'est un vrai paiement).
   Retour sur la page : le solde doit afficher **100**.
   *(Alternative gratuite : admin → carte Da Cutzz → « + Offrir » → 100. Décision ci-dessous.)*
4. Dans la même page **SMS → Préférences d'envoi** : laisser **« SMS rappel J-1 »** coché ;
   pour le test, cocher aussi **« SMS de confirmation »** → **Enregistrer les préférences**.
5. **Réserver avec ton propre téléphone** sur https://kreno.ch/s/dacutzz (page cachée de Google mais accessible)
   pour **après-demain** (un jour où Divio travaille : mar–sam). Mets ton nom + « TEST ».
   - Tout de suite : email de confirmation + **SMS de confirmation**. Solde : 99.
   - **Le lendemain entre 8 h et 9 h** : email + **SMS de rappel**. Solde : 98.
   - ⚠️ Si tu réserves pour *demain*, le rappel part **dans l'heure** (pas à 8 h) — c'est normal.
6. **Twilio** : console.twilio.com → **Billing** → vérifier le **solde** (Balance) et activer **Auto-recharge**
   (ex. recharger 20 USD quand on descend sous 10 USD). Regarder **Monitor → Logs → Messaging** : tes 2 SMS
   doivent être « Delivered ».
7. Remettre **« SMS de confirmation »** décoché (par défaut : seul le rappel part en SMS, la confirmation part
   par email gratuitement) → Enregistrer. **Annuler le RDV test** dans l'app (il est dans l'agenda de Divio).

Si un SMS n'arrive pas : Render → salonpro → **Logs** → chercher `SMS` ou `Twilio` → envoyer la ligne d'erreur à Claude.

### 1.2 Divio teste l'app (TestFlight) — dès que possible

1. App Store Connect → **Kreno** → **TestFlight** → groupe de testeurs → **ajouter** `colab.dacutzz@outlook.com`.
2. Divio installe l'app **TestFlight** (App Store), ouvre l'email d'invitation → **Installer** Kreno.
3. ⚠️ **Avant de lui donner ses identifiants : changer le mot de passe** (Enzo connaît l'actuel) :
   https://kreno.ch/admin → carte **Da Cutzz** → **🔑 MDP** → saisir un nouveau mot de passe → OK.
   Le donner à Divio **de vive voix ou par SMS**, pas dans un email avec l'identifiant.
4. Divio se connecte (email `colab.dacutzz@outlook.com` + nouveau mot de passe) et vérifie : son agenda,
   bloquer un créneau, ses horaires (mar 9:45-18, mer 9:45-19:30, jeu 9-19:30, ven 9-19, sam 8:15-17:15).

### 1.3 Import d'essai Amelia (mer 2 ou jeu 3 déc.)

Même procédure que l'import final (section 2) **avec `--commit`**. But : voir l'agenda réel dans l'app, vérifier les
heures et les noms. L'import est **rejouable** : le refaire le 6 et le 7 ne crée pas de doublons (il met à jour).
Les clients ne reçoivent **rien** (ni email, ni SMS).

### 1.4 Questions à poser à Divio (avant le jeu 3 déc.)

- **Soin capillaire + massage** : 20 CHF ou 30 CHF ? (Kreno affiche actuellement 30 CHF / 20 min.)
- **Barbe seule** (15 min) : la proposer en ligne ? (Elle existe dans Kreno mais est désactivée.)
- **Congés fin décembre / janvier** : quelles dates ? (Kreno ne connaît que le 25 déc.) → à saisir dans l'app
  (ou portail pro) **avant le 7** pour que personne ne réserve ces jours-là.
- Envoie-t-il aujourd'hui des **rappels SMS** avec Amelia ? (Décide du réglage « rappels » de l'import, voir 2.4.)
- Les clients qui voudront **annuler un ancien RDV Amelia** : il est d'accord pour les annuler lui-même dans
  l'app Kreno quand il reçoit le mail d'annulation d'Amelia ?

---

## 2. Import Amelia → Kreno (essai, puis dim. 6 déc. soir, puis lun. 7 déc. matin)

### 2.1 Exporter depuis Amelia (phpMyAdmin)

1. hPanel Hostinger → site **dacutzz.ch** → **Bases de données** → **phpMyAdmin** → **Entrer dans phpMyAdmin**.
2. À gauche, cliquer sur la base du WordPress (une seule base en général).
   Vérifier que les tables s'appellent `wp_amelia_...`. Si elles commencent autrement (ex. `wpxy_amelia_...`),
   remplacer `wp_` par ce préfixe dans la requête (5 endroits).
3. Onglet **SQL** → coller **tout** le contenu de `docs/migration/amelia-export.sql` → **Exécuter**.
4. En haut du résultat, noter le total : « Affichage des lignes 0 - 24 (**N** au total) ». → **N = nombre de RDV exportés.**
5. En bas du résultat : **Opérations sur les résultats de la requête → Exporter**.
   - Méthode : **Personnalisée**. Format : **CSV** (pas « CSV pour MS Excel »).
   - Cocher **« Mettre les noms des colonnes en première ligne »** (sinon l'import refuse le fichier).
   - **Exécuter** → un fichier se télécharge.
6. Renommer le fichier téléchargé en **`rdv.csv`** et le déplacer dans
   `C:\Users\fabio\CascadeProjects\barber-salon\.worktrees\production-launch\`
   (le même dossier que celui de l'étape 0).

La requête est en lecture seule : elle ne modifie rien dans Amelia.

### 2.2 Simulation (n'écrit rien)

```powershell
cd C:\Users\fabio\CascadeProjects\barber-salon\.worktrees\production-launch
node scripts/import-bookings-csv.js --salon dacutzz --file rdv.csv --utc
```

Lire le résultat :

```
🔎 SIMULATION (rien écrit — ajouter --commit) — salon Da Cutzz (heures converties UTC → Suisse)
   Nouveaux : 41 | Mis à jour : 0 | Inchangés : 0 | Ignorés : 2
   👀 Aperçu (à comparer avec le calendrier Amelia — mêmes heures ?) :
      - 2026-12-08 09:45 — Jean Dupont — Coupe + barbe
      ...
```

Contrôles, dans cet ordre :

1. **Les heures** (le plus important) : ouvrir le calendrier Amelia (WordPress → Amelia → Calendrier) et comparer
   les 5 RDV de l'« Aperçu ». Ils doivent être **à la même heure**.
   - Toutes décalées d'**1 h de moins** que dans Amelia → relancer **avec** `--utc` (tu l'as oublié).
   - Toutes décalées d'**1 h de plus** → Amelia stocke déjà l'heure suisse : relancer **sans** `--utc`.
   - Noter le bon choix et l'utiliser à chaque import.
2. **Les comptes** : Nouveaux + Mis à jour + Inchangés + Ignorés (+ En double) = **N** (le total phpMyAdmin).
   « Ignorés » = lignes sans date/heure/nom (un avertissement indique le n° de ligne) — normalement 0.
3. **« Prestataires non reconnus »** : s'il cite un autre nom que Divio (ex. ancienne fiche d'Ottilie), ces RDV
   sont **ignorés automatiquement** (ils ne sont pas de Divio). S'il cite Divio lui-même (nom très différent dans
   Amelia), ne PAS continuer : renommer Divio dans Kreno comme dans Amelia (ou me demander), puis relancer.
4. **« Prestations absentes du catalogue Kreno »** : le RDV est importé quand même avec son nom Amelia.
   Pas bloquant (majuscules, accents, « + » et ordre des mots sont déjà ignorés). Pour relier un nom Amelia à une
   prestation Kreno, créer un fichier `map.json` (ex. `{ "Coupe coiffage (-15 ans)": "Jeunes -15 ans : Coupe + coiffage" }`)
   et ajouter `--map map.json` à la commande.
5. **« 🚨 chevauchements »** : un RDV Amelia tombe sur un RDV déjà dans Kreno (ex. ton RDV test). À vérifier à la main.

### 2.3 Import réel

Même commande + `--commit` :

```powershell
node scripts/import-bookings-csv.js --salon dacutzz --file rdv.csv --utc --commit
```

Doit afficher `✅ IMPORT EFFECTUÉ` avec les mêmes chiffres que la simulation.
Vérifier dans l'app (ou https://kreno.ch/pro → Réservations) : 3 RDV au hasard (jour, heure, client, prestation).
Relancer la même commande une 2e fois → doit afficher « Nouveaux : 0 » (preuve qu'il n'y a pas de doublons).

### 2.4 Rappels des RDV importés — décision

Par défaut l'import **n'envoie aucun rappel Kreno** pour les RDV venant d'Amelia, parce qu'Amelia (qui reste
installé) continue d'envoyer ses propres rappels pour ces RDV. Rien à changer si Amelia envoyait déjà des rappels.
Si au contraire tu veux que Kreno envoie les rappels (email + SMS) des RDV importés : il faut couper les rappels
d'Amelia (Amelia → Notifications) et ajouter `--reminders` au dernier import du jour J : les nouveaux RDV ET ceux
déjà importés (à partir d'après-demain ; demain est exclu car Amelia a pu déjà envoyer le sien) recevront le rappel
Kreno. Recommandation : **laisser par défaut**.

---

## 3. J-1 — dimanche 6 décembre (soir, ~30 min)

1. Import (section 2) **avec `--commit`** : c'est la répétition générale.
2. Préparer le fichier `kreno-dacutzz.php` (dans le dépôt : `docs/demo/kreno-dacutzz.php`). Vérifier qu'à la ligne
   `var TEST_SEULEMENT = false;` il y a bien **false**.
3. *(Optionnel mais conseillé — répétition sur le vrai site sans risque)* : copier le fichier avec
   `TEST_SEULEMENT = true` dans `public_html/wp-content/mu-plugins/` (voir 4.4) → ouvrir
   https://dacutzz.ch/?kreno=golive sur ton téléphone → tester tous les boutons (liste en 4.5) → les visiteurs, eux,
   voient toujours Amelia. Le lendemain il suffira de remplacer `true` par `false` (Gestionnaire de fichiers →
   clic droit → Modifier).
4. Charger le téléphone, avoir sous la main : accès hPanel Hostinger, WordPress admin, Render, MongoDB Atlas, Stripe.
5. Envoyer le message à Divio (section 7).

---

## 4. Jour J — lundi 7 décembre (salon fermé)

| Heure | Action | Durée |
|---|---|---|
| 08:00 | Contrôles de départ (4.1) | 5 min |
| 08:15 | Fermer Amelia aux nouvelles réservations (4.2) | 10 min |
| 08:30 | Dernier import (4.3) | 15 min |
| 09:00 | Brancher Kreno sur dacutzz.ch (4.4) | 10 min |
| 09:15 | Tester chaque bouton + 1 vraie réservation (4.5) | 20 min |
| 09:45 | Rendre la page visible sur Google (4.6) | 5 min |
| 10:00 | Liens Google / Instagram (4.7) + prévenir Divio | 15 min |
| journée | Surveillance (4.8) | 5 min / 2 h |

### 4.1 Contrôles de départ (08:00)
- https://kreno.ch/api/health répond.
- Render → salonpro → **Logs** : pas de rafale d'erreurs rouges.
- https://kreno.ch/s/dacutzz s'ouvre, les prestations et horaires sont justes, les congés de Divio sont saisis.
- Crédits SMS de Divio > 0 (portail pro → SMS).

### 4.2 Fermer Amelia aux nouvelles réservations, sans la désinstaller (08:15)
On garde Amelia **installée et active** : ses rappels et ses liens d'annulation des anciens RDV continuent de marcher.
1. WordPress admin → **Amelia → Employés** → **Divio** → onglet **Jours de congé** (Days Off) → ajouter
   « Passage à Kreno » du **07.12.2026** au **31.12.2027** → Enregistrer. Amelia n'a alors plus aucun créneau libre.
2. **Amelia → Paramètres → Rôles → Clients** : désactiver la possibilité pour les clients de **reprogrammer**
   (rescheduling) leurs RDV. *(L'annulation peut rester permise. Libellés exacts à vérifier dans ta version 9.9.)*
3. Ne pas toucher aux notifications d'Amelia (sauf décision 2.4).

### 4.3 Dernier import (08:30)
Amelia étant fermé, plus aucun RDV ne peut y entrer : c'est l'import définitif.
Section 2 complète (export → simulation → `--commit`). Le RDV le plus récent pris sur Amelia (dimanche soir / lundi
matin) doit apparaître dans Kreno. **Après aujourd'hui, ne plus relancer l'import** : il écraserait les modifications
que Divio fait dans Kreno sur ces RDV (ex. un RDV déplacé dans l'app reviendrait à l'heure d'Amelia).

### 4.4 Brancher Kreno sur dacutzz.ch (09:00)
Aujourd'hui, le mu-plugin `kreno-demo.php` active la démo seulement avec `?kreno=demo`. On le remplace.

**Méthode recommandée — Gestionnaire de fichiers Hostinger** :
1. hPanel → **Sites web** → dacutzz.ch → **Gestionnaire de fichiers**.
2. Aller dans `public_html/wp-content/mu-plugins/`.
3. Clic droit sur `kreno-demo.php` → **Renommer** → `kreno-demo.php.off` (la démo s'éteint ; un fichier qui ne finit pas
   par `.php` est ignoré par WordPress).
4. **Téléverser** `kreno-dacutzz.php` (depuis `docs/demo/` du dépôt), ou s'il est déjà là en mode test :
   clic droit → **Modifier** → `var TEST_SEULEMENT = true;` → `false` → Enregistrer.
5. Vider le cache : hPanel → dacutzz.ch → **Performance / Cache** → **Vider le cache** (le site passe par le CDN
   Hostinger). Dans WordPress, si un plugin de cache existe, le vider aussi.

**Alternative — WPCode** (si tu préfères tout faire dans WordPress) : WordPress admin → **Code Snippets → Header & Footer**
→ zone **Footer** → coller tout le contenu de `docs/demo/wordpress-golive-snippet.html` → Enregistrer.
⚠️ N'utiliser **qu'une** des deux méthodes (pas les deux en même temps).

Ce que fait le code (vérifié sur le site en ligne le 30 nov.) :
- « Réserver avec le Coiffeur Barber », la carte **Coiffeur Barber** de la fenêtre « Choisissez votre professionnel » et le
  bouton de **/prestations-homme/** → **popup Kreno** sur le site. Amelia ne s'ouvre plus jamais.
- La carte **Coiffeuse** et le bouton de **/prestations-femme/** → site d'Ottilie (co-labs), nouvel onglet.
- « Réserver maintenant » (en-tête, menu mobile) : sur l'accueil → la fenêtre de choix ; sur les autres pages → retour à
  l'accueil avec la fenêtre de choix ouverte. *(Aujourd'hui ces boutons ne font rien sur les sous-pages.)*
- Si Kreno ne répond pas : le visiteur est envoyé sur https://kreno.ch/s/dacutzz ; si tout est en panne, le numéro du salon
  reste affiché sur le site.

### 4.5 Tester (09:15) — sur ton téléphone, en navigation privée
- [ ] Accueil → « Réserver avec le Coiffeur Barber » → popup Kreno (pas Amelia).
- [ ] Accueil → « Réserver maintenant » (en-tête) → fenêtre de choix → **Coiffeur Barber** → popup Kreno.
- [ ] Même fenêtre → **Coiffeuse** → site co-labs d'Ottilie.
- [ ] Menu mobile (burger) → « Réserver maintenant » → fenêtre de choix.
- [ ] /prestations-homme/ → bouton du bas → popup Kreno.
- [ ] /prestations-femme/ → bouton du bas → co-labs.
- [ ] /prestations-homme/ → « Réserver maintenant » (en-tête) → accueil avec la fenêtre de choix ouverte.
- [ ] **Vraie réservation** (ton nom + « TEST ») pour mardi → email reçu → le RDV apparaît dans l'app de Divio
      (+ notification) → **l'annuler** dans l'app.
- [ ] Même test sur ordinateur.

Un bouton ouvre encore Amelia ou ne fait rien → noter lequel (page + texte du bouton) → si c'est un bouton important,
retour arrière (section 5) et envoyer l'info à Claude.

### 4.6 Rendre la page visible sur Google (09:45)
Le salon a un réglage `hideFromSearch: true` (page cachée aux moteurs de recherche). Il n'y a **pas de bouton**
dans l'admin pour le retirer : on le fait dans la base.
1. https://cloud.mongodb.com → ton projet → **Browse Collections** (Data Explorer).
2. Base de Kreno → collection **salons** → filtre `{ "slug": "dacutzz" }` → **Apply**.
3. Sur le document : icône **crayon** (Edit) → survoler la ligne `hideFromSearch` → **poubelle** (supprimer le champ)
   → **Update**.
4. Vérifier : https://kreno.ch/s/dacutzz → clic droit → « Afficher le code source » → la ligne
   `<meta name="robots" content="noindex, nofollow">` ne doit **plus** apparaître.
Pas urgent : si ça bloque, ça peut attendre (ça ne change rien aux réservations).

### 4.7 Liens externes (10:00)
- **Google Business Profile** (fiche Google de Da Cutzz) → lien de réservation / site → `https://kreno.ch/s/dacutzz`
  (ou garder `https://dacutzz.ch`, qui ouvre maintenant Kreno).
- **Instagram** `@da_cutzz` / `@dacutzz_official` : lien en bio → idem. (À faire par Divio s'il gère ses comptes.)
- Envoyer le message de lancement à Divio (section 7) s'il ne l'a pas déjà.

### 4.8 Surveillance le jour J et la première semaine
Toutes les 2 h le 7, puis matin et soir le reste de la semaine :
- **App / portail pro** : de nouveaux RDV arrivent (source « website ») ; pas de RDV à des heures bizarres.
- **Render → salonpro → Logs** : chercher `Erreur`, `error`, `❌`, `SMS`. Quelques lignes isolées = normal ;
  une rafale = prévenir Claude.
- **Mardi 8 déc. entre 8 h et 9 h** : les RDV Kreno de mercredi reçoivent leur rappel ; le solde SMS baisse d'autant.
- **Solde SMS** (portail pro → SMS) : 1 crédit par rappel. 100 crédits ≈ 100 RDV. Racheter un pack avant 20.
- **Twilio** : solde OK (auto-recharge active).
- **Emails d'annulation Amelia** reçus par Divio (anciens RDV) → il annule le même RDV dans l'app Kreno.

---

## 5. Retour arrière en 2 minutes

Quand : la popup ne s'ouvre pas, les réservations n'arrivent pas, ou Divio veut revenir en arrière.

1. Hostinger → Gestionnaire de fichiers → `public_html/wp-content/mu-plugins/` → renommer `kreno-dacutzz.php`
   → `kreno-dacutzz.php.off`. *(Méthode WPCode : supprimer le bloc du Footer.)* → **Vider le cache**.
   → les boutons ouvrent de nouveau Amelia (et la démo reste éteinte).
2. WordPress → Amelia → Employés → Divio → **Jours de congé** → supprimer « Passage à Kreno » → Enregistrer.
   → Amelia propose de nouveau des créneaux.
3. Vérifier en navigation privée que « Réserver avec le Coiffeur Barber » ouvre Amelia.

**Les RDV pris sur Kreno entre-temps ne sont pas perdus** : ils restent dans Kreno (app, portail pro), les clients ont
leur email de confirmation et recevront leur rappel Kreno. Divio les honore normalement. Seule action : **bloquer ces
créneaux dans Amelia** pour qu'ils ne soient pas revendus — portail pro → Réservations (filtrer à partir du 7 déc.)
→ pour chacun, créer un RDV ou un congé sur ce créneau dans Amelia. La première semaine, ce sont quelques RDV.
Pendant un retour arrière, **ne pas** relancer l'import (sens unique Amelia → Kreno, ça n'aide pas ici).

---

## 6. Facturation : abonnement 40 CHF/mois (Stripe Payment Link)

Le salon a été créé dans l'admin (actif sans paiement). On facture à part, avec un lien de paiement Stripe récurrent.
Kreno n'en dépend pas : si le paiement échoue, le salon continue de marcher (à gérer à la main).

1. https://dashboard.stripe.com → vérifier en haut que **« Mode test » est désactivé** (on est en **live**).
2. **Catalogue de produits** → **+ Ajouter un produit** :
   - Nom : `Kreno — abonnement Da Cutzz` ; Prix : **40.00 CHF** ; **Récurrent** ; Période : **Mensuelle** → **Ajouter le produit**.
3. **Liens de paiement** (Payment Links) → **+ Nouveau** → choisir ce produit (quantité 1, non modifiable) →
   cocher si souhaité « Collecter l'adresse » → **Créer le lien** → **Copier**.
4. Envoyer le lien à Divio (il paie avec sa carte ; le prélèvement se répète chaque mois au même jour).
   Date conseillée : premier paiement le 7 déc. (ou au 1er janvier si tu offres décembre — décision).
5. Quand il a payé : Stripe → **Clients** → Divio → noter l'identifiant d'abonnement (`sub_...`).
6. Le noter sur le salon : https://kreno.ch/admin → carte **Da Cutzz** → **📌 Notes** →
   `Payé par Stripe Payment Link 40 CHF/mois — sub_XXXX — début 07.12.2026 — client colab.dacutzz@outlook.com` → OK.
7. Le **plan** dans l'admin reste **pro** (toutes les fonctions). Le tableau de bord admin le compte à 49 CHF dans le MRR :
   c'est juste un affichage.

Bon à savoir : le paiement via ce lien passe aussi par le webhook Kreno, qui l'**ignore** (pas de salon associé) —
c'est normal et sans effet. Les crédits SMS ne sont **pas** rechargés automatiquement chaque mois pour Divio :
il rachète des packs (portail pro → SMS) ou tu lui en offres (admin → « + Offrir »).

---

## 7. Message pour Divio (à copier, à envoyer le dimanche 6 au soir)

> Salut Divio,
>
> Demain lundi 7 décembre, on passe ta prise de rendez-vous sur **Kreno**. Voilà ce qui change pour toi :
>
> **Sur ton site** : les boutons « Réserver » (côté barber) ouvrent maintenant Kreno au lieu d'Amelia. Tes clients ne
> voient presque pas la différence. Le bouton d'Ottilie ne change pas.
>
> **Ton agenda** : tous tes rendez-vous à venir pris sur Amelia sont déjà dans Kreno. Les nouveaux arrivent directement
> dans l'app Kreno, avec une notification sur ton téléphone.
>
> **Ta connexion** : app **Kreno** (via TestFlight) ou https://kreno.ch/pro
> — identifiant : colab.dacutzz@outlook.com
> — mot de passe : celui que je t'ai donné (tu peux le changer dans les réglages).
>
> **Tes clients** reçoivent un email de confirmation, et un **SMS de rappel la veille**.
>
> **Si un client appelle** pour prendre, déplacer ou annuler un RDV : fais-le directement dans l'app (bouton + / ouvrir le RDV).
> **Si tu reçois un mail d'Amelia** disant qu'un client a annulé un ancien RDV : annule le même RDV dans l'app Kreno
> (Amelia ne prend plus de nouveaux RDV, mais les anciens clients peuvent encore annuler par leur lien).
> **Si quelque chose ne marche pas** (popup qui ne s'ouvre pas, RDV bizarre) : appelle-moi tout de suite — je peux tout
> remettre comme avant en 2 minutes, sans perdre aucun rendez-vous.
>
> **Tes congés** : bloque-les dans l'app (comme ça personne ne peut réserver ces jours-là).
>
> À demain !
> Fabio

---

## 8. Checklist d'une page

**Avant (30 nov. → 6 déc.)**
- ☐ PR « bascule Da Cutzz » fusionnée + `git pull` dans `production-launch`
- ☐ Admin : 0 crédit SMS sur kreno-demo, maison-lea, te-maire-spa, test-3, **dacutzz-demo**
- ☐ Render : `TWILIO_TEST_MODE=false` + serveur redémarré
- ☐ Pack 100 SMS acheté (ou offert) sur `dacutzz` → solde 100
- ☐ Test SMS : confirmation reçue + rappel reçu à 8 h → RDV test annulé → « SMS de confirmation » décoché
- ☐ Twilio : solde OK + auto-recharge activée
- ☐ Divio ajouté sur TestFlight, app installée
- ☐ Mot de passe `dacutzz` changé (admin → 🔑 MDP) puis donné à Divio
- ☐ Réponses de Divio : soin capillaire 20/30 · barbe seule · congés déc./janv. saisis
- ☐ Import d'essai : heures identiques à Amelia (`--utc` oui/non noté : ____ )
- ☐ Dim. 6 : import `--commit` + `kreno-dacutzz.php` prêt (`TEST_SEULEMENT = false`) + message envoyé à Divio

**Jour J (lun. 7 déc.)**
- ☐ 08:00 kreno.ch/api/health OK, logs Render calmes
- ☐ 08:15 Amelia : congé Divio 07.12.2026 → 31.12.2027 + reprogrammation client désactivée
- ☐ 08:30 Dernier import : simulation (comptes = N, heures OK) → `--commit` → relance = « Nouveaux : 0 »
- ☐ 09:00 `kreno-demo.php` → `.off`, `kreno-dacutzz.php` en place, cache vidé
- ☐ 09:15 Tous les boutons testés (7 cases de 4.5) + réservation test reçue dans l'app → annulée
- ☐ 09:45 `hideFromSearch` supprimé (MongoDB Atlas) → plus de `noindex`
- ☐ 10:00 Google Business + Instagram → lien Kreno
- ☐ Stripe Payment Link 40 CHF/mois créé, envoyé, payé → noté dans 📌 Notes
- ☐ Surveillance : 12 h, 14 h, 16 h, 18 h (app, logs, solde SMS)
- ☐ Mar. 8 déc. 8-9 h : rappels SMS partis, solde en baisse

**En cas de problème** : `kreno-dacutzz.php` → `.off` + vider le cache + supprimer le congé Amelia (section 5).
