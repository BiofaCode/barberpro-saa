import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../services/api_service.dart';
import '../theme/app_theme.dart';

String _points(Object? n) => '$n point${(n is num && n > 1) ? 's' : ''}';

/// La règle de la carte en une ligne : « 10 visites = Coupe offerte » ou « 1 CHF = 1 point ».
String loyaltyRuleTitle(Map<String, dynamic> s) {
  if (s['mode'] == 'points') return '1 CHF = ${_points(s['pointsPerChf'] ?? 1)}';
  final reward = '${s['reward'] ?? ''}'.trim();
  return '${s['stampsRequired'] ?? 10} visites = ${reward.isEmpty ? 'récompense' : reward}';
}

String loyaltyRuleHelp(Map<String, dynamic> s) {
  final booking = s['booking'] != false;
  if (s['mode'] == 'points') {
    final rewards = [for (final r in s['rewards'] as List? ?? const []) '${r['name']} (${r['points']})'].join(', ');
    return '${booking ? 'Les points s\'ajoutent après chaque rendez-vous, selon son prix.' : 'Ouvrez la fiche du client pour ajouter ses points.'}\n$rewards';
  }
  return booking ? 'Un tampon s\'ajoute après chaque rendez-vous.' : 'Ouvrez la fiche du client pour ajouter un tampon.';
}

/// Réglages de la carte (onglet Fidélité et page Salon). Renvoie true s'ils ont été enregistrés.
Future<bool> showLoyaltySettingsSheet(BuildContext context, {bool enable = false}) async {
  final saved = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: AppTheme.bgCard,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
    builder: (_) => LoyaltySettingsForm(settings: ApiService.loyaltySettings.value ?? const {}, enable: enable),
  );
  if (saved == true && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Réglages enregistrés ✓')));
  }
  return saved == true;
}

class _RewardRow {
  _RewardRow({this.id, String name = '', String points = ''})
      : name = TextEditingController(text: name),
        points = TextEditingController(text: points);
  final String? id;
  final TextEditingController name, points;
  void dispose() {
    name.dispose();
    points.dispose();
  }
}

class LoyaltySettingsForm extends StatefulWidget {
  const LoyaltySettingsForm({super.key, required this.settings, this.enable = false});
  final Map<String, dynamic> settings;
  final bool enable;

  @override
  State<LoyaltySettingsForm> createState() => _LoyaltySettingsFormState();
}

class _LoyaltySettingsFormState extends State<LoyaltySettingsForm> {
  Map<String, dynamic> get _s => widget.settings;
  late bool _enabled = widget.enable || _s['enabled'] == true;
  late String _mode = _s['mode'] == 'points' ? 'points' : 'stamps';
  late bool _countPast = _s['countPastVisits'] != false;
  late bool _colorBg = _s['cardStyle'] == 'color';
  late final _stamps = TextEditingController(text: '${_s['stampsRequired'] ?? 10}');
  late final _reward = TextEditingController(text: '${_s['reward'] ?? ''}');
  late final _perChf = TextEditingController(text: '${_s['pointsPerChf'] ?? 1}');
  late final List<_RewardRow> _rewards = [
    for (final r in _s['rewards'] as List? ?? const []) _RewardRow(id: r['id'] as String?, name: '${r['name']}', points: '${r['points']}'),
  ];
  bool _saving = false;
  String? _error;

  bool get _usesPoints => _mode == 'points';
  bool get _booking => _s['booking'] != false;

  @override
  void initState() {
    super.initState();
    if (_rewards.isEmpty) _rewards.add(_RewardRow());
  }

  @override
  void dispose() {
    for (final c in [_stamps, _reward, _perChf]) {
      c.dispose();
    }
    for (final r in _rewards) {
      r.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final filled = _rewards.where((r) => r.name.text.trim().isNotEmpty || r.points.text.trim().isNotEmpty);
    setState(() {
      _saving = true;
      _error = null;
    });
    final (_, error) = await ApiService.updateLoyaltySettings({
      'enabled': _enabled,
      'mode': _mode,
      'cardStyle': _colorBg ? 'color' : 'site',
      if (_usesPoints) ...{
        'pointsPerChf': int.tryParse(_perChf.text.trim()) ?? 0,
        'rewards': [
          for (final r in filled) {'id': ?r.id, 'name': r.name.text.trim(), 'points': int.tryParse(r.points.text.trim()) ?? 0},
        ],
      } else ...{
        'stampsRequired': int.tryParse(_stamps.text.trim()) ?? 0,
        'reward': _reward.text.trim(),
        'countPastVisits': _countPast,
      },
    });
    if (!mounted) return;
    if (error == null) return Navigator.pop(context, true);
    setState(() {
      _saving = false;
      _error = error;
    });
  }

  String? get _switchNotice {
    if (_s['enabled'] != true || _mode == (_s['mode'] ?? 'stamps')) return null;
    return _usesPoints
        ? 'Les cartes passeront aux points et commenceront à zéro dès aujourd\'hui. Les tampons restent enregistrés si vous revenez en arrière.'
        : 'Les cartes repasseront aux tampons. Les points restent enregistrés si vous revenez en arrière.';
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Carte de fidélité', style: GoogleFonts.bricolageGrotesque(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
            const SizedBox(height: 12),
            _toggle('Activer la carte de fidélité', _enabled, (v) => setState(() => _enabled = v)),
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: SegmentedButton<String>(
                segments: const [ButtonSegment(value: 'stamps', label: Text('Tampons')), ButtonSegment(value: 'points', label: Text('Points'))],
                selected: {_mode},
                showSelectedIcon: false,
                onSelectionChanged: (v) => setState(() => _mode = v.first),
              ),
            ),
            const SizedBox(height: 10),
            _help(_usesPoints
                ? (_booking ? 'Le client gagne des points selon le prix de chaque rendez-vous, puis choisit sa récompense.' : 'Le client gagne des points selon le montant payé, puis choisit sa récompense.')
                : 'Un tampon par visite, la récompense quand la carte est pleine.${_booking ? ' Les RDV annulés ou « Absent » ne comptent pas.' : ''}'),
            if (_switchNotice != null) ...[
              const SizedBox(height: 10),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: AppTheme.warning.withAlpha(30), borderRadius: BorderRadius.circular(12)),
                child: Text(_switchNotice!, style: GoogleFonts.dmSans(fontSize: 13, height: 1.4, color: AppTheme.textPrimary)),
              ),
            ],
            const SizedBox(height: 16),
            ...(_usesPoints ? _pointsFields() : _stampFields()),
            const SizedBox(height: 8),
            _toggle(
              '${_s['cardColor'] ?? ''}'.isEmpty ? 'Fond de la carte dans votre couleur principale' : 'Fond de la carte dans la couleur choisie',
              _colorBg,
              (v) => setState(() => _colorBg = v),
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Semantics(liveRegion: true, child: Text(_error!, style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.error))),
            ],
            const SizedBox(height: 20),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: _saving ? null : _save,
                child: _saving ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Enregistrer'),
              ),
            ),
          ]),
        ),
      );

  List<Widget> _stampFields() => [
        _field(_stamps, 'Nombre de visites (2 à 50)', number: true),
        const SizedBox(height: 12),
        _field(_reward, 'Récompense (ex. 10e coupe offerte)'),
        if (_booking) ...[
          const SizedBox(height: 8),
          _toggle('Compter aussi les visites déjà faites', _countPast, (v) => setState(() => _countPast = v)),
        ],
      ];

  List<Widget> _pointsFields() => [
        _field(_perChf, 'Points pour 1 CHF (1 à 100)', number: true),
        const SizedBox(height: 16),
        Text('Récompenses', style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
        const SizedBox(height: 8),
        for (final r in _rewards)
          Padding(
            key: ObjectKey(r),
            padding: const EdgeInsets.only(bottom: 8),
            child: Row(children: [
              Expanded(flex: 5, child: _field(r.name, 'Récompense')),
              const SizedBox(width: 8),
              Expanded(flex: 3, child: _field(r.points, 'Points', number: true)),
              IconButton(
                tooltip: 'Retirer cette récompense',
                onPressed: _rewards.length < 2
                    ? null
                    : () => setState(() {
                          _rewards.remove(r);
                          WidgetsBinding.instance.addPostFrameCallback((_) => r.dispose());
                        }),
                icon: const Icon(Icons.close_rounded, size: 20),
              ),
            ]),
          ),
        if (_rewards.length < 12)
          TextButton.icon(
            onPressed: () => setState(() => _rewards.add(_RewardRow())),
            icon: const Icon(Icons.add_rounded, size: 18),
            label: const Text('Ajouter une récompense'),
          ),
      ];

  Widget _help(String text) => Text(text, style: GoogleFonts.dmSans(fontSize: 13, height: 1.4, color: AppTheme.textSecondary));

  Widget _toggle(String label, bool value, ValueChanged<bool> onChanged) => MergeSemantics(
        child: Row(children: [
          Expanded(child: Text(label, style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textPrimary))),
          Switch(value: value, onChanged: onChanged, activeThumbColor: AppTheme.primary, activeTrackColor: AppTheme.primary.withAlpha(77)),
        ]),
      );

  Widget _field(TextEditingController c, String label, {bool number = false}) => TextField(
        controller: c,
        keyboardType: number ? TextInputType.number : null,
        textCapitalization: number ? TextCapitalization.none : TextCapitalization.sentences,
        style: GoogleFonts.dmSans(color: AppTheme.textPrimary),
        decoration: InputDecoration(labelText: label),
      );
}
