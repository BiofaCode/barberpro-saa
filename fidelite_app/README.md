# App Fidelmo (logo provisoire)

App à part pour les commerces qui veulent seulement la fidélité : restaurants, kebabs, cafés, barbiers,
salons, instituts. Elle s'ouvre sur le scanner. Même serveur, mêmes comptes et mêmes données que Kreno.

- **Tampons** : un scan ajoute un tampon, la carte pleine donne la récompense.
- **Points** : après le scan, on saisit le montant payé ; le client échange ses points contre une récompense.

## Changer le nom, les couleurs, le logo

| Quoi | Où |
|---|---|
| Nom et couleurs dans l'app | `lib/brand.dart` |
| Logo | `assets/images/mark.png` |
| Police | `assets/fonts/` et `pubspec.yaml` |
| Nom sous l'icône | `ios/Runner/Info.plist` (CFBundleDisplayName), `android/app/src/main/AndroidManifest.xml` (label), `web/manifest.json` |
| Icône | `ios/Runner/Assets.xcassets/AppIcon.appiconset`, `android/app/src/main/res/mipmap-*` |
| Identifiant | `ch.fidelmo.app` (iOS `project.pbxproj`, Android `build.gradle.kts` et dossier `kotlin/`). **Définitif dès la première publication** ; rien n'est encore créé chez Apple ni Google. |

## iPhone

Codemagic, workflow `fidelmo-testflight` (à lancer à la main) : compile, signe et envoie sur App Store Connect
pour les testeurs internes. Les préparatifs sont en commentaire dans `codemagic.yaml`.

## Lancer

```bash
flutter pub get
flutter run                                              # serveur de production
flutter run --dart-define=API_URL=http://localhost:3000  # serveur local
flutter analyze && flutter test
```

## Côté serveur

`lib/loyalty-points.js` (points) et, dans `server.js`, `POST /api/pro/salon/:id/clients/:id/loyalty/scan`.
L'app a besoin d'un serveur à jour : déployer le serveur avant de distribuer l'app.
`GET …/clients/:id/loyalty/history` (historique), `GET …/loyalty/month` (chiffres du mois), page `/carte/<nom>/affiche` (affiche A4).
Les cartes contiennent le lien `/pro?carte=<id>` ; l'app lit ce lien quel que soit le domaine.
