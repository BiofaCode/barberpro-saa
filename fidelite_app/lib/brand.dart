import 'package:flutter/material.dart';

/// Tout ce qui dépend de la marque est ici. Le nom et les couleurs sont provisoires :
/// changer ce fichier (et les polices dans pubspec.yaml) suffit à habiller toute l'app.
/// Le nom sous l'icône se change dans ios/Runner/Info.plist et AndroidManifest.xml.
abstract final class Brand {
  static const name = 'Fidélité';

  static const accent = Color(0xFFE4152B);
  static const onAccent = Colors.white;
  static const ink = Color(0xFF151316);
  static const muted = Color(0xFF66616A);
  static const line = Color(0xFFE4E2E6);
  static const surface = Colors.white;

  /// Couleurs proposées pour la carte du commerce.
  static const cardColors = ['#E4152B', '#151316', '#1F7A5A', '#2F5BEA', '#7A3E1D', '#E59F00', '#C2447A', '#5B4B9A'];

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
          backgroundColor: ink, foregroundColor: Colors.white, minimumSize: const Size.fromHeight(58), shape: shape, textStyle: label),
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
        fillColor: Color(0xFFF5F4F6),
        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 17),
        border: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(14)), borderSide: BorderSide.none),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(14)), borderSide: BorderSide(color: ink, width: 1.5)),
      ),
      snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: ink),
    );
  }
}

/// Le tampon « +1 », logo provisoire et signe du tampon ajouté.
class PlusOne extends StatelessWidget {
  const PlusOne({super.key, this.size = 34});
  final double size;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
        child: Container(
          width: size,
          height: size,
          alignment: Alignment.center,
          decoration: const BoxDecoration(color: Brand.accent, shape: BoxShape.circle),
          child: Transform.rotate(
            angle: -0.14,
            child: Text('+1',
                textScaler: TextScaler.noScaling,
                style: TextStyle(color: Brand.onAccent, fontWeight: FontWeight.w800, fontSize: size * .5, height: 1, letterSpacing: -size * .02)),
          ),
        ),
      );
}

class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.color = Brand.ink, this.size = 32});
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [
        PlusOne(size: size),
        SizedBox(width: size * .28),
        Text(Brand.name, style: TextStyle(color: color, fontSize: size * .75, fontWeight: FontWeight.w800, letterSpacing: -.5)),
      ]);
}
