import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

/// Un chiffre du tableau de bord. S'utilise dans un [StatGrid].
class StatCard extends StatelessWidget {
  final String label;
  final String value;
  final String subtitle;
  final VoidCallback? onTap;

  const StatCard({
    super.key,
    required this.label,
    required this.value,
    required this.subtitle,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label,
                style: AppTheme.body(
                    fontSize: 13, fontWeight: FontWeight.w500, color: AppTheme.textSecondary)),
            const SizedBox(height: 8),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(value,
                  maxLines: 1,
                  style: AppTheme.display(fontSize: 24, color: AppTheme.textPrimary)),
            ),
            const SizedBox(height: 4),
            Text(subtitle, style: AppTheme.body(fontSize: 12, color: AppTheme.textMuted)),
          ],
        ),
      ),
    );
  }
}

/// Quatre chiffres dans un seul panneau, séparés par des traits fins.
class StatGrid extends StatelessWidget {
  final List<StatCard> cards;
  const StatGrid({super.key, required this.cards}) : assert(cards.length == 4);

  @override
  Widget build(BuildContext context) {
    Widget row(StatCard a, StatCard b) => IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: a),
              const VerticalDivider(width: 1),
              Expanded(child: b),
            ],
          ),
        );
    return Container(
      decoration: AppTheme.panel,
      clipBehavior: Clip.antiAlias,
      child: Material(
        color: Colors.transparent,
        child: Column(children: [
          row(cards[0], cards[1]),
          const Divider(height: 1),
          row(cards[2], cards[3]),
        ]),
      ),
    );
  }
}
