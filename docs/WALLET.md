# Carte de fidélité dans Apple Wallet et Google Wallet

Tout est **inactif tant que les variables ci-dessous ne sont pas dans Render**. Sans elles,
les boutons « Ajouter à … Wallet » n'apparaissent pas et les liens répondent 404.
La carte de fidélité elle-même doit aussi être activée par le salon (portail pro → Clients).

## Ce que voit le client
- Page de sa carte (`/fidelite/<client>/<signature>`) et email de confirmation :
  boutons « Ajouter à Apple Wallet » / « Ajouter à Google Wallet » (Android en premier sur Android).
- Après chaque visite terminée, récompense offerte ou correction ±1, la carte se met à jour
  toute seule (`walletRefresh` dans `server.js`). Sur iPhone, le champ « Prochaine récompense »
  a un `changeMessage` : iOS affiche « Plus qu'un tampon avant : Coupe offerte » sur l'écran verrouillé.

## Apple Wallet

Variables Render :

| Variable | Contenu |
|---|---|
| `APPLE_PASS_TYPE_ID` | ex. `pass.ch.kreno.fidelite` |
| `APPLE_TEAM_ID` | Team ID du compte Apple Developer (10 caractères) |
| `APPLE_PASS_CERT` | certificat « Pass Type ID » en PEM (ou PEM encodé en base64) |
| `APPLE_PASS_KEY` | clé privée correspondante en PEM (ou base64) |
| `APPLE_PASS_KEY_PASSPHRASE` | optionnel, si la clé est chiffrée |
| `APPLE_WWDR_CERT` | certificat Apple WWDR **G4** en PEM (apple.com/certificateauthority) |

Étapes (une seule fois) :
1. developer.apple.com → Certificates, Identifiers & Profiles → Identifiers → **+** → *Pass Type IDs*
   → description « Kreno fidélité », identifiant `pass.ch.kreno.fidelite`.
2. Certificates → **+** → *Pass Type ID Certificate* → choisir l'identifiant → envoyer la demande
   de certificat (CSR) → télécharger `pass.cer`.
3. Convertir `pass.cer` en PEM : `openssl x509 -inform DER -in pass.cer -out pass.pem`.
4. Mettre les variables dans Render.

Service web (appelé par les iPhone) : `https://kreno.ch/api/wallet/apple/v1/...`
(inscription, liste des cartes modifiées, carte à jour, journal). Les inscriptions sont dans la
collection `walletRegistrations`. Notifications : APNs production avec le même certificat.

## Google Wallet

Variables Render :

| Variable | Contenu |
|---|---|
| `GOOGLE_WALLET_ISSUER_ID` | Issuer ID (Google Pay & Wallet Console) |
| `GOOGLE_WALLET_SA_JSON` | clé JSON du compte de service (texte brut ou base64) |

Étapes (une seule fois) :
1. pay.google.com/business/console → Google Wallet API → créer le compte émetteur (Issuer ID).
2. console.cloud.google.com → créer un projet → activer **Google Wallet API** → créer un compte
   de service → créer une clé JSON.
3. Dans la Wallet Console → Utilisateurs → inviter l'email du compte de service (rôle Développeur).
4. Tant que Google n'a pas validé le compte (« publishing access »), seuls les comptes de test
   peuvent ajouter la carte. Demander l'accès dans la console une fois la carte testée.

Une classe par salon (`<issuer>.kreno_salon_<id>`), un objet par client (`<issuer>.kreno_client_<id>`),
créés au moment où le client ajoute la carte ; ensuite mis à jour par `PATCH`.

## Retour arrière
Supprimer les variables dans Render : les boutons disparaissent. Les cartes déjà ajoutées
restent dans les téléphones mais ne se mettent plus à jour.

## Look de la carte

Couleurs, icône et logo viennent du salon (Mon Salon) : voir `lib/wallet/theme.js`. Un logo PNG à fond
transparent rend le mieux. Une carte déjà ajoutée prend le nouveau look à sa prochaine mise à jour (nouveau
tampon, ou changement de logo, de couleurs ou de réglages).

## Changer `JWT_SECRET` sans casser les cartes déjà envoyées

Dans Render → Environment, en un seul enregistrement :

1. Créer `CARDS_OLD_SECRET` avec la valeur actuelle de `JWT_SECRET`.
2. Mettre une nouvelle valeur aléatoire dans `JWT_SECRET`, puis « Save and deploy ».

Les comptes doivent se reconnecter une fois. Les cartes déjà envoyées continuent de marcher ; les nouvelles
utilisent la nouvelle clé. L'ancienne clé ne peut ni signer une carte, ni ouvrir une session.

Ce qui reste possible si l'ancienne clé a fuité : avec elle ET l'identifiant d'un client (24 caractères
aléatoires), voir la carte de ce client (nom, tampons), sans rien pouvoir modifier. Supprimer `CARDS_OLD_SECRET`
ferme cette possibilité ; les anciens liens reçus par e-mail ou SMS cessent alors de marcher.
