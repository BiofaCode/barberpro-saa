import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../services/api_service.dart';
import '../theme/app_theme.dart';
import '../widgets/loyalty_settings_sheet.dart';
import 'clients_screen.dart';

/// Le salon a droit à l'onglet « Fidélité » : formule qui l'inclut, ou carte déjà utilisée.
bool salonHasLoyalty(Map<String, dynamic>? salon) {
  final plan = (salon?['subscription'] as Map?)?['plan'] ?? 'pro';
  return plan != 'starter' || (salon?['loyalty'] as Map?)?['enabled'] == true;
}

/// Avancée du client vers sa prochaine récompense, de 0 à 1.
double loyaltyProgress(Map<String, dynamic> client) {
  final l = client['loyalty'];
  if (l is! Map) return 0;
  if (l['mode'] == 'points') return ((l['progress'] ?? 0) as num).toDouble();
  final n = ((l['stampsRequired'] ?? 10) as num).toDouble();
  return n <= 0 ? 0 : ((l['stamps'] ?? 0) as num) / n;
}

/// Clients avec une récompense à offrir, puis ceux qui en sont le plus près (10 au plus).
({List<Map<String, dynamic>> ready, List<Map<String, dynamic>> soon}) loyaltyGroups(List<Map<String, dynamic>> clients) {
  bool ready(Map<String, dynamic> c) => c['loyalty'] is Map && ((c['loyalty']['rewardsAvailable'] ?? 0) as num) > 0;
  final soon = clients.where((c) => !ready(c) && loyaltyProgress(c) >= .5).toList()
    ..sort((a, b) => loyaltyProgress(b).compareTo(loyaltyProgress(a)));
  return (ready: clients.where(ready).toList(), soon: soon.take(10).toList());
}

class LoyaltyScreen extends StatefulWidget {
  const LoyaltyScreen({super.key});

  @override
  State<LoyaltyScreen> createState() => LoyaltyScreenState();
}

class LoyaltyScreenState extends State<LoyaltyScreen> {
  List<Map<String, dynamic>>? _clients;
  bool _failed = false;

  bool get _isEmployee => ApiService.currentUser?['role'] == 'employee';

  @override
  void initState() {
    super.initState();
    reload();
  }

  Future<void> reload() async {
    final (settings, clients) = await (ApiService.getLoyaltySettings(), ApiService.getMyClients()).wait;
    if (!mounted) return;
    setState(() {
      _failed = settings == null;
      if (settings != null) _clients = clients;
    });
  }

  Future<void> _edit({bool enable = false}) async {
    if (await showLoyaltySettingsSheet(context, enable: enable) && mounted) await reload();
  }

  Future<void> _openClient(Map<String, dynamic> client) async {
    await showClientSheet(context, client);
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: ValueListenableBuilder(
            valueListenable: ApiService.loyaltySettings,
            builder: (context, settings, _) => RefreshIndicator(
              color: AppTheme.primary,
              onRefresh: reload,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(20, 20, 20, 24),
                children: [
                  Text('Fidélité', style: GoogleFonts.bricolageGrotesque(fontSize: 28, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                  const SizedBox(height: 16),
                  ..._content(settings),
                ],
              ),
            ),
          ),
        ),
      );

  List<Widget> _content(Map<String, dynamic>? settings) {
    if (settings == null || (_clients == null && !_failed)) {
      return [
        const SizedBox(height: 80),
        if (_failed) ...[
          Center(child: Text('Impossible de charger les données', style: GoogleFonts.dmSans(fontSize: 15, color: AppTheme.textSecondary))),
          const SizedBox(height: 16),
          Center(child: ElevatedButton(onPressed: reload, child: const Text('Réessayer'))),
        ] else
          Center(child: CircularProgressIndicator(color: AppTheme.primary)),
      ];
    }
    if (settings['enabled'] != true) return [_offCard(settings)];

    final groups = loyaltyGroups(_clients ?? const []);
    return [
      _settingsCard(settings),
      const SizedBox(height: 24),
      _sectionTitle('Récompenses à offrir', groups.ready.length),
      if (groups.ready.isEmpty) _empty('Aucune récompense à offrir pour le moment.') else ...groups.ready.map(_clientRow),
      if (groups.soon.isNotEmpty) ...[
        const SizedBox(height: 20),
        _sectionTitle('Bientôt récompensés', groups.soon.length),
        ...groups.soon.map(_clientRow),
      ],
    ];
  }

  Widget _box({required Widget child}) => Container(
        width: double.infinity,
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(color: AppTheme.bgCard, borderRadius: BorderRadius.circular(16), border: Border.all(color: AppTheme.border)),
        child: child,
      );

  Widget _offCard(Map<String, dynamic> settings) => _box(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Faites revenir vos clients', style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
          const SizedBox(height: 6),
          Text(
            'Choisissez des tampons ou des points, puis la récompense. '
            '${settings['booking'] == false ? 'Vos clients reçoivent leur carte sur leur téléphone.' : 'Chaque rendez-vous fait s\'ajoute tout seul à la carte du client.'}',
            style: GoogleFonts.dmSans(fontSize: 14, height: 1.45, color: AppTheme.textSecondary),
          ),
          const SizedBox(height: 14),
          if (settings['allowed'] == false)
            Text('Incluse dans les plans Pro et Premium.', style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textPrimary))
          else if (_isEmployee)
            Text('Seul le propriétaire peut l\'activer.', style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary))
          else
            ElevatedButton(onPressed: () => _edit(enable: true), child: const Text('Créer ma carte')),
        ]),
      );

  Widget _settingsCard(Map<String, dynamic> settings) => _box(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(loyaltyRuleTitle(settings), style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
          const SizedBox(height: 4),
          Text(loyaltyRuleHelp(settings), style: GoogleFonts.dmSans(fontSize: 13, height: 1.4, color: AppTheme.textSecondary)),
          const SizedBox(height: 12),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (!_isEmployee) _smallButton(Icons.tune_rounded, 'Régler la carte', _edit),
            if (settings['joinUrl'] is String) _smallButton(Icons.qr_code_rounded, 'QR code', () => _showQr(settings['joinUrl'] as String)),
          ]),
        ]),
      );

  Widget _smallButton(IconData icon, String label, VoidCallback onTap) => OutlinedButton.icon(
        onPressed: onTap,
        icon: Icon(icon, size: 18),
        label: Text(label),
        style: OutlinedButton.styleFrom(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          textStyle: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600),
        ),
      );

  Widget _sectionTitle(String title, int count) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Text(count > 0 ? '$title ($count)' : title, style: GoogleFonts.dmSans(fontSize: 15, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
      );

  Widget _empty(String text) => Text(text, style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textSecondary));

  Widget _clientRow(Map<String, dynamic> client) {
    final l = client['loyalty'] as Map;
    final ready = ((l['rewardsAvailable'] ?? 0) as num) > 0;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: AppTheme.bgCard,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: AppTheme.border)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _openClient(client),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${client['name'] ?? 'Client'}', style: GoogleFonts.dmSans(fontSize: 15, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                  const SizedBox(height: 4),
                  Text(
                    ready ? '${l['reward']}' : loyaltyMissing(l),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary),
                  ),
                  if (!ready) ...[
                    const SizedBox(height: 8),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(3),
                      child: LinearProgressIndicator(value: loyaltyProgress(client).clamp(0, 1), minHeight: 6, color: AppTheme.primary, backgroundColor: AppTheme.bgSurface),
                    ),
                  ],
                ]),
              ),
              const SizedBox(width: 12),
              if (ready) Icon(Icons.card_giftcard_rounded, color: AppTheme.primary, size: 22),
              const Icon(Icons.chevron_right_rounded, color: AppTheme.textMuted, size: 20),
            ]),
          ),
        ),
      ),
    );
  }

  void _showQr(String url) => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        backgroundColor: AppTheme.bgCard,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
        builder: (ctx) => SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text('Créer sa carte', style: GoogleFonts.bricolageGrotesque(fontSize: 20, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
            const SizedBox(height: 8),
            Text('Le client scanne ce code avec son téléphone et reçoit sa carte.',
                textAlign: TextAlign.center, style: GoogleFonts.dmSans(fontSize: 14, height: 1.4, color: AppTheme.textSecondary)),
            const SizedBox(height: 16),
            QrImageView(data: url, size: 240, backgroundColor: Colors.white),
            const SizedBox(height: 16),
            Wrap(alignment: WrapAlignment.center, spacing: 8, runSpacing: 8, children: [
              _smallButton(Icons.link_rounded, 'Copier le lien', () {
                Clipboard.setData(ClipboardData(text: url));
                Navigator.pop(ctx);
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Lien copié ✅')));
              }),
              _smallButton(Icons.open_in_new_rounded, 'Ouvrir la page', () => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication)),
            ]),
          ]),
        ),
      );
}

/// « Encore 2 visites avant : Coupe offerte »
String loyaltyMissing(Map l) {
  if (l['mode'] == 'points') {
    final next = l['next'];
    return next is Map ? 'Encore ${next['missing']} points avant : ${next['name']}' : '${l['points'] ?? 0} points';
  }
  final n = ((l['remaining'] ?? 0) as num).toInt();
  return 'Encore $n visite${n > 1 ? 's' : ''} avant : ${l['reward'] ?? ''}';
}
