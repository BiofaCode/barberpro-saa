import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import '../widgets/stamps.dart';
import 'result_screen.dart';

/// L'écran qui suit un scan, selon le système choisi par le commerce.
Widget resultFor(Api api, ScanResult r, {String doneLabel = 'Client suivant'}) => r.card.usesPoints
    ? PointsScreen(api: api, result: r, doneLabel: doneLabel)
    : ResultScreen(api: api, result: r, doneLabel: doneLabel);

/// Système de points : saisir le montant payé, ou échanger des points contre une récompense.
class PointsScreen extends StatefulWidget {
  const PointsScreen({super.key, required this.api, required this.result, this.doneLabel = 'Client suivant'});
  final Api api;
  final ScanResult result;
  final String doneLabel;

  @override
  State<PointsScreen> createState() => _PointsScreenState();
}

class _PointsScreenState extends State<PointsScreen> {
  final _amount = TextEditingController();
  late LoyaltyCard _card = widget.result.card;
  bool _busy = false;
  String? _error;

  /// Dernière action faite : titre affiché, et points qu'on peut encore annuler.
  String? _done;
  int _undoable = 0;

  /// Même montant ajouté il y a peu : on demande avant de recommencer.
  ScanResult? _repeat;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  String get _id => widget.result.clientId;

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
      HapticFeedback.mediumImpact();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _add({bool force = false}) {
    final amount = parseAmount(_amount.text);
    if (amount == null || pointsFor(amount, _card.pointsPerChf) < 1) {
      setState(() => _error = 'Indiquez le montant payé, par exemple 18,50.');
      return;
    }
    _run(() async {
      final r = await widget.api.scan(_id, amount: amount, force: force);
      if (!mounted) return;
      setState(() {
        _card = r.card;
        if (r.kind == ScanKind.recent) {
          _repeat = r;
        } else {
          _repeat = null;
          _done = '${pts(r.points)} ${r.points > 1 ? 'ajoutés' : 'ajouté'}';
          _undoable = r.points;
        }
      });
    });
  }

  void _undo() => _run(() async {
        final card = await widget.api.removePoints(_id, _undoable);
        if (!mounted) return;
        setState(() {
          _card = card;
          _done = null;
          _undoable = 0;
        });
        ui.showMessage(context, 'Points annulés.');
      });

  Future<void> _offer(Reward r) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('Offrir : ${r.name} ?'),
        content: Text('${pts(r.points)} seront retirés de la carte.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Annuler')),
          TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('Offrir')),
        ],
      ),
    );
    if (ok != true) return;
    _run(() async {
      final card = await widget.api.redeem(_id, rewardId: r.id);
      if (!mounted) return;
      setState(() {
        _card = card;
        _done = 'Offert : ${r.name}';
        _undoable = 0;
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final amount = parseAmount(_amount.text);
    final gain = amount == null ? 0 : pointsFor(amount, _card.pointsPerChf);
    final available = _card.available.toList();
    final next = _card.next;
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ui.Page(
          child: ListView(padding: const EdgeInsets.fromLTRB(24, 0, 24, 24), children: [
            ui.PageTitle(widget.result.clientName),
            const SizedBox(height: 14),
            Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
              Text('${_card.balance}', style: const TextStyle(fontSize: 64, fontWeight: FontWeight.w800, letterSpacing: -2, height: 1)),
              const SizedBox(width: 8),
              Text(_card.balance > 1 ? 'points' : 'point', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w600)),
              const Spacer(),
              if (_undoable > 0) Text('+$_undoable', style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: Brand.accent)),
            ]),
            const SizedBox(height: 14),
            PointsBar(card: _card),
            if (next != null) ...[
              const SizedBox(height: 10),
              Text('Encore ${pts(next.points - _card.balance)} avant : ${next.name}', style: const TextStyle(fontSize: 16, color: Brand.muted)),
            ],
            const SizedBox(height: 24),
            if (_done != null) ...[
              Semantics(liveRegion: true, child: Text(_done!, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700))),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: Text(widget.doneLabel)),
              if (_undoable > 0) TextButton(onPressed: _busy ? null : _undo, child: const Text('Annuler ces points')),
            ] else if (_repeat != null) ...[
              Text(
                  _repeat!.minutesAgo < 1
                      ? 'Ce montant vient déjà d\'être ajouté.'
                      : 'Ce montant a déjà été ajouté il y a ${_repeat!.minutesAgo} min.',
                  style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700, height: 1.3)),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: Text(widget.doneLabel)),
              TextButton(onPressed: _busy ? null : () => _add(force: true), child: const Text('L\'ajouter encore une fois')),
            ] else ...[
              TextField(
                controller: _amount,
                autofocus: available.isEmpty,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[\d.,]')), LengthLimitingTextInputFormatter(8)],
                onChanged: (_) => setState(() => _error = null),
                onSubmitted: (_) => _add(),
                style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w700),
                decoration: const InputDecoration(labelText: 'Montant payé', suffixText: 'CHF'),
              ),
              const SizedBox(height: 14),
              FilledButton(onPressed: _busy ? null : _add, child: Text(_busy ? 'Un instant…' : (gain > 0 ? 'Ajouter ${pts(gain)}' : 'Ajouter les points'))),
            ],
            if (_error != null)
              Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Semantics(liveRegion: true, child: Text(_error!, style: const TextStyle(fontSize: 15, height: 1.4, color: Color(0xFFB3101F))))),
            if (available.isNotEmpty && _repeat == null) ...[
              const SizedBox(height: 28),
              const Text('Récompenses disponibles', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
              for (final r in available)
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.line))),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(r.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
                        Text(pts(r.points), style: const TextStyle(fontSize: 15, color: Brand.muted)),
                      ]),
                    ),
                    const SizedBox(width: 12),
                    FilledButton(
                        onPressed: _busy ? null : () => _offer(r),
                        style: FilledButton.styleFrom(backgroundColor: Brand.accent, minimumSize: const Size(96, 48)),
                        child: const Text('Offrir')),
                  ]),
                ),
            ],
          ]),
        ),
      ),
    );
  }
}
