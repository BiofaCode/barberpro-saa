import 'package:flutter/material.dart';

/// Tout ce qui dépend de la marque est ici. Nom et couleurs choisis (marque à vérifier), logo provisoire :
/// changer ce fichier (et les polices dans pubspec.yaml) suffit à habiller toute l'app.
/// Le nom sous l'icône se change dans ios/Runner/Info.plist et AndroidManifest.xml.
abstract final class Brand {
  static const name = 'Fidjo';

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

/// Logo « fidjo » provisoire, tracé comme sur la maquette. Pour un logo définitif en image :
/// remplacer ce widget par un Image.asset.
class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.height = 36});
  final double height;

  @override
  Widget build(BuildContext context) => Semantics(
        label: Brand.name,
        child: CustomPaint(size: Size(height * _LogoPainter.box.width / _LogoPainter.box.height, height), painter: const _LogoPainter()),
      );
}

class _LogoPainter extends CustomPainter {
  const _LogoPainter();
  static const box = Rect.fromLTRB(244, 135, 562, 288);

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.height / box.height);
    canvas.translate(-box.left, -box.top);
    final line = Paint()
      ..color = Brand.ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = 21
      ..strokeCap = StrokeCap.round;
    final letters = Path()
      ..moveTo(299, 149.5) // f
      ..quadraticBezierTo(274, 149.5, 274, 174)
      ..lineTo(274, 248)
      ..moveTo(255, 189)
      ..lineTo(294, 189)
      ..moveTo(331, 189) // i
      ..lineTo(331, 248)
      ..addOval(Rect.fromCircle(center: const Offset(390, 219), radius: 29.5)) // d
      ..moveTo(420, 147)
      ..lineTo(420, 248)
      ..moveTo(461.5, 189) // j
      ..lineTo(461.5, 255)
      ..quadraticBezierTo(461.5, 277, 442, 277)
      ..addOval(Rect.fromCircle(center: const Offset(522, 219), radius: 29.5)); // o
    canvas.drawPath(letters, line);
    final dot = Paint()..color = Brand.logo;
    canvas.drawCircle(const Offset(331, 156), 13, dot);
    canvas.drawCircle(const Offset(461.5, 152), 17, dot);
  }

  @override
  bool shouldRepaint(_LogoPainter old) => false;
}
