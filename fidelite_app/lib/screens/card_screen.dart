import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import '../widgets/stamps.dart';
import 'join_screen.dart';
import 'reward_sheet.dart';

/// Réglages de la carte. Chaque changement est enregistré tout de suite.
class CardScreen extends StatefulWidget {
  const CardScreen({super.key, required this.api, required this.settings, required this.onChanged});
  final Api api;
  final CardSettings settings;
  final ValueChanged<CardSettings> onChanged;

  @override
  State<CardScreen> createState() => _CardScreenState();
}

class _CardScreenState extends State<CardScreen> {
  bool _busy = false;
  CardSettings get s => widget.settings;
  bool get _canEdit => widget.api.canEdit && !_busy;

  Future<void> _run(Future<CardSettings> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      widget.onChanged(await action());
    } catch (e) {
      if (mounted) ui.showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _save(Map<String, dynamic> changes) => _run(() => widget.api.saveSettings(changes));

  Future<void> _editReward({bool enable = false}) async {
    final v = await _ask(title: 'Récompense', hint: 'Un café offert', initial: s.reward, max: 120, check: (t) => t.isEmpty ? 'Indiquez la récompense.' : null);
    if (v != null) _save({'reward': v, if (enable) 'enabled': true});
  }

  Future<void> _editStamps() async {
    final v = await _ask(
        title: 'Nombre de tampons',
        hint: '10',
        help: 'Entre 2 et 50. S\'applique aussi aux cartes déjà commencées.',
        initial: '${s.required}',
        number: true,
        check: (t) => (int.tryParse(t) ?? 0) < 2 || int.parse(t) > 50 ? 'Entre 2 et 50.' : null);
    if (v != null) _save({'stampsRequired': int.parse(v)});
  }

  Future<void> _changeMode(bool points) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(points ? 'Passer aux points ?' : 'Passer aux tampons ?'),
        content: Text(points
            ? 'Vos clients verront leur solde de points à la place des tampons. Leurs tampons restent enregistrés si vous changez d\'avis.'
            : 'Vos clients verront leurs tampons à la place des points. Leurs points restent enregistrés si vous changez d\'avis.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Annuler')),
          TextButton(onPressed: () => Navigator.pop(c, true), child: Text(points ? 'Passer aux points' : 'Passer aux tampons')),
        ],
      ),
    );
    if (ok != true) return;
    if (!points) {
      _save({'mode': 'stamps', if (s.reward.isEmpty) 'reward': 'Une récompense offerte'});
      return;
    }
    // Une première récompense pour démarrer, à modifier ensuite.
    final start = Reward(name: s.reward.isEmpty ? 'Une récompense offerte' : s.reward, points: 100);
    _save({'mode': 'points', if (s.rewards.isEmpty) 'rewards': [start.toJson()]});
  }

  Future<void> _editRate() async {
    final v = await _ask(
        title: 'Points par franc dépensé',
        hint: '1',
        help: 'Entre 1 et 100. Les points déjà gagnés ne changent pas.',
        initial: '${s.pointsPerChf}',
        number: true,
        check: (t) => (int.tryParse(t) ?? 0) < 1 || int.parse(t) > 100 ? 'Entre 1 et 100.' : null);
    if (v != null) _save({'pointsPerChf': int.parse(v)});
  }

  Future<void> _editPoint(Reward? old, {bool enable = false}) async {
    final edit = await showModalBottomSheet<RewardEdit>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Brand.surface,
      constraints: const BoxConstraints(maxWidth: 480),
      builder: (_) => RewardSheet(reward: old, perChf: s.pointsPerChf, canDelete: s.rewards.length > 1),
    );
    if (edit == null) return;
    _save({
      'rewards': [
        for (final r in s.rewards)
          if (r.id != old?.id) r.toJson(),
        if (edit.reward case final r?) r.toJson(),
      ],
      if (enable) 'enabled': true,
    });
  }

  Future<void> _editColor() async {
    final v = await _ask(
        title: 'Autre couleur', hint: '#1F7A5A', help: 'Le code couleur de votre marque.', initial: _hex(s.look.bg), check: (t) => parseHex(t) == null ? 'Exemple : #1F7A5A' : null);
    if (v != null) _save({'cardColor': v});
  }

  Future<void> _editLogo() async {
    try {
      final file = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 1200, maxHeight: 1200);
      if (file == null) return;
      final bytes = await file.readAsBytes();
      await _run(() async {
        await widget.api.uploadLogo(bytes, file.name);
        return widget.api.settings();
      });
    } catch (_) {
      if (mounted) ui.showMessage(context, 'Impossible d\'ouvrir vos photos. Vérifiez l\'autorisation dans les réglages du téléphone.');
    }
  }

  Future<String?> _ask({required String title, required String hint, required String initial, required String? Function(String) check, String? help, bool number = false, int? max}) =>
      showModalBottomSheet<String>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Brand.surface,
        constraints: const BoxConstraints(maxWidth: 480),
        builder: (_) => _AskSheet(title: title, hint: hint, help: help, initial: initial, check: check, number: number, max: max),
      );

  static String _hex(Color c) => '#${(c.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0').toUpperCase()}';

  @override
  Widget build(BuildContext context) {
    final current = _hex(s.look.bg);
    return SafeArea(
      child: ui.Page(
        child: ListView(padding: const EdgeInsets.fromLTRB(24, 20, 24, 24), children: [
          Row(children: [
            const Expanded(child: ui.PageTitle('Ma carte')),
            if (_busy) const SizedBox(width: 22, height: 22, child: ui.Spinner()),
          ]),
          const SizedBox(height: 18),
          CardPreview(
              settings: s, logoUrl: s.logo.isEmpty ? null : widget.api.assetUrl(s.logo)),
          const SizedBox(height: 14),
          if (!s.enabled) ...[
            const Text('Votre carte n\'est pas encore active. Choisissez une récompense pour commencer à scanner.', style: TextStyle(fontSize: 16, height: 1.4)),
            const SizedBox(height: 12),
            FilledButton(onPressed: _canEdit ? () => s.usesPoints ? _editPoint(null, enable: true) : _editReward(enable: true) : null, child: const Text('Activer ma carte')),
            const SizedBox(height: 8),
          ],
          if (s.pointsAllowed) ...[
            _mode(false, Icons.check_circle_outline, 'Tampons', 'Un tampon par visite. Simple pour un barbier ou un salon.'),
            const SizedBox(height: 10),
            _mode(true, Icons.toll_outlined, 'Points', 'Selon le montant payé. Pratique pour un restaurant ou un kebab.'),
            const SizedBox(height: 4),
          ],
          if (s.usesPoints) ...[
            _row('1 CHF dépensé', pts(s.pointsPerChf), _editRate),
            for (final r in s.rewards) _row(r.name, pts(r.points), () => _editPoint(r)),
            Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                    onPressed: _canEdit && s.rewards.length < 12 ? () => _editPoint(null) : null, icon: const Icon(Icons.add), label: const Text('Ajouter une récompense'))),
          ] else ...[
            _row('Récompense', s.reward.isEmpty ? 'À choisir' : s.reward, _editReward),
            _row('Tampons', '${s.required}', _editStamps),
          ],
          _row('Logo', s.logo.isEmpty ? 'Ajouter' : 'Changer', _editLogo),
          const SizedBox(height: 18),
          const Text('Couleur', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          const SizedBox(height: 12),
          Wrap(spacing: 10, runSpacing: 10, children: [
            for (final hex in {...Brand.cardColors, current}) _swatch(hex, hex == current),
            Semantics(
              button: true,
              label: 'Autre couleur',
              child: InkResponse(
                onTap: _canEdit ? _editColor : null,
                child: Container(
                    width: 48,
                    height: 48,
                    decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Brand.line, width: 1.5)),
                    child: const Icon(Icons.add, color: Brand.ink)),
              ),
            ),
          ]),
          const SizedBox(height: 28),
          if (s.enabled && s.joinUrl != null)
            OutlinedButton.icon(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => JoinScreen(settings: s))),
                icon: const Icon(Icons.qr_code_2),
                label: const Text('QR code pour vos clients')),
          if (!widget.api.canEdit)
            const Padding(
                padding: EdgeInsets.only(top: 14),
                child: Text('Seul le compte du propriétaire peut modifier la carte.', textAlign: TextAlign.center, style: TextStyle(fontSize: 15, color: Brand.muted))),
          const SizedBox(height: 8),
          TextButton(onPressed: widget.api.logout, child: const Text('Se déconnecter')),
          TextButton(
            onPressed: () => launchUrl(Uri.parse(widget.api.privacyUrl), mode: LaunchMode.externalApplication).catchError((_) => false),
            style: TextButton.styleFrom(foregroundColor: Brand.muted),
            child: const Text('Protection des données'),
          ),
        ]),
      ),
    );
  }

  Widget _mode(bool points, IconData icon, String title, String text) {
    final on = s.usesPoints == points;
    return Semantics(
      button: true,
      selected: on,
      child: Material(
        color: on ? Brand.pale : Brand.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18), side: BorderSide(color: on ? Brand.ink : Brand.line, width: on ? 2.5 : 1.5)),
        child: InkWell(
          onTap: _canEdit && !on ? () => _changeMode(points) : null,
          borderRadius: BorderRadius.circular(18),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(children: [
              Icon(icon),
              const SizedBox(width: 14),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 2),
                  Text(text, style: const TextStyle(fontSize: 15, height: 1.35)),
                ]),
              ),
              if (on) const Icon(Icons.check_rounded),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _row(String label, String value, VoidCallback onTap) => InkWell(
        onTap: _canEdit ? onTap : null,
        child: Container(
          constraints: const BoxConstraints(minHeight: 58),
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.line))),
          child: Row(children: [
            Text(label, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            const SizedBox(width: 16),
            Expanded(child: Text(value, textAlign: TextAlign.right, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 17))),
            if (widget.api.canEdit) const Icon(Icons.chevron_right, color: Brand.muted),
          ]),
        ),
      );

  Widget _swatch(String hex, bool selected) => Semantics(
        button: true,
        selected: selected,
        label: 'Couleur $hex',
        child: InkResponse(
          onTap: _canEdit && !selected ? () => _save({'cardColor': hex}) : null,
          child: Container(
            width: 48,
            height: 48,
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: selected ? Brand.ink : Colors.transparent, width: 2.5)),
            child: DecoratedBox(decoration: BoxDecoration(shape: BoxShape.circle, color: parseHex(hex), border: Border.all(color: Brand.ink.withValues(alpha: .1)))),
          ),
        ),
      );
}

class _AskSheet extends StatefulWidget {
  const _AskSheet({required this.title, required this.hint, required this.initial, required this.check, this.help, this.number = false, this.max});
  final String title, hint, initial;
  final String? help;
  final String? Function(String) check;
  final bool number;
  final int? max;

  @override
  State<_AskSheet> createState() => _AskSheetState();
}

class _AskSheetState extends State<_AskSheet> {
  late final _text = TextEditingController(text: widget.initial);
  String? _error;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _submit() {
    final v = _text.text.trim();
    final error = widget.check(v);
    error == null ? Navigator.of(context).pop(v) : setState(() => _error = error);
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(24, 24, 24, 24 + MediaQuery.viewInsetsOf(context).bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(widget.title, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
          const SizedBox(height: 14),
          TextField(
            controller: _text,
            autofocus: true,
            maxLength: widget.max,
            keyboardType: widget.number ? TextInputType.number : TextInputType.text,
            onSubmitted: (_) => _submit(),
            decoration: InputDecoration(hintText: widget.hint, helperText: widget.help, helperMaxLines: 2, errorText: _error, counterText: ''),
          ),
          const SizedBox(height: 18),
          FilledButton(onPressed: _submit, child: const Text('Enregistrer')),
        ]),
      );
}
