import 'package:flutter/material.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import '../widgets/settings.dart';
import '../widgets/stamps.dart';
import 'demo_screen.dart';
import 'join_screen.dart';
import 'reward_sheet.dart';

/// Ce qu'on propose à chaque métier. Le commerçant peut tout changer.
class Trade {
  const Trade(this.icon, this.title, this.text, {required this.color, this.points = false, required this.stamps, required this.ideas, required this.rewards});
  final IconData icon;
  final String title, text, color;
  final bool points;
  final int stamps;

  /// Idées de récompense pour les tampons, la première est choisie d'avance.
  final List<String> ideas;
  final List<Reward> rewards;

  static const all = [
    Trade(Icons.restaurant, 'Restaurant, kebab', 'Des points selon le montant',
        color: '#D7263D',
        points: true,
        stamps: 10,
        ideas: ['Un menu offert', 'Un plat offert', 'Une boisson offerte'],
        rewards: [Reward(name: 'Boisson offerte', points: 50), Reward(name: 'Plat offert', points: 150), Reward(name: 'Menu offert', points: 220)]),
    Trade(Icons.local_cafe_outlined, 'Café, boulangerie', 'Un tampon par passage',
        color: '#7A3E1D',
        stamps: 10,
        ideas: ['Un café offert', 'Une pâtisserie offerte', 'Un pain offert'],
        rewards: [Reward(name: 'Café offert', points: 50), Reward(name: 'Pâtisserie offerte', points: 80), Reward(name: 'Petit-déjeuner offert', points: 180)]),
    Trade(Icons.content_cut, 'Barbier, coiffeur', 'Un tampon par visite',
        color: '#1D1420',
        stamps: 10,
        ideas: ['Une coupe offerte', 'Une barbe offerte', 'Un produit offert'],
        rewards: [Reward(name: 'Produit offert', points: 200), Reward(name: 'Barbe offerte', points: 300), Reward(name: 'Coupe offerte', points: 450)]),
    Trade(Icons.spa_outlined, 'Institut de beauté', 'Un tampon par visite',
        color: '#F99BBC',
        stamps: 8,
        ideas: ['Un soin offert', 'Une manucure offerte', 'Un produit offert'],
        rewards: [Reward(name: 'Produit offert', points: 300), Reward(name: 'Manucure offerte', points: 500), Reward(name: 'Soin offert', points: 900)]),
  ];
}

/// Démarrage guidé d'un commerce neuf : métier, récompenses, look, puis un essai.
/// Tout reste dans le téléphone jusqu'à « Terminer », sauf le logo.
class SetupScreen extends StatefulWidget {
  const SetupScreen({super.key, required this.api, required this.settings, required this.onDone});
  final Api api;
  final CardSettings settings;
  final ValueChanged<CardSettings> onDone;

  @override
  State<SetupScreen> createState() => _SetupScreenState();
}

class _SetupScreenState extends State<SetupScreen> {
  int _step = 0;
  bool _busy = false;
  final _scroll = ScrollController();

  Trade? _trade;
  bool _points = false;
  int _stamps = 10;
  String _reward = '';
  List<Reward> _rewards = const [];
  late String _color = hexOf(widget.settings.look.bg);
  late String _logo = widget.settings.logo;

  /// Réglages enregistrés : la carte est prête.
  CardSettings? _saved;
  bool _tried = false;

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  String? get _logoUrl => _logo.isEmpty ? null : widget.api.assetUrl(_logo);

  CardSettings get _draft => CardSettings(
        enabled: true,
        allowed: true,
        booking: false,
        required: _stamps,
        reward: _reward,
        joinUrl: null,
        shopName: widget.settings.shopName,
        logo: _logo,
        look: CardLook.of(parseHex(_color)!),
        usesPoints: _points,
        rewards: _rewards,
      );

  void _pick(Trade t) => setState(() {
        if (t == _trade) return;
        _trade = t;
        _points = t.points;
        _stamps = t.stamps;
        _reward = t.ideas.first;
        _rewards = t.rewards;
        _color = t.color;
      });

  void _go(int step) {
    setState(() => _step = step);
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      if (mounted) ui.showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _finish() => _run(() async {
        final s = await widget.api.saveSettings({
          'enabled': true,
          'mode': _points ? 'points' : 'stamps',
          // Le système non choisi garde aussi ses propositions, prêtes si le commerce change d'avis.
          'stampsRequired': _stamps,
          'reward': _reward,
          'pointsPerChf': 1,
          'rewards': [for (final r in _rewards) r.toJson()],
          'cardColor': _color,
        });
        if (mounted) setState(() => _saved = s);
      });

  Future<void> _addLogo() async {
    final file = await pickLogo(context);
    if (file == null) return;
    await _run(() async {
      await widget.api.uploadLogo(await file.readAsBytes(), file.name);
      final s = await widget.api.settings();
      if (mounted) setState(() => _logo = s.logo);
    });
  }

  Future<void> _editReward() async {
    final v = await showSheet<String>(
        context, AskSheet(title: 'Récompense', hint: 'Un café offert', initial: _reward, max: 120, check: (t) => t.isEmpty ? 'Indiquez la récompense.' : null));
    if (v != null) setState(() => _reward = v);
  }

  Future<void> _editStamps() async {
    final v = await showSheet<String>(
        context,
        AskSheet(
            title: 'Nombre de tampons',
            hint: '10',
            help: 'Entre 2 et 50.',
            initial: '$_stamps',
            number: true,
            check: (t) => (int.tryParse(t) ?? 0) < 2 || int.parse(t) > 50 ? 'Entre 2 et 50.' : null));
    if (v != null) setState(() => _stamps = int.parse(v));
  }

  Future<void> _editPoint(Reward? old) async {
    final edit = await showSheet<RewardEdit>(context, RewardSheet(reward: old, perChf: 1, canDelete: _rewards.length > 1));
    if (edit == null) return;
    setState(() => _rewards = [
          for (final r in _rewards)
            if (!identical(r, old)) r,
          ?edit.reward,
        ]..sort((a, b) => a.points.compareTo(b.points)));
  }

  @override
  Widget build(BuildContext context) => SafeArea(child: ui.Page(child: _saved == null ? _steps() : _ready(_saved!)));

  Widget _steps() => PopScope(
        canPop: _step == 0,
        onPopInvokedWithResult: (popped, _) {
          if (!popped && !_busy) _go(_step - 1);
        },
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Semantics(
              label: 'Étape ${_step + 1} sur 3',
              child: Row(spacing: 8, children: [
                for (var i = 0; i < 3; i++)
                  Expanded(child: Container(height: 5, decoration: BoxDecoration(color: i <= _step ? Brand.ink : Brand.line, borderRadius: BorderRadius.circular(3)))),
              ]),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: ListView(
                controller: _scroll,
                padding: const EdgeInsets.only(top: 16, bottom: 16),
                children: switch (_step) { 0 => _tradeStep(), 1 => _rewardStep(), _ => _lookStep() },
              ),
            ),
            FilledButton(
                onPressed: _busy || _trade == null ? null : (_step < 2 ? () => _go(_step + 1) : _finish),
                child: Text(_busy ? 'Un instant…' : (_step < 2 ? 'Continuer' : 'Terminer'))),
            TextButton(
                onPressed: _busy ? null : (_step == 0 ? widget.api.logout : () => _go(_step - 1)),
                child: Text(_step == 0 ? 'Se déconnecter' : 'Retour')),
          ]),
        ),
      );

  List<Widget> _intro(String title, String text) => [
        ui.PageTitle(title),
        const SizedBox(height: 8),
        Text(text, style: const TextStyle(fontSize: 17, color: Brand.muted, height: 1.4)),
        const SizedBox(height: 20),
      ];

  List<Widget> _tradeStep() => [
        ..._intro('Quel est votre commerce ?', 'On vous propose le système qui va avec.'),
        for (final t in Trade.all)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: ChoiceTile(icon: t.icon, title: t.title, text: t.text, selected: t == _trade, onTap: () => _pick(t)),
          ),
      ];

  List<Widget> _rewardStep() => [
        ..._intro('Que gagnent vos clients ?',
            _points ? '1 CHF dépensé donne 1 point. Vous pourrez tout changer.' : 'Une carte pleine donne la récompense. Vous pourrez tout changer.'),
        if (_points) ...[
          for (final r in _rewards) SettingRow(r.name, pts(r.points), onTap: () => _editPoint(r)),
          Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(onPressed: _rewards.length < 12 ? () => _editPoint(null) : null, icon: const Icon(Icons.add), label: const Text('Ajouter une récompense'))),
        ] else ...[
          SettingRow('Récompense', _reward, onTap: _editReward),
          SettingRow('Tampons', '$_stamps', onTap: _editStamps),
          const SizedBox(height: 20),
          const Text('Quelques idées', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final idea in _trade!.ideas)
              ChoiceChip(
                label: Text(idea),
                selected: idea == _reward,
                onSelected: (_) => setState(() => _reward = idea),
                showCheckmark: false,
                selectedColor: Brand.pale,
                backgroundColor: Brand.surface,
                labelStyle: const TextStyle(fontFamily: 'Brand', fontSize: 16, fontWeight: FontWeight.w600, color: Brand.ink),
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                side: BorderSide(color: idea == _reward ? Brand.ink : Brand.line, width: 1.5),
              ),
          ]),
        ],
        const SizedBox(height: 16),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
              onPressed: () => setState(() => _points = !_points),
              icon: const Icon(Icons.swap_horiz),
              label: Text(_points ? 'Je préfère des tampons' : 'Je préfère des points')),
        ),
      ];

  List<Widget> _lookStep() => [
        const ui.PageTitle('Votre carte'),
        const SizedBox(height: 18),
        CardPreview(settings: _draft, logoUrl: _logoUrl),
        const SizedBox(height: 16),
        OutlinedButton(onPressed: _busy ? null : _addLogo, child: Text(_logo.isEmpty ? 'Ajouter mon logo' : 'Changer mon logo')),
        const SizedBox(height: 22),
        const Text('Couleur', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
        const SizedBox(height: 12),
        ColorChoice(color: parseHex(_color)!, onPick: _busy ? null : (hex) => setState(() => _color = hex)),
      ];

  Widget _ready(CardSettings s) => Padding(
        padding: const EdgeInsets.fromLTRB(24, 16, 24, 12),
        child: Column(children: [
          Expanded(
            child: Center(
              child: SingleChildScrollView(
                child: Column(children: [
                  Container(
                      width: 112,
                      height: 112,
                      decoration: const BoxDecoration(color: Brand.ink, shape: BoxShape.circle),
                      child: const Icon(Icons.check_rounded, color: Colors.white, size: 60)),
                  const SizedBox(height: 26),
                  const ui.PageTitle('Votre carte est prête'),
                  const SizedBox(height: 10),
                  const Text('Essayez-la avec un faux client avant de la montrer. L\'essai s\'efface tout seul.',
                      textAlign: TextAlign.center, style: TextStyle(fontSize: 17, color: Brand.muted, height: 1.4)),
                ]),
              ),
            ),
          ),
          FilledButton(
              onPressed: () async {
                await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DemoScreen(settings: s, logoUrl: _logoUrl)));
                if (mounted) setState(() => _tried = true);
              },
              child: const Text('Essayer avec une carte de test')),
          if (s.joinUrl != null) ...[
            const SizedBox(height: 10),
            OutlinedButton(onPressed: () => openPoster(context, s), child: const Text('Imprimer l\'affiche du comptoir')),
          ],
          const SizedBox(height: 6),
          TextButton(onPressed: () => widget.onDone(s), child: Text(_tried ? 'Commencer à scanner' : 'Plus tard')),
        ]),
      );
}
