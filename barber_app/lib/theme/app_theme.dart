import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// Style de l'app : fond neutre, encre foncée, traits fins. La couleur du salon
/// est réservée à ce qui se touche ou à ce qui est sélectionné.
/// Pas de dégradé, pas d'ombre colorée, pas d'emoji décoratif.
class AppTheme {
  // ── Couleur du salon ─────────────────────────────────────
  static const Color defaultPrimary = Color(0xFF5850E8);
  static final ValueNotifier<Color> primaryNotifier =
      ValueNotifier(defaultPrimary);

  static Color? colorFromHex(String? hex) {
    if (hex == null) return null;
    final clean = hex.startsWith('#') ? hex.substring(1) : hex;
    if (clean.length != 6) return null;
    final value = int.tryParse(clean, radix: 16);
    if (value == null) return null;
    return Color(0xFF000000 | value);
  }

  /// Aplat (bouton principal, jour choisi). Jamais pour du texte sur fond
  /// clair : voir [primaryText].
  static Color get primary => primaryNotifier.value;

  /// Texte et icônes posés sur [primary].
  static Color get onPrimary => onColor(primary);

  /// La couleur du salon, foncée juste assez pour rester lisible en texte sur
  /// blanc (un rose ou un jaune vif ne l'est pas).
  static Color get primaryText => readable(primary);

  /// Fond très léger dans la couleur du salon.
  static Color get primaryLight => tint(primary);

  static double contrast(Color a, Color b) {
    final la = a.computeLuminance(), lb = b.computeLuminance();
    return (la > lb ? la + 0.05 : lb + 0.05) / (la > lb ? lb + 0.05 : la + 0.05);
  }

  static Color onColor(Color background) =>
      contrast(background, Colors.white) >= 3.5 ? Colors.white : textPrimary;

  static Color readable(Color color) {
    final hsl = HSLColor.fromColor(color);
    var l = hsl.lightness;
    var c = color;
    while (contrast(c, bgMain) < 4.5 && l > 0) {
      l = (l - 0.02).clamp(0.0, 1.0);
      c = hsl.withLightness(l).toColor();
    }
    return c;
  }

  static Color tint(Color color) =>
      Color.alphaBlend(color.withAlpha(31), bgCard);

  // ── Surfaces ─────────────────────────────────────────────
  static const Color bgMain    = Color(0xFFF4F4F5); // fond des écrans
  static const Color bgCard    = Color(0xFFFFFFFF); // panneaux
  static const Color bgSurface = Color(0xFFEDEDEF); // champs, contrôles

  // ── Texte ────────────────────────────────────────────────
  static const Color textPrimary   = Color(0xFF17171A);
  static const Color textSecondary = Color(0xFF4C4C53);
  static const Color textMuted     = Color(0xFF6B6B73);

  // ── Traits ───────────────────────────────────────────────
  static const Color border     = Color(0xFFE1E1E4);
  static const Color borderDark = Color(0xFFC9C9CE);

  // ── États ────────────────────────────────────────────────
  static const Color success = Color(0xFF1B7A4B);
  static const Color warning = Color(0xFF9A5B00);
  static const Color error   = Color(0xFFC0322B);
  static const Color star    = Color(0xFFE0A100);

  // ── Coins ────────────────────────────────────────────────
  static const double radius      = 10; // panneaux, boutons, champs
  static const double radiusSmall = 6;  // étiquettes, petits boutons
  static const double radiusSheet = 16; // haut des feuilles

  // ── Typographie ──────────────────────────────────────────
  // Archivo est embarquée dans l'app (assets/google_fonts) : pas de
  // téléchargement, et ses chiffres ont tous la même largeur (heures, prix).
  /// À appeler avant le premier écran, sinon les textes sont mesurés avec une
  /// autre police et peuvent être coupés.
  static Future<void> loadFonts() async {
    try {
      await GoogleFonts.pendingFonts([
        for (final w in [FontWeight.w400, FontWeight.w500, FontWeight.w600, FontWeight.w700])
          body(fontWeight: w),
      ]);
    } catch (e) {
      debugPrint('Polices non chargées : $e');
    }
  }

  static TextStyle body({
    double? fontSize,
    FontWeight? fontWeight,
    FontStyle? fontStyle,
    Color? color,
    double? letterSpacing,
    double? height,
    TextDecoration? decoration,
    Color? decorationColor,
  }) =>
      GoogleFonts.archivo(
        fontSize: fontSize,
        fontWeight: fontWeight,
        fontStyle: fontStyle,
        color: color,
        letterSpacing: letterSpacing,
        height: height,
        decoration: decoration,
        decorationColor: decorationColor,
      );

  /// Titres d'écran, noms et montants mis en avant.
  static TextStyle display({
    double? fontSize,
    FontWeight fontWeight = FontWeight.w700,
    Color? color,
    double? letterSpacing,
    double? height,
  }) =>
      GoogleFonts.archivo(
        fontSize: fontSize,
        fontWeight: fontWeight,
        color: color,
        letterSpacing: letterSpacing ?? (fontSize == null ? null : fontSize * -0.012),
        height: height,
      );

  /// Panneau standard : fond blanc, trait fin.
  static BoxDecoration get panel => BoxDecoration(
        color: bgCard,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: border),
      );

  // ── Thème ─────────────────────────────────────────────────
  static ThemeData themeFor(Color primary) {
    final onPrimary = onColor(primary);
    final primaryText = readable(primary);
    final buttonShape =
        RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius));

    return ThemeData(
      brightness: Brightness.light,
      scaffoldBackgroundColor: bgMain,
      primaryColor: primary,
      colorScheme: ColorScheme.light(
        primary: primary,
        onPrimary: onPrimary,
        secondary: textPrimary,
        surface: bgCard,
        onSurface: textPrimary,
        outline: borderDark,
        outlineVariant: border,
        error: error,
      ),
      textTheme: GoogleFonts.archivoTextTheme(
        const TextTheme(
          displayLarge:   TextStyle(color: textPrimary,   fontWeight: FontWeight.w700),
          displayMedium:  TextStyle(color: textPrimary,   fontWeight: FontWeight.w600),
          headlineLarge:  TextStyle(color: textPrimary,   fontWeight: FontWeight.w600),
          headlineMedium: TextStyle(color: textPrimary,   fontWeight: FontWeight.w600),
          headlineSmall:  TextStyle(color: textPrimary,   fontWeight: FontWeight.w500),
          titleLarge:     TextStyle(color: textPrimary,   fontWeight: FontWeight.w600),
          titleMedium:    TextStyle(color: textPrimary,   fontWeight: FontWeight.w500),
          titleSmall:     TextStyle(color: textSecondary, fontWeight: FontWeight.w500),
          bodyLarge:      TextStyle(color: textPrimary),
          bodyMedium:     TextStyle(color: textSecondary),
          bodySmall:      TextStyle(color: textMuted),
          labelLarge:     TextStyle(color: textPrimary,   fontWeight: FontWeight.w600),
        ),
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: bgMain,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        titleTextStyle: display(color: textPrimary, fontSize: 20),
        iconTheme: const IconThemeData(color: textPrimary),
      ),
      cardTheme: CardThemeData(
        color: bgCard,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(radius),
          side: const BorderSide(color: border),
        ),
      ),
      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: primary,
        foregroundColor: onPrimary,
        elevation: 0,
        highlightElevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
      progressIndicatorTheme: ProgressIndicatorThemeData(color: primary),
      tabBarTheme: TabBarThemeData(
        dividerColor: border,
        indicatorColor: textPrimary,
        labelColor: textPrimary,
        unselectedLabelColor: textMuted,
        labelStyle: body(fontWeight: FontWeight.w600, fontSize: 13),
        unselectedLabelStyle: body(fontWeight: FontWeight.w500, fontSize: 13),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith(
            (s) => s.contains(WidgetState.selected) ? onPrimary : Colors.white),
        trackColor: WidgetStateProperty.resolveWith(
            (s) => s.contains(WidgetState.selected) ? primary : borderDark),
        trackOutlineColor: const WidgetStatePropertyAll(Colors.transparent),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: textPrimary,
        contentTextStyle: body(color: Colors.white, fontSize: 14),
        behavior: SnackBarBehavior.floating,
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: bgCard,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        titleTextStyle: display(color: textPrimary, fontSize: 18),
        contentTextStyle: body(color: textSecondary, fontSize: 14, height: 1.4),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: bgCard,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: const BorderSide(color: borderDark),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: const BorderSide(color: borderDark),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: const BorderSide(color: textPrimary, width: 1.5),
        ),
        hintStyle: const TextStyle(color: textMuted),
        labelStyle: const TextStyle(color: textSecondary),
        floatingLabelStyle: const TextStyle(color: textPrimary),
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: primary,
          foregroundColor: onPrimary,
          elevation: 0,
          shadowColor: Colors.transparent,
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
          shape: buttonShape,
          textStyle: body(fontWeight: FontWeight.w600, fontSize: 15),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: textPrimary,
          side: const BorderSide(color: borderDark),
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
          shape: buttonShape,
          textStyle: body(fontWeight: FontWeight.w600, fontSize: 15),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: primaryText,
          shape: buttonShape,
          textStyle: body(fontWeight: FontWeight.w600, fontSize: 14),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: border,
        thickness: 1,
      ),
      chipTheme: ChipThemeData(
        backgroundColor: bgCard,
        selectedColor: textPrimary,
        labelStyle: body(color: textSecondary, fontSize: 13),
        shape:
            RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
        side: const BorderSide(color: border),
      ),
    );
  }

  static ThemeData get theme => themeFor(defaultPrimary);
}
