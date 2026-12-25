import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/auto_return.dart';
import '../widgets/common.dart' as ui;
import '../widgets/stamps.dart';

enum _Step { stamped, recent, full, redeemed, undone }

/// Ce qui s'est passé pour la carte scannée, et ce qu'on peut encore faire.
class ResultScreen extends StatefulWidget {
  const ResultScreen({super.key, required this.api, required this.result, this.doneLabel = 'Client suivant', this.autoReturn = false});
  final Api api;
  final ScanResult result;
  final String doneLabel;
  final bool autoReturn;

  @override
  State<ResultScreen> createState() => _ResultScreenState();
}

class _ResultScreenState extends State<ResultScreen> {
  late LoyaltyCard _card = widget.result.card;
  late _Step _step = _stepOf(widget.result);
  bool _busy = false;

  static _Step _stepOf(ScanResult r) => switch (r.kind) { ScanKind.recent => _Step.recent, ScanKind.full => _Step.full, _ => _Step.stamped };

  Future<void> _run(Future<(LoyaltyCard, _Step)> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final (card, step) = await action();
      HapticFeedback.mediumImpact();
      if (mounted) {
        setState(() {
          _card = card;
          _step = step;
        });
      }
    } catch (e) {
      if (mounted) ui.showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String get _id => widget.result.clientId;
  void _redeem() => _run(() async => (await widget.api.redeem(_id), _Step.redeemed));
  void _undo() => _run(() async => (await widget.api.removeStamp(_id), _Step.undone));
  void _force() => _run(() async {
        final r = await widget.api.scan(_id, force: true);
        return (r.card, _stepOf(r));
      });
  void _done() => Navigator.of(context).pop();

  String get _title => switch (_step) {
        _Step.stamped => _card.isFull ? 'Carte pleine !' : 'Tampon ajouté',
        _Step.recent when widget.result.fromBooking => 'Le rendez-vous d\'aujourd\'hui compte déjà',
        _Step.recent => widget.result.minutesAgo < 1 ? 'Tampon déjà ajouté à l\'instant' : 'Tampon déjà ajouté il y a ${widget.result.minutesAgo} min',
        _Step.full => 'Carte pleine !',
        _Step.redeemed => 'Récompense offerte',
        _Step.undone => 'Tampon annulé',
      };

  @override
  Widget build(BuildContext context) {
    final canRedeem = _card.isFull && _step != _Step.redeemed && _step != _Step.undone;
    final on = _busy ? null : 1;
    VoidCallback? tap(VoidCallback f) => on == null ? null : f;
    return Scaffold(
      backgroundColor: Brand.pale,
      body: SafeArea(
        child: ui.Page(
          child: Column(children: [
            Expanded(
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(24),
                  child: Column(children: [
                    _Badge(key: ValueKey(_step), step: _step, gift: canRedeem),
                    const SizedBox(height: 26),
                    Text(widget.result.clientName, textAlign: TextAlign.center, style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w800, letterSpacing: -.8, height: 1.1)),
                    const SizedBox(height: 10),
                    Semantics(liveRegion: true, child: Text(_title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w600))),
                    const SizedBox(height: 4),
                    Text(_card.progress, textAlign: TextAlign.center, style: const TextStyle(fontSize: 17, color: Brand.muted)),
                    const SizedBox(height: 26),
                    StampGrid(stamps: _card.stamps, required: _card.required, fresh: _step == _Step.stamped ? Brand.accent : null),
                  ]),
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 8, 24, 12),
              child: Column(spacing: 8, children: [
                if (widget.autoReturn && _step == _Step.stamped && !_card.isFull) const AutoReturn(),
                if (canRedeem)
                  FilledButton(
                    onPressed: tap(_redeem),
                    style: FilledButton.styleFrom(padding: const EdgeInsets.all(14)),
                    child: Text('Offrir : ${_card.reward}', textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis),
                  ),
                canRedeem ? OutlinedButton(onPressed: tap(_done), style: OutlinedButton.styleFrom(backgroundColor: Brand.surface), child: Text(widget.doneLabel)) : FilledButton(onPressed: tap(_done), child: Text(widget.doneLabel)),
                switch (_step) {
                  _Step.stamped => TextButton(onPressed: tap(_undo), child: const Text('Annuler ce tampon')),
                  _Step.recent => TextButton(onPressed: tap(_force), child: Text(widget.result.fromBooking ? 'Ajouter quand même un tampon' : 'Ajouter un autre tampon')),
                  _Step.full => TextButton(onPressed: tap(_force), child: const Text('Plus tard, ajouter un tampon')),
                  _ => const SizedBox(height: 48),
                },
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge({super.key, required this.step, required this.gift});
  final _Step step;
  final bool gift;

  @override
  Widget build(BuildContext context) {
    const size = 132.0;
    final Widget child;
    if (step == _Step.stamped && !gift) {
      child = const SizedBox(
          height: size,
          child: Center(child: Text('+1', textScaler: TextScaler.noScaling, style: TextStyle(fontSize: 120, fontWeight: FontWeight.w700, letterSpacing: -4, height: 1))));
    } else {
      final (icon, color) = gift
          ? (Icons.card_giftcard, Brand.ink)
          : switch (step) { _Step.redeemed => (Icons.check_rounded, Brand.ink), _Step.undone => (Icons.undo_rounded, Brand.muted), _ => (Icons.schedule_rounded, Brand.ink) };
      child = Container(width: size, height: size, decoration: BoxDecoration(color: color, shape: BoxShape.circle), child: Icon(icon, color: Colors.white, size: size * .5));
    }
    if (MediaQuery.disableAnimationsOf(context)) return child;
    // Le tampon « tombe » sur la carte.
    return TweenAnimationBuilder(
        tween: Tween(begin: 1.35, end: 1.0),
        duration: const Duration(milliseconds: 260),
        curve: Curves.easeOutCubic,
        builder: (_, v, c) => Transform.scale(scale: v, child: c),
        child: child);
  }
}
