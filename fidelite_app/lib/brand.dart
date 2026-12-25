import 'package:flutter/material.dart';

/// Tout ce qui dépend de la marque est ici. Nom et couleurs choisis, logo provisoire :
/// changer ce fichier (et les polices dans pubspec.yaml) suffit à habiller toute l'app.
/// Le nom sous l'icône se change dans ios/Runner/Info.plist et AndroidManifest.xml.
abstract final class Brand {
  static const name = 'Fidelmo';

  /// Boutons, toujours avec un texte noir.
  static const accent = Color(0xFFF99BBC);
  static const onAccent = ink;
  static const pale = Color(0xFFFFE4EE);
  static const faint = Color(0xFFFFF0F5);
  static const ink = Color(0xFF1D1420);

  /// Réservé au logo : trop peu contrasté pour du texte.
  static const logo = Color(0xFFE0457F);
  static const muted = Color(0xFF665C69);
  static const line = Color(0xFFE6E0E6);
  static const error = Color(0xFFB3101F);
  static const surface = Colors.white;

  /// Couleurs proposées pour la carte du commerce.
  static const cardColors = ['#F99BBC', '#1D1420', '#D7263D', '#1F7A5A', '#2F5BEA', '#7A3E1D', '#E59F00', '#5B4B9A'];

  static ThemeData theme() {
    final scheme = ColorScheme.fromSeed(seedColor: accent).copyWith(
      primary: accent,
      onPrimary: onAccent,
      surface: surface,
      onSurface: ink,
    );
    const shape = RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(16)));
    const label = TextStyle(fontFamily: 'Brand', fontSize: 17, fontWeight: FontWeight.w700);
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      fontFamily: 'Brand',
      scaffoldBackgroundColor: surface,
      appBarTheme: const AppBarTheme(backgroundColor: surface, foregroundColor: ink, elevation: 0, scrolledUnderElevation: 0),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: accent, foregroundColor: onAccent, minimumSize: const Size.fromHeight(60), shape: shape, textStyle: label),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: ink, minimumSize: const Size.fromHeight(54), shape: shape, side: const BorderSide(color: line, width: 1.5), textStyle: label),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(foregroundColor: ink, minimumSize: const Size(48, 48), textStyle: label.copyWith(fontSize: 16)),
      ),
      inputDecorationTheme: const InputDecorationTheme(
        filled: true,
        fillColor: faint,
        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 17),
        floatingLabelStyle: TextStyle(fontFamily: 'Brand', color: ink),
        border: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(14)), borderSide: BorderSide.none),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(14)), borderSide: BorderSide(color: ink, width: 1.5)),
      ),
      snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: ink),
    );
  }
}

/// Le F rose, dans le style du K de Kreno, et le nom à côté. Provisoire : pour un autre dessin,
/// remplacer assets/images/mark.png.
class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.height = 36});
  final double height;

  @override
  Widget build(BuildContext context) => Semantics(
        label: Brand.name,
        excludeSemantics: true,
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Row(mainAxisSize: MainAxisSize.min, spacing: height * .24, children: [
            Image.asset('assets/images/mark.png', height: height),
            Text(Brand.name.toLowerCase(),
                textScaler: TextScaler.noScaling,
                style: TextStyle(fontSize: height * .92, height: 1, fontWeight: FontWeight.w700, letterSpacing: -height * .03, color: Brand.ink)),
          ]),
        ),
      );
}
