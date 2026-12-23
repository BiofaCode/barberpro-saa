import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

/// Initiales d'une personne (deux lettres au plus), sur fond neutre.
class InitialsAvatar extends StatelessWidget {
  final String name;
  final double size;

  const InitialsAvatar(this.name, {super.key, this.size = 44});

  static String initials(String name) {
    final words = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    if (words.isEmpty) return '?';
    return [words.first, if (words.length > 1) words.last]
        .map((w) => w.characters.first)
        .join()
        .toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: const BoxDecoration(color: AppTheme.bgSurface, shape: BoxShape.circle),
      child: Text(
        initials(name),
        style: AppTheme.body(
            fontSize: size * 0.34, fontWeight: FontWeight.w600, color: AppTheme.textSecondary),
      ),
    );
  }
}
