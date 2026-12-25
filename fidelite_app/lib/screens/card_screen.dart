import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import '../widgets/settings.dart';
import '../widgets/stamps.dart';
import 'demo_screen.dart';
import 'join_screen.dart';
import 'reward_sheet.dart';
import 'team_screen.dart';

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

  Future<void> _editWelcome() async {
    final v = await _ask(
        title: 'Points de bienvenue',
        hint: '10',
        help: 'Entre 1 et 1000, offerts à l\'inscription.',
        initial: '${s.welcomePoints}',
        number: true,
        check: (t) => (int.tryParse(t) ?? 0) < 1 || int.parse(t) > 1000 ? 'Entre 1 et 1000.' : null);
    if (v != null) _save({'welcomePoints': int.parse(v)});
  }

  Future<void> _editPoint(Reward? old, {bool enable = false}) async {
    final edit = await showSheet<RewardEdit>(context, RewardSheet(reward: old, perChf: s.pointsPerChf, canDelete: s.rewards.length > 1));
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

  Future<void> _editLogo() async {
    final file = await pickLogo(context);
    if (file == null) return;
    await _run(() async {
      await widget.api.uploadLogo(await file.readAsBytes(), file.name);
      return widget.api.settings();
    });
  }

  Future<String?> _ask({required String title, required String hint, required String initial, required String? Function(String) check, String? help, bool number = false, int? max}) =>
      showSheet(context, AskSheet(title: title, hint: hint, help: help, initial: initial, check: check, number: number, max: max));

  @override
  Widget build(BuildContext context) {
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
          if (s.comeback) ...[
            _welcome(),
            if (s.usesPoints && s.welcome) _row('Points de bienvenue', pts(s.welcomePoints), _editWelcome),
          ],
          _row('Logo', s.logo.isEmpty ? 'Ajouter' : 'Changer', _editLogo),
          if (widget.api.canEdit)
            _row('Équipe', 'Vos employés', () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => TeamScreen(api: widget.api)))),
          const SizedBox(height: 18),
          const Text('Couleur', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          const SizedBox(height: 12),
          ColorChoice(color: s.look.bg, onPick: _canEdit ? (hex) => _save({'cardColor': hex}) : null),
          const SizedBox(height: 28),
          if (s.enabled && s.joinUrl != null)
            OutlinedButton.icon(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => JoinScreen(settings: s))),
                icon: const Icon(Icons.qr_code_2),
                label: const Text('QR code pour vos clients')),
          if (s.enabled) ...[
            const SizedBox(height: 10),
            OutlinedButton.icon(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DemoScreen(settings: s, logoUrl: s.logo.isEmpty ? null : widget.api.assetUrl(s.logo)))),
                icon: const Icon(Icons.play_circle_outline),
                label: const Text('Essayer avec une carte de test')),
          ],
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
    return ChoiceTile(icon: icon, title: title, text: text, selected: on, onTap: _canEdit && !on ? () => _changeMode(points) : null);
  }

  Widget _welcome() => DecoratedBox(
        decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.line))),
        child: SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: s.welcome,
          onChanged: _canEdit ? (v) => _save({'welcome': v}) : null,
          activeThumbColor: Colors.white,
          activeTrackColor: Brand.ink,
          title: const Text('Cadeau de bienvenue', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          subtitle: Text(s.usesPoints ? '${pts(s.welcomePoints)} offerts à l\'inscription.' : 'Le premier tampon est offert à l\'inscription.', style: const TextStyle(fontSize: 15, color: Brand.muted)),
        ),
      );

  Widget _row(String label, String value, VoidCallback onTap) => SettingRow(label, value, onTap: _canEdit ? onTap : null, arrow: widget.api.canEdit);
}
