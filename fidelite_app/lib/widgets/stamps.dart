import 'dart:math';

import 'package:flutter/material.dart';

import '../brand.dart';
import '../models.dart';

/// La grille de tampons, la dernière case étant la récompense.
class StampGrid extends StatelessWidget {
  const StampGrid({super.key, required this.stamps, required this.required, this.color = Brand.ink, this.onColor = Colors.white, this.empty = Brand.muted, this.fresh});
  final int stamps, required;
  final Color color, onColor, empty;

  /// Couleur du dernier tampon quand il vient d'être ajouté.
  final Color? fresh;

  @override
  Widget build(BuildContext context) {
    final perRow = required <= 5 ? required : (required <= 12 ? (required / 2).ceil() : min(10, (required / 3).ceil()));
    // Le nombre de tampons est toujours écrit à côté : la grille est ignorée par les lecteurs d'écran.
    return ExcludeSemantics(
      child: LayoutBuilder(builder: (_, box) {
        final gap = perRow > 6 ? 6.0 : 10.0;
        final size = min(64.0, (box.maxWidth - gap * (perRow - 1)) / perRow);
        return SizedBox(
          width: size * perRow + gap * (perRow - 1),
          child: Wrap(spacing: gap, runSpacing: gap, children: [for (var i = 0; i < required; i++) _stamp(i, size - .01)]),
        );
      }),
    );
  }

  Widget _stamp(int i, double size) {
    final on = i < stamps, last = i == required - 1;
    final isFresh = fresh != null && i == stamps - 1;
    final fg = isFresh ? Brand.onAccent : onColor;
    return SizedBox.square(
      dimension: size,
      child: CustomPaint(
        painter: on ? null : _Dashed(empty.withValues(alpha: .55)),
        child: DecoratedBox(
          decoration: BoxDecoration(shape: BoxShape.circle, color: isFresh ? fresh : (on ? color : null)),
          child: last ? Icon(Icons.card_giftcard, size: size * .48, color: on ? fg : color) : (on ? Icon(Icons.check_rounded, size: size * .5, color: fg) : null),
        ),
      ),
    );
  }
}

class _Dashed extends CustomPainter {
  const _Dashed(this.color);
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.8;
    const n = 16;
    for (var i = 0; i < n; i++) {
      canvas.drawArc((Offset.zero & size).deflate(1), i * 2 * pi / n, pi / n * 1.1, false, paint);
    }
  }

  @override
  bool shouldRepaint(_Dashed old) => old.color != color;
}

/// Avancée vers la prochaine récompense (système de points).
class PointsBar extends StatelessWidget {
  const PointsBar({super.key, required this.card, this.color = Brand.ink, this.track = Brand.pale});
  final LoyaltyCard card;
  final Color color, track;

  @override
  Widget build(BuildContext context) {
    final next = card.next;
    return ExcludeSemantics(
      child: LinearProgressIndicator(
        value: next == null ? 1 : card.balance / next.points,
        minHeight: 14,
        borderRadius: BorderRadius.circular(7),
        color: color,
        backgroundColor: track,
      ),
    );
  }
}

/// La carte telle que le client la voit.
class CardPreview extends StatelessWidget {
  const CardPreview({super.key, required this.settings, this.logoUrl, this.card});
  final CardSettings settings;
  final String? logoUrl;

  /// Carte à montrer. Sans elle : un client à un peu plus de la moitié.
  final LoyaltyCard? card;

  LoyaltyCard get _sample => LoyaltyCard(
        stamps: (settings.required * .6).floor(),
        required: settings.required,
        balance: ((settings.rewards.firstOrNull?.points ?? 100) * .6).floor(),
        rewards: 0,
        reward: settings.reward,
        usesPoints: settings.usesPoints,
        catalog: settings.rewards,
      );

  @override
  Widget build(BuildContext context) {
    final look = settings.look;
    final card = this.card ?? _sample;
    final next = card.next;
    final line = !card.usesPoints
        ? (card.isFull ? 'À vous : ${card.reward}' : card.reward)
        : next != null ? 'Encore ${pts(next.points - card.balance)} avant : ${next.name}' : (card.catalog.isEmpty ? '' : 'À vous : ${card.catalog.last.name}');
    final name = Text(settings.shopName, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(color: look.fg, fontSize: 21, fontWeight: FontWeight.w700));
    return Container(
      padding: const EdgeInsets.all(22),
      decoration: BoxDecoration(color: look.bg, borderRadius: BorderRadius.circular(24), border: Border.all(color: Brand.ink.withValues(alpha: .08))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: logoUrl == null
                ? name
                : Align(
                    alignment: Alignment.centerLeft,
                    child: Image.network(logoUrl!, height: 44, fit: BoxFit.contain, semanticLabel: settings.shopName, errorBuilder: (_, _, _) => name)),
          ),
          const SizedBox(width: 12),
          Text(card.usesPoints ? pts(card.balance) : '${card.stamps}/${card.required}', style: TextStyle(color: look.fg, fontSize: 22, fontWeight: FontWeight.w800)),
        ]),
        const SizedBox(height: 18),
        card.usesPoints
            ? PointsBar(card: card, color: look.stamp, track: look.fg.withValues(alpha: .2))
            : Center(child: StampGrid(stamps: card.stamps, required: card.required, color: look.stamp, onColor: look.stampIcon, empty: look.fg)),
        if (line.isNotEmpty) ...[
          const SizedBox(height: 18),
          Text(line, style: TextStyle(color: look.fg, fontSize: 17, fontWeight: FontWeight.w700)),
        ],
      ]),
    );
  }
}
