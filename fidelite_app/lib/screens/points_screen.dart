import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/auto_return.dart';
import '../widgets/common.dart' as ui;
import '../widgets/stamps.dart';
import 'result_screen.dart';

/// L'écran qui suit un scan, selon le système choisi par le commerce.
Widget resultFor(Api api, ScanResult r, {String doneLabel = 'Client suivant', bool autoReturn = false}) => r.card.usesPoints
    ? PointsScreen(api: api, result: r, doneLabel: doneLabel, autoReturn: autoReturn)
    : ResultScreen(api: api, result: r, doneLabel: doneLabel, autoReturn: autoReturn);

/// Système de points : saisir le montant payé, ou échanger des points contre une récompense.
class PointsScreen extends StatefulWidget {
  const PointsScreen({super.key, required this.api, required this.result, this.doneLabel = 'Client suivant', this.autoReturn = false});
  final Api api;
  final ScanResult result;
  final String doneLabel;
  final bool autoReturn;

  @override
  State<PointsScreen> createState() => _PointsScreenState();
}

class _PointsScreenState extends State<PointsScreen> {
  String _amount = '';
  late LoyaltyCard _card = widget.result.card;
  bool _busy = false;
  String? _error;

  /// Dernière action faite : titre affiché, et points qu'on peut encore annuler.
  String? _done;
  int _undoable = 0;

  /// Même montant ajouté il y a peu : on demande avant de recommencer.
  ScanResult? _repeat;

  String get _id => widget.result.clientId;

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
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
    final amount = parseAmount(_amount);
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

  void _key(String k) {
    final next = k == '<' ? (_amount.isEmpty ? '' : _amount.substring(0, _amount.length - 1)) : (k == ',' && _amount.isEmpty ? '0,' : '$_amount$k');
    // Au plus 5 chiffres et 2 décimales ; pas de zéro inutile devant.
    if (!RegExp(r'^(\d{0,5}|\d{1,5},\d{0,2})$').hasMatch(next)) return;
    HapticFeedback.selectionClick();
    setState(() {
      _amount = next.replaceFirst(RegExp(r'^0+(?=\d)'), '');
      _error = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final available = _card.available.toList();
    final next = _card.next;
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ui.Page(
          child: Column(children: [
            Expanded(
              child: ListView(padding: const EdgeInsets.fromLTRB(24, 0, 24, 16), children: [
                ui.PageTitle(widget.result.clientName),
                const SizedBox(height: 10),
                Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
                  Text('${_card.balance}', style: const TextStyle(fontSize: 52, fontWeight: FontWeight.w700, letterSpacing: -1.5, height: 1)),
                  const SizedBox(width: 8),
                  Text(_card.balance > 1 ? 'points' : 'point', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w600)),
                  const Spacer(),
                  if (_undoable > 0) Text('+$_undoable', style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w700)),
                ]),
                const SizedBox(height: 12),
                PointsBar(card: _card),
                if (next != null) ...[
                  const SizedBox(height: 8),
                  Text('Encore ${pts(next.points - _card.balance)} avant : ${next.name}', style: const TextStyle(fontSize: 16, color: Brand.muted)),
                ],
                if (available.isNotEmpty && _repeat == null) ...[
                  const SizedBox(height: 20),
                  const Text('Récompenses disponibles', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                  for (final r in available) _reward(r),
                ],
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 0, 24, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                if (_error != null)
                  Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Semantics(liveRegion: true, child: Text(_error!, style: const TextStyle(fontSize: 15, height: 1.4, color: Brand.error)))),
                if (_done != null) ...[
                  _band(_done!),
                  if (widget.autoReturn && _undoable > 0 && available.isEmpty) const AutoReturn(),
                  FilledButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: Text(widget.doneLabel)),
                  if (_undoable > 0) TextButton(onPressed: _busy ? null : _undo, child: const Text('Annuler ces points')),
                ] else if (_repeat != null) ...[
                  _band(_repeat!.fromBooking
                      ? 'Le rendez-vous d\'aujourd\'hui compte déjà.'
                      : _repeat!.minutesAgo < 1 ? 'Ce montant vient déjà d\'être ajouté.' : 'Ce montant a déjà été ajouté il y a ${_repeat!.minutesAgo} min.'),
                  FilledButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: Text(widget.doneLabel)),
                  TextButton(onPressed: _busy ? null : () => _add(force: true), child: Text(_repeat!.fromBooking ? 'Ajouter quand même ces points' : 'L\'ajouter encore une fois')),
                ] else
                  ..._entry(),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  List<Widget> _entry() {
    final amount = parseAmount(_amount);
    final gain = amount == null ? 0 : pointsFor(amount, _card.pointsPerChf);
    return [
      Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
        const Expanded(child: Text('Montant payé', style: TextStyle(fontSize: 17))),
        Text('${_amount.isEmpty ? '0' : _amount} CHF',
            style: TextStyle(fontSize: 34, fontWeight: FontWeight.w700, letterSpacing: -.8, color: _amount.isEmpty ? Brand.muted : Brand.ink)),
      ]),
      const SizedBox(height: 10),
      for (final row in const [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], [',', '0', '<']])
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Row(spacing: 8, children: [
            for (final k in row)
              Expanded(
                child: Semantics(
                  button: true,
                  label: switch (k) { '<' => 'Effacer', ',' => 'Virgule', _ => k },
                  excludeSemantics: true,
                  onTap: () => _key(k),
                  child: Material(
                    color: Brand.faint,
                    borderRadius: BorderRadius.circular(14),
                    child: InkWell(
                      onTap: () => _key(k),
                      borderRadius: BorderRadius.circular(14),
                      child: SizedBox(
                          height: 52,
                          child: Center(child: k == '<' ? const Icon(Icons.backspace_outlined, size: 22) : Text(k, style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w600)))),
                    ),
                  ),
                ),
              ),
          ]),
        ),
      const SizedBox(height: 4),
      FilledButton(onPressed: _busy ? null : _add, child: Text(_busy ? 'Un instant…' : (gain > 0 ? 'Ajouter ${pts(gain)}' : 'Ajouter les points'))),
    ];
  }

  Widget _band(String text) => Container(
        margin: const EdgeInsets.only(bottom: 14),
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(color: Brand.pale, borderRadius: BorderRadius.circular(16)),
        child: Semantics(liveRegion: true, child: Text(text, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700, height: 1.3))),
      );

  Widget _reward(Reward r) => Container(
        padding: const EdgeInsets.symmetric(vertical: 8),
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
              style: FilledButton.styleFrom(backgroundColor: Brand.ink, foregroundColor: Colors.white, minimumSize: const Size(96, 48)),
              child: const Text('Offrir')),
        ]),
      );
}
