# App Fidjo (logo provisoire)

App à part pour les commerces qui veulent seulement la fidélité : restaurants, kebabs, cafés, barbiers,
salons, instituts. Elle s'ouvre sur le scanner. Même serveur, mêmes comptes et mêmes données que Kreno.

- **Tampons** : un scan ajoute un tampon, la carte pleine donne la récompense.
- **Points** : après le scan, on saisit le montant payé ; le client échange ses points contre une récompense.

## Changer le nom, les couleurs, le logo

| Quoi | Où |
|---|---|
| Nom et couleurs dans l'app, logo | `lib/brand.dart` |
| Police | `assets/fonts/` et `pubspec.yaml` |
| Nom sous l'icône | `ios/Runner/Info.plist` (CFBundleDisplayName), `android/app/src/main/AndroidManifest.xml` (label), `web/manifest.json` |
| Icône | `ios/Runner/Assets.xcassets/AppIcon.appiconset`, `android/app/src/main/res/mipmap-*` |
| Identifiant | `ch.kreno.fidelite` (iOS `project.pbxproj`, Android `build.gradle.kts`). **Définitif dès la première publication**, neutre exprès : le garder tant que la marque « Fidjo » n'est pas vérifiée, puis le fixer. |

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
Les cartes contiennent le lien `/pro?carte=<id>` ; l'app lit ce lien quel que soit le domaine.
