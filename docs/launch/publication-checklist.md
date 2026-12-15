# Checklist de publication — Kreno (TestFlight Divio, App Store, Play Store, web)

> Audit réalisé la nuit du 29→30 nov. 2026 (branche `night/store`). Statuts : **fait** / **à faire** / **à décider**.
> Propriétaire : **Fabio** (action humaine : comptes Apple/Google, saisie dans App Store Connect) ou **Claude** (code/doc).
> Les preuves sont données en `fichier:ligne`.

## 0. Ce qui est déjà bon

- Bundle id iOS `ch.kreno.app` cohérent : `barber_app/ios/Runner.xcodeproj/project.pbxproj:380`, `codemagic.yaml` (ios_signing), `ios/ExportOptions.plist`, `ios/Runner/GoogleService-Info.plist`.
- `ITSAppUsesNonExemptEncryption = false` **déjà présent** : `barber_app/ios/Runner/Info.plist:9-10` : plus de question « conformité export » à chaque build.
- Descriptions d'usage présentes (galerie `Info.plist:5-6`, appareil photo `:7-8`), en français, précises. Pas de micro, localisation, contacts ni tracking : pas de pop-up ATT.
- Push : `Runner.entitlements` = `aps-environment production`; `UIBackgroundModes` fetch + remote-notification; `AppDelegate.swift` demande l'autorisation et enregistre APNs; `GoogleService-Info.plist` présent (projet `kreno-11e21`).
- ATS : aucune exception (`NSAppTransportSecurity` absent) : HTTPS uniquement, bon réglage (API en `https://kreno.ch`).
- iPhone uniquement (`TARGETED_DEVICE_FAMILY = 1`, pbxproj:361) : pas de captures iPad.
- Suppression de compte dans l'app : bouton `settings_screen.dart:526`, caché en mode admin, route `POST /api/pro/account/delete-request` (`server.js:848`) qui prévient l'admin par e-mail et confirme au demandeur.
- Pages en ligne (GET 200 le 29 nov.) : `/privacy`, `/support`, `/terms` (=`/cgu`), `/robots.txt`, `/sitemap.xml`.
- `dacutzz` et `dacutzz-demo` renvoient `<meta name="robots" content="noindex, nofollow">` (`server.js:3989`) et sont absents du sitemap.
- Aucun achat in-app, aucun prix ni lien d'achat dans l'app pour un utilisateur normal (les prix des plans n'apparaissent que dans l'écran admin, `admin_salons_screen.dart:10`).

## 1. Constats à traiter (par gravité)

| # | Gravité | Constat | Preuve | Action | Qui |
|---|---|---|---|---|---|
| 1 | 🟠 | **Pas de mentions légales / impressum** (404 sur `/mentions-legales`, `/impressum`, `/cgv`). Le footer n'a que CGU + Confidentialité. En Suisse (LCD art. 3 al.1 let. s) un site commercial doit indiquer identité, adresse, e-mail. La politique cite « Osmo Digital, Suisse » sans adresse ni IDE. | `saas/privacy.html` section 1 ; footer `saas/index.html` | Créer `/impressum` (raison sociale, adresse, n° IDE, e-mail) et le lier au footer. **À décider** : entité légale à afficher. | Fabio (infos) puis Claude |
| 2 | 🟠 | **Le sitemap public contient des salons de test** (`test7`, `beaute-test`, `beauty`, `elite-barber-paris`...) car non flaggés `hideFromSearch`/`demoSeed`; `kreno-demo` (compte de revue Apple) y est aussi. | `curl https://kreno.ch/sitemap.xml` ; filtre `server.js:697` | Dans l'admin : cocher « masquer des moteurs de recherche » (ou désactiver) sur les salons de test et `kreno-demo`. | Fabio |
| 3 | 🟡 | La **politique de confidentialité** (maj 16 mai 2026) ne mentionne pas la **suppression de compte depuis l'app** (30 j). Apple apprécie la cohérence. | `saas/privacy.html:201` | Ajouter une phrase « Réglages > Supprimer mon compte, traité sous 30 jours » + nouvelle date. Non fait ici pour ne pas entrer en conflit avec la branche sécurité qui peut toucher le web. | Claude |
| 4 | 🟡 | Texte SMS plan Starter : « aucun SMS inclus, **rechargez à la demande** » = légère incitation à un achat externe (guideline 3.1.1). Pas de bouton, ni lien, ni prix : risque faible mais évitable. | `settings_screen.dart:900` | Reformuler : « Plan Essentiel : aucun SMS inclus. » (écran visuel : à faire par l'agent UI.) | Claude |
| 5 | 🟡 | Lien **« Accès admin »** visible sur l'écran de login : un relecteur Apple peut le tester, voir « mot de passe admin » et poser des questions (2.3.1 fonctionnalité cachée). | `login_screen.dart:325-330` | Recommandé : le masquer derrière un appui long (logo ou version). Sinon le mentionner dans les notes de revue. | Claude (après merge UI) |
| 6 | 🟡 | **Mot de passe démo public** `demo@kreno.ch` / `demo1234` dans le repo et dans la copie. OK pour la revue Apple (salon fictif), mais lisible par quiconque voit le repo. | `docs/launch/app-store-copy.md`, `scripts/seed-demo.js:24-25` | Acceptable. Changer le mot de passe si le repo devient public. Vérifier que la démo n'envoie ni SMS ni e-mail réels. | Fabio |
| 7 | 🟡 | **Versions** : `--build-name=1.0.0` fixe + `--build-number=$BUILD_NUMBER` (Codemagic, incrémenté seul) : **OK pour TestFlight** (Apple exige seulement un build number unique par version). Chaque version **publiée** sur l'App Store devra avoir un build-name supérieur (1.0.1, 1.1.0). « Kreno v1.0.0 » est écrit en dur dans les réglages. | `codemagic.yaml` (3 workflows), `pubspec.yaml:19`, `settings_screen.dart` (texte version) | Garder 1.0.0 jusqu'à la 1re soumission ; changer dans les workflows iOS+Android avant la suivante. | Claude |
| 8 | 🟡 | Pas de `PrivacyInfo.xcprivacy` côté app (Runner). Les plugins récents embarquent le leur donc l'upload passe en général; Apple peut envoyer un mail d'avertissement (ITMS-91053). | `find barber_app/ios -iname "PrivacyInfo*"` : vide | Si un mail d'avertissement arrive, ajouter un manifeste. Non bloquant. | Claude |
| 9 | 🟠 | **Android : `google-services.json` absent du repo** (volontaire), décodé depuis la variable Codemagic `GOOGLE_SERVICES_JSON`. L'**applicationId Android est `com.kreno.app`** alors que l'iOS est `ch.kreno.app` : le JSON doit contenir une app Android `com.kreno.app`, sinon le build échoue. | `barber_app/android/app/build.gradle.kts:49`, `codemagic.yaml` (Inject google-services.json) | Vérifier dans Firebase qu'une app Android `com.kreno.app` existe; encoder son JSON en base64 dans Codemagic. **À décider** : le nom de paquet est définitif une fois publié. | Fabio |
| 10 | 🟢 | **Android SDK** : `minSdk`/`targetSdk` viennent de Flutter 3.47.9 (`build.gradle.kts:52-53`) : minSdk 24, targetSdk 36 (>= 35 exigé par Google Play en 2026). Conforme. | `FlutterExtension.kt` du SDK installé | Revérifier si Flutter est rétrogradé. | - |
| 11 | 🟠 | **Signature Android** : sans `key.properties`, le build retombe sur la clé **debug** ; un AAB signé en debug est **refusé** par Google Play. Dans Codemagic le keystore est injecté (groupe `android_signing`) donc OK. | `build.gradle.kts:60` | Ne jamais téléverser un AAB construit hors Codemagic. Sauvegarder le keystore (perte = plus de mises à jour). | Fabio |
| 12 | 🟡 | **Cookies** : bannière `saas/js/cookie.js` (clé `kreno_cookie_consent`) + politique section 9 (aucun traceur publicitaire) : cohérent nLPD. Mais Google Fonts chargées depuis `fonts.googleapis.com` = IP envoyée à Google (US), non citée. | `saas/index.html:31-33`, `saas/privacy.html:220-224` | Citer Google Fonts dans la politique ou héberger les polices. | Claude / Fabio (décision) |
| 13 | 🟡 | **4.2 fonctionnalité minimale / 5.1.1 app avec login seulement** : pas d'inscription dans l'app. Accepté pour un outil B2B avec compte démo et explication que le compte se crée sur kreno.ch. | `app-store-copy.md` | Texte de notes de revue prêt en §3. | Fabio |
| 14 | 🟡 | `support@kreno.ch` est cité dans la fiche App Store mais `/support` et la politique affichent `info@kreno.ch`. | `app-store-copy.md`, `saas/faq.html` | Vérifier que `support@kreno.ch` reçoit du courrier, sinon corriger la fiche. | Fabio |

## 2. TestFlight : test externe pour Divio (objectif : utilisable le 7 déc.)

**Délai** : le 1er build soumis à un groupe *externe* passe en **Beta App Review** (souvent 24-48 h, parfois plus la 1re fois). Soumettre **au plus tard lun. 30 nov. / mar. 1er déc.**
**Filet de sécurité sans revue** : ajouter Divio comme **testeur interne** (Utilisateurs et accès, rôle Developer/Customer Support, max 100). Aucun délai Apple, mais il faut l'inviter avec son Apple ID dans l'équipe.

Pré-requis :
1. ☐ Build iOS vert dans Codemagic, visible dans App Store Connect > Kreno > TestFlight (workflow `ios-testflight`, `submit_to_testflight: true`, groupe `Beta Testers`). **à vérifier** — Fabio
2. ☐ Build « Prêt à tester » (aucune question export : clé `false`). **à vérifier** — Fabio

Étapes App Store Connect (externe) — Fabio :
3. ☐ TestFlight > **Informations de test** : description bêta (« Application de gestion de salon pour Da Cutzz : rendez-vous, clients, équipe, notifications »); e-mail de commentaires (adresse qui existe vraiment); coordonnées de contact (prénom, nom, téléphone, e-mail); **Connexion requise** cochée avec un compte (donner `demo@kreno.ch` / `demo1234`, pas le compte réel de Divio); notes de revue (§3).
4. ☐ Tests externes > **Nouveau groupe** (ex. « Da Cutzz ») > ajouter le build 1.0.0 (build N).
5. ☐ Ajouter Divio par **e-mail de son Apple ID** (préférer à un lien public).
6. ☐ **Soumettre pour examen**. Apple demande : « Quoi tester », compte de démo, contact, pas de contenu illicite. Pas de captures ni de classification d'âge pour la bêta.
7. ☐ Une fois « Approuvé » : Divio installe l'app **TestFlight**, accepte l'invitation, installe Kreno (iOS 13+). Chaque build expire après **90 jours**.
8. ☐ Divio se connecte avec **son** compte propriétaire (`dacutzz`) et accepte les notifications.
9. ☐ Contrôle : le push arrive (le token FCM s'enregistre; `aps-environment=production` convient à TestFlight).
10. ☐ Jour J : `TWILIO_TEST_MODE=false` (voir CLAUDE.md). — Fabio

## 3. Texte « Notes pour le relecteur » (App Store Connect / TestFlight)

```
Kreno est une application B2B destinée aux professionnels (salons de coiffure,
barbiers) qui ont déjà un compte Kreno créé sur https://kreno.ch. L'app ne
propose ni inscription ni achat (l'abonnement se gère sur le site web).
Compte de démonstration d'un salon fictif pré-rempli :
  Identifiant : demo@kreno.ch / Mot de passe : demo1234
Suppression de compte : Réglages > Supprimer mon compte (traitée sous 30 jours).
Notifications push : prévenir d'une nouvelle réservation.
Le compte démo n'envoie aucun SMS ni e-mail réel.
```
À vérifier avant soumission : que le seed démo (`scripts/seed-demo.js` / `POST /api/admin/demo-seed`) a bien été relancé en production et que le login démo fonctionne (**non testé : écrire en prod était interdit cette nuit**).

## 4. Soumission App Store (publication publique)

| ☐ | Élément | Statut | Qui |
|---|---|---|---|
| ☐ | Icône 1024x1024 sans transparence (`Assets.xcassets/AppIcon`) | à vérifier | Fabio |
| ☐ | Captures 6.9" et 6.5" (guide : `docs/launch/screenshot-guide.md`), iPhone seul | à faire (après refonte UI) | Fabio |
| ☐ | Nom, sous-titre, mots-clés, description (`docs/launch/app-store-copy.md`) | rédigé, à coller | Fabio |
| ☐ | URL assistance `https://kreno.ch/support`, confidentialité `https://kreno.ch/privacy`, marketing `https://kreno.ch` | fait (200) | Fabio |
| ☐ | Questionnaire confidentialité (`docs/launch/privacy-disclosures.md`) : pas de suivi; Diagnostics à trancher | à faire | Fabio |
| ☐ | Classification d'âge 4+ ; catégorie Productivité/Affaires | à décider | Fabio |
| ☐ | Compte démo + notes de revue (§3) | à faire | Fabio |
| ☐ | Suppression de compte dans l'app (5.1.1(v)) | fait | - |
| ☐ | Export compliance | fait (clé `false`) | - |
| ☐ | App gratuite, aucun achat in-app | fait | - |
| ☐ | Masquer « Accès admin » derrière un appui long (#5) | à décider | Claude |
| ☐ | Reformuler le texte SMS Starter (#4) | à faire | Claude |
| ☐ | Mentionner la suppression in-app dans `/privacy` (#3) | à faire | Claude |
| ☐ | Build soumis = build testé par Divio (pas de régression) | à faire | Fabio |
| ☐ | Sortie « manuelle » après approbation (choisir la date) | à décider | Fabio |

## 5. Play Store

| ☐ | Élément | Statut | Qui |
|---|---|---|---|
| ☐ | Compte développeur Google (25 USD, vérification d'identité). Un compte **personnel** récent doit faire un **test fermé de 12 testeurs pendant 14 jours** avant la production : à vérifier dans la console | à décider (perso ou organisation) | Fabio |
| ☐ | Nom de paquet `com.kreno.app` (définitif) | à décider | Fabio |
| ☐ | `GOOGLE_SERVICES_JSON` dans Codemagic avec l'app Android `com.kreno.app` (#9) | à faire | Fabio |
| ☐ | Groupe Codemagic `android_signing` + sauvegarde du keystore | à vérifier | Fabio |
| ☐ | Workflow `android-release` produit l'AAB; activer **Play App Signing** | à faire | Fabio |
| ☐ | Target API >= 35 (Flutter 3.47.9 : 36) | fait | - |
| ☐ | Fiche : description, icône 512, bannière 1024x500, captures téléphone, politique de confidentialité | à faire | Fabio |
| ☐ | « Sécurité des données » (mêmes réponses qu'Apple) + **URL web de suppression de compte** exigée par Google : créer `/account-deletion` (ou y renvoyer depuis `/support`) | à faire | Claude (page) / Fabio (formulaire) |
| ☐ | Permissions : seulement INTERNET dans le manifeste principal (+ celles des plugins push) | fait | - |
| ☐ | Questionnaire de classification du contenu | à faire | Fabio |

## 6. Web / juridique (nLPD)

| ☐ | Élément | Statut | Qui |
|---|---|---|---|
| ☐ | Politique de confidentialité nLPD/RGPD | fait (`saas/privacy.html`), à compléter (#3, #12) | Claude |
| ☐ | CGU | fait (`/terms`, `/cgu`) | - |
| ☐ | **Mentions légales / impressum** (#1) | à faire | Fabio (infos) + Claude |
| ☐ | **CGV** (prix, résiliation, remboursement; OIP) : les CGU suffisent-elles ? | à décider | Fabio |
| ☐ | Bannière cookies | fait (`cookie.js`) | - |
| ☐ | Liste des sous-traitants (Render, MongoDB Atlas, Stripe, Resend, Twilio, Cloudinary, Firebase) | fait dans la politique | - |
| ☐ | `robots.txt` + `sitemap.xml` | fait (200) | - |
| ☐ | Nettoyer le sitemap des salons de test (#2) | à faire | Fabio |
| ☐ | `dacutzz` en noindex jusqu'au 7 déc. | fait (vérifié) | - |
| ☐ | **7 déc. : retirer `hideFromSearch` de `dacutzz`** (admin) pour l'indexer; garder `dacutzz-demo` caché | à faire jour J | Fabio |
| ☐ | Après indexation : soumettre le sitemap dans Google Search Console | à faire | Fabio |
| ☐ | SEO `/s/:slug` : title, description, OpenGraph, canonical, JSON-LD LocalBusiness (`server.js:3988-4015`) | fait | - |
| ☐ | Google Fonts en local ou mentionnées (#12) | à décider | Claude |
| ☐ | E-mails `info@`/`support@` fonctionnels, SPF/DKIM/DMARC (Resend) | à vérifier | Fabio |

## 7. Ordre conseillé

1. Lun. 30 nov. : build iOS vert, TestFlight > Informations de test (§2), groupe externe « Da Cutzz », **Soumettre Beta App Review**. En parallèle, inviter Divio en testeur **interne** si possible (accès immédiat).
2. Mar.-mer. : vérifier l'approbation; tester avec le compte démo (push, création de RDV).
3. Jeu.-ven. : Divio installe l'app avec son vrai compte.
4. Dim. 6 / lun. 7 déc. : `TWILIO_TEST_MODE=false`, retirer `hideFromSearch` de `dacutzz`, tester `/s/dacutzz`.
5. Ensuite : impressum, sitemap, textes (#3/#4/#5), soumission App Store publique puis Play Store.
