import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:intl/intl.dart';
import '../theme/app_theme.dart';
import '../services/api_service.dart';
import '../models/booking_model.dart';

class ClientsScreen extends StatefulWidget {
  const ClientsScreen({super.key});

  @override
  State<ClientsScreen> createState() => ClientsScreenState();
}

class ClientsScreenState extends State<ClientsScreen> {
  final TextEditingController _searchController = TextEditingController();
  String _searchQuery = '';
  List<Map<String, dynamic>> _clients = [];
  bool _loading = true;
  bool _hasError = false;
  bool _offline = false;
  String _segment = 'all';

  // Catégories calculées par le serveur (insights.segments / inactiveDays).
  static const _segments = <String, String>{
    'all': 'Tous',
    'new': 'Nouveaux',
    'loyal': 'Fidèles',
    'inactive30': 'Inactifs 30 j',
    'inactive60': 'Inactifs 60 j',
    'inactive90': 'Inactifs 90 j',
    'at_risk': 'À risque',
  };

  static Map<String, dynamic> _insights(Map<String, dynamic> c) =>
      c['insights'] is Map ? Map<String, dynamic>.from(c['insights']) : const {};

  static bool _inSegment(Map<String, dynamic> c, String segment) {
    if (segment == 'all') return true;
    final i = _insights(c);
    final segs = (i['segments'] as List?)?.cast<String>() ?? const [];
    if (segment.startsWith('inactive')) {
      final days = int.parse(segment.substring(8));
      return (i['inactiveDays'] as num? ?? 0) >= days;
    }
    return segs.contains(segment);
  }

  int _countFor(String segment) => _clients.where((c) => _inSegment(c, segment)).length;

  @override
  void initState() {
    super.initState();
    _loadClients();
  }

  Future<void> reload() => _loadClients();

  Future<void> _loadClients() async {
    setState(() {
      _hasError = false;
    });
    // Show cached clients immediately so the tab is never empty offline.
    if (_clients.isEmpty) {
      final cached = await ApiService.getCachedClients();
      if (mounted && cached != null && cached.isNotEmpty) {
        setState(() {
          _clients = cached;
          _loading = false;
        });
      } else if (mounted) {
        setState(() => _loading = true);
      }
    }

    try {
      final clients = await ApiService.getMyClients();
      if (!mounted) return;
      // Network returned nothing but we have cache → likely offline, keep cache.
      if (clients.isEmpty && _clients.isNotEmpty) {
        setState(() {
          _offline = true;
          _loading = false;
        });
        return;
      }
      setState(() {
        _clients = clients;
        _offline = false;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        // Only a hard error if we have nothing to show.
        _hasError = _clients.isEmpty;
        _offline = _clients.isNotEmpty;
        _loading = false;
      });
    }
  }

  List<Map<String, dynamic>> get _filteredClients {
    final inSegment = _clients.where((c) => _inSegment(c, _segment)).toList();
    if (_searchQuery.isEmpty) return inSegment;
    final q = _searchQuery.toLowerCase();
    return inSegment
        .where((c) =>
            (c['name'] as String? ?? '').toLowerCase().contains(q) ||
            (c['phone'] as String? ?? '').toLowerCase().contains(q))
        .toList();
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 20, 20, 0),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Clients',
                    style: GoogleFonts.bricolageGrotesque(
                      fontSize: 28,
                      fontWeight: FontWeight.w700,
                      color: AppTheme.textPrimary,
                    ),
                  ),
                  Row(
                    children: [
                      GestureDetector(
                        onTap: _loadClients,
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: AppTheme.bgCard,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Icon(Icons.refresh_rounded,
                              color: AppTheme.primary, size: 20),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: AppTheme.primary.withAlpha(26),
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: Text(
                          '${_clients.length} clients',
                          style: GoogleFonts.dmSans(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: AppTheme.primary,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),

            // Offline banner — shown when displaying cached data without network.
            if (_offline)
              Container(
                margin: const EdgeInsets.fromLTRB(20, 12, 20, 0),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                decoration: BoxDecoration(
                  color: AppTheme.warning.withAlpha(30),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: AppTheme.warning.withAlpha(120)),
                ),
                child: Row(
                  children: [
                    Icon(Icons.cloud_off_rounded, size: 16, color: AppTheme.warning),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Hors ligne — données en cache, possiblement pas à jour',
                        style: GoogleFonts.dmSans(
                            fontSize: 12, fontWeight: FontWeight.w500, color: AppTheme.warning),
                      ),
                    ),
                  ],
                ),
              ),

            // Search
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
              child: TextField(
                controller: _searchController,
                onChanged: (v) => setState(() => _searchQuery = v),
                decoration: InputDecoration(
                  hintText: 'Rechercher par nom ou téléphone...',
                  prefixIcon: Icon(
                    Icons.search_rounded,
                    color: AppTheme.textMuted,
                  ),
                  suffixIcon: _searchQuery.isNotEmpty
                      ? IconButton(
                          icon: Icon(Icons.clear_rounded,
                              color: AppTheme.textMuted),
                          onPressed: () {
                            _searchController.clear();
                            setState(() => _searchQuery = '');
                          },
                        )
                      : null,
                ),
              ),
            ),

            // Catégories
            SizedBox(
              height: 40,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 20),
                children: _segments.entries.map((e) {
                  final selected = _segment == e.key;
                  final count = e.key == 'all' ? _clients.length : _countFor(e.key);
                  return Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text('${e.value} ($count)'),
                      selected: selected,
                      onSelected: (_) => setState(() => _segment = e.key),
                      labelStyle: GoogleFonts.dmSans(
                        fontSize: 12,
                        fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                        color: selected ? Colors.white : AppTheme.textSecondary,
                      ),
                      selectedColor: e.key == 'at_risk' ? AppTheme.error : AppTheme.primary,
                      backgroundColor: AppTheme.bgCard,
                      showCheckmark: false,
                      side: BorderSide(color: selected ? Colors.transparent : AppTheme.border),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
                    ),
                  );
                }).toList(),
              ),
            ),
            const SizedBox(height: 4),

            // Client list
            Expanded(
              child: _loading
                  ? Center(
                      child: CircularProgressIndicator(color: AppTheme.primary),
                    )
                  : _hasError
                      ? Center(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(Icons.wifi_off_rounded,
                                  size: 48, color: AppTheme.textMuted),
                              const SizedBox(height: 16),
                              Text(
                                'Impossible de charger les données',
                                style: GoogleFonts.dmSans(
                                  fontSize: 15,
                                  color: AppTheme.textMuted,
                                ),
                              ),
                              const SizedBox(height: 16),
                              ElevatedButton(
                                onPressed: _loadClients,
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: AppTheme.primary,
                                  foregroundColor: Colors.white,
                                  shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(12),
                                  ),
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 24, vertical: 12),
                                ),
                                child: Text('Réessayer',
                                    style: GoogleFonts.dmSans(
                                        fontWeight: FontWeight.w600)),
                              ),
                            ],
                          ),
                        )
                      : RefreshIndicator(
                          color: AppTheme.primary,
                          onRefresh: _loadClients,
                          child: _filteredClients.isEmpty
                              ? ListView(
                                  physics:
                                      const AlwaysScrollableScrollPhysics(),
                                  children: [
                                    const SizedBox(height: 80),
                                    Center(
                                      child: Column(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          const Text('👥',
                                              style:
                                                  TextStyle(fontSize: 48)),
                                          const SizedBox(height: 12),
                                          Text(
                                            _searchQuery.isNotEmpty || _segment != 'all'
                                                ? 'Aucun client trouvé'
                                                : 'Aucun client pour l\'instant',
                                            style: GoogleFonts.dmSans(
                                              fontSize: 15,
                                              color: AppTheme.textMuted,
                                            ),
                                          ),
                                          if (_searchQuery.isEmpty && _segment == 'all') ...[
                                            const SizedBox(height: 8),
                                            Text(
                                              'Les clients ajoutés depuis l\'admin\nou le site apparaîtront ici',
                                              textAlign: TextAlign.center,
                                              style: GoogleFonts.dmSans(
                                                fontSize: 13,
                                                color: AppTheme.textMuted,
                                                height: 1.5,
                                              ),
                                            ),
                                          ],
                                        ],
                                      ),
                                    ),
                                  ],
                                )
                              : ListView.builder(
                                  physics:
                                      const AlwaysScrollableScrollPhysics(),
                                  padding:
                                      const EdgeInsets.fromLTRB(20, 8, 20, 20),
                                  itemCount: _filteredClients.length,
                                  itemBuilder: (context, index) {
                                    final client = _filteredClients[index];
                                    return _buildClientCard(client);
                                  },
                                ),
                        ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildClientCard(Map<String, dynamic> client) {
    final name = client['name'] as String? ?? 'Client';
    final phone = client['phone'] as String? ?? '';
    final insights = _insights(client);
    final visits = ((insights['visits'] ?? client['totalBookings'] ?? client['visits'] ?? 0) as num).toInt();
    final badge = clientBadge(client);

    final initials = name
        .split(' ')
        .map((n) => n.isNotEmpty ? n[0] : '')
        .join()
        .toUpperCase();

    return GestureDetector(
      onTap: () => _showClientHistory(client),
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTheme.bgCard,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: Colors.white.withAlpha(10)),
        ),
        child: Row(
          children: [
            // Avatar
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  colors: [AppTheme.primary, AppTheme.primaryDark],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                borderRadius: BorderRadius.circular(14),
              ),
              child: Center(
                child: Text(
                  initials,
                  style: GoogleFonts.dmSans(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: AppTheme.bgDark,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 14),

            // Info
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    name,
                    style: GoogleFonts.dmSans(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: AppTheme.textPrimary,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    phone,
                    style: GoogleFonts.dmSans(
                      fontSize: 13,
                      color: AppTheme.textSecondary,
                    ),
                  ),
                ],
              ),
            ),

            // Visit count + chevron
            Row(
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      '$visits visite${visits == 1 ? '' : 's'}',
                      style: GoogleFonts.dmSans(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: AppTheme.primary,
                      ),
                    ),
                    if (loyaltyLabel(client) != null) ...[
                      const SizedBox(height: 4),
                      Text(
                        loyaltyLabel(client)!.$1,
                        style: GoogleFonts.dmSans(fontSize: 11, fontWeight: FontWeight.w600, color: loyaltyLabel(client)!.$2),
                      ),
                    ],
                    const SizedBox(height: 4),
                    Text(
                      badge.$1,
                      style: GoogleFonts.dmSans(
                        fontSize: 11,
                        fontWeight: badge.$2 == AppTheme.textMuted ? FontWeight.w400 : FontWeight.w600,
                        color: badge.$2,
                      ),
                    ),
                  ],
                ),
                const SizedBox(width: 8),
                Icon(Icons.chevron_right_rounded, color: AppTheme.textMuted, size: 18),
              ],
            ),
          ],
        ),
      ),
    );
  }

  void _showClientHistory(Map<String, dynamic> client) {
    showClientSheet(context, client).whenComplete(() {
      // La carte de fidélité a pu changer dans la fiche.
      if (mounted) setState(() {});
    });
  }
}

// ─── Client History Bottom Sheet ─────────────────────────────────────────────

/// Fiche d'un client (onglets Clients et Fidélité). Sa carte est mise à jour dans [client].
Future<void> showClientSheet(BuildContext context, Map<String, dynamic> client) => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (_) => _ClientHistorySheet(client: client),
    );

class _ClientHistorySheet extends StatefulWidget {
  final Map<String, dynamic> client;
  const _ClientHistorySheet({required this.client});

  @override
  State<_ClientHistorySheet> createState() => _ClientHistorySheetState();
}

class _ClientHistorySheetState extends State<_ClientHistorySheet> {
  List<BookingModel> _bookings = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final all = await ApiService.getMyBookings();
    if (!mounted) return;
    final phone = widget.client['phone'] as String? ?? '';
    final name = widget.client['name'] as String? ?? '';
    final id = widget.client['_id']?.toString();
    final filtered = all.where((b) {
      if (id != null && b.clientId == id) return true;
      if (phone.isNotEmpty && b.clientPhone == phone) return true;
      if (name.isNotEmpty && b.clientName == name) return true;
      return false;
    }).toList()
      ..sort((a, b) => b.dateTime.compareTo(a.dateTime));
    setState(() {
      _bookings = filtered;
      _loading = false;
    });
  }

  bool _loyaltyBusy = false;

  Map get _card => widget.client['loyalty'] as Map? ?? const {};

  /// Envoie l'action, met la carte à jour et affiche le résultat. Renvoie la réponse du serveur.
  Future<Map<String, dynamic>?> _loyalty(String action, Map<String, dynamic> body, String done) async {
    final id = widget.client['_id']?.toString();
    if (id == null || _loyaltyBusy) return null;
    setState(() => _loyaltyBusy = true);
    final (data, error) = await ApiService.loyaltyAction(id, action, body);
    if (!mounted) return null;
    final card = data?['card'] is Map ? data!['card'] as Map : data;
    setState(() {
      _loyaltyBusy = false;
      // Garde le lien et les couleurs, que cette réponse ne contient pas.
      if (card != null) widget.client['loyalty'] = {..._card, ...card};
    });
    if (data?['result'] != 'recent') {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error ?? done)));
    }
    return data;
  }

  Future<bool> _confirm(String title, String text, String yes) async =>
      await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(title),
          content: Text(text),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')),
            TextButton(onPressed: () => Navigator.pop(ctx, true), child: Text(yes)),
          ],
        ),
      ) ==
      true;

  Future<void> _redeem() async {
    if (_card['mode'] != 'points') {
      final ok = await _confirm('Récompense offerte ?', 'Confirmez que « ${_card['reward'] ?? 'la récompense'} » a été offert. Une nouvelle carte commence.', 'Confirmer');
      if (ok && mounted) await _loyalty('redeem', const {}, 'Récompense offerte, nouvelle carte ✅');
      return;
    }
    final points = (_card['points'] ?? 0) as num;
    final reward = await showDialog<Map>(
      context: context,
      builder: (ctx) => SimpleDialog(title: const Text('Quelle récompense ?'), children: [
        for (final r in (_card['rewards'] as List? ?? const []).cast<Map>())
          if ((r['points'] as num) <= points)
            SimpleDialogOption(
              padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
              onPressed: () => Navigator.pop(ctx, r),
              child: Text('${r['name']} · ${r['points']} points', style: const TextStyle(fontSize: 16)),
            ),
      ]),
    );
    if (reward != null && mounted) await _loyalty('redeem', {'rewardId': reward['id']}, '« ${reward['name']} » offert ✅');
  }

  Future<void> _adjust(int delta) async {
    if (_card['mode'] != 'points') {
      await _loyalty('adjust', {'delta': delta}, 'Carte mise à jour ✅');
      return;
    }
    if (delta < 0) {
      final n = await showDialog<double>(context: context, builder: (_) => const _NumberDialog(title: 'Retirer des points', label: 'Nombre de points', action: 'Retirer', whole: true));
      if (n != null && mounted) await _loyalty('adjust', {'points': -n.toInt()}, 'Carte mise à jour ✅');
      return;
    }
    final amount = await showDialog<double>(
      context: context,
      builder: (_) => _NumberDialog(
        title: 'Ajouter des points',
        label: 'Montant payé (CHF)',
        action: 'Ajouter',
        help: ApiService.currentSalon?['subscription']?['plan'] == 'fidelite' ? null : 'Les rendez-vous donnent leurs points tout seuls. Ajoutez ici les autres achats.',
      ),
    );
    if (amount == null || !mounted) return;
    final r = await _loyalty('scan', {'amount': amount}, 'Points ajoutés ✅');
    if (r?['result'] != 'recent' || !mounted) return;
    final ok = await _confirm(
      'Ajouter quand même ?',
      r?['reason'] == 'booking'
          ? 'Ce client a un rendez-vous aujourd\'hui, qui donne ses points tout seul. Continuez seulement pour un autre achat.'
          : 'Le même montant vient déjà d\'être ajouté.',
      'Ajouter',
    );
    if (ok && mounted) await _loyalty('scan', {'amount': amount, 'force': true}, 'Points ajoutés ✅');
  }

  Future<void> _sendLoyalty(String channel) async {
    final id = widget.client['_id']?.toString();
    if (id == null || _loyaltyBusy) return;
    setState(() => _loyaltyBusy = true);
    final (data, error) = await ApiService.sendLoyaltyCard(id, channel);
    var message = error ?? 'Carte envoyée ✅';
    if (error == null && channel == 'whatsapp') {
      final uri = Uri.tryParse((data?['url'] as String?) ?? '');
      var opened = false;
      try {
        opened = uri != null && await launchUrl(uri, mode: LaunchMode.externalApplication);
      } catch (_) {}
      message = opened ? '' : 'Impossible d\'ouvrir WhatsApp';
    }
    if (!mounted) return;
    setState(() => _loyaltyBusy = false);
    if (message.isNotEmpty) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.client['name'] as String? ?? 'Client';
    final phone = widget.client['phone'] as String? ?? '';
    final email = widget.client['email'] as String? ?? '';
    final initials = name.split(' ').map((n) => n.isNotEmpty ? n[0] : '').join().toUpperCase();

    final completed = _bookings.where((b) => b.status == BookingStatus.completed).toList();
    final totalSpent = completed.fold<double>(0, (sum, b) => sum + b.price);

    return DraggableScrollableSheet(
      initialChildSize: 0.75,
      maxChildSize: 0.95,
      minChildSize: 0.4,
      expand: false,
      builder: (_, scrollCtrl) => Column(
        children: [
          // Drag handle
          Padding(
            padding: const EdgeInsets.only(top: 12, bottom: 4),
            child: Center(
              child: Container(
                width: 36, height: 4,
                decoration: BoxDecoration(
                  color: AppTheme.textMuted.withAlpha(80),
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
          ),
          // Client header
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
            child: Row(
              children: [
                Container(
                  width: 52, height: 52,
                  decoration: BoxDecoration(
                    gradient: LinearGradient(colors: [AppTheme.primary, AppTheme.primaryDark]),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Center(
                    child: Text(initials,
                        style: GoogleFonts.dmSans(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.bgDark)),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name, style: GoogleFonts.bricolageGrotesque(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                      if (phone.isNotEmpty)
                        Text(phone, style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary)),
                      if (email.isNotEmpty)
                        Text(email, style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          // Stats row
          if (!_loading) Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Row(
              children: [
                _StatChip(label: 'Visites', value: '${completed.length}', icon: Icons.check_circle_rounded, color: AppTheme.success),
                const SizedBox(width: 10),
                _StatChip(label: 'Dépensé', value: '${totalSpent.toInt()} CHF', icon: Icons.payments_rounded, color: AppTheme.primary),
                const SizedBox(width: 10),
                if (_bookings.isNotEmpty)
                  _StatChip(
                    label: 'Dernier RDV',
                    value: DateFormat('d MMM', 'fr_FR').format(_bookings.first.dateTime),
                    icon: Icons.calendar_today_rounded,
                    color: AppTheme.warning,
                  ),
              ],
            ),
          ),
          if (_infoLine(widget.client) != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: clientBadge(widget.client).$2.withAlpha(20),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(_infoLine(widget.client)!,
                    style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w600, color: clientBadge(widget.client).$2)),
              ),
            ),
          if (widget.client['loyalty'] is Map)
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
              child: LoyaltyCardView(
                card: Map<String, dynamic>.from(widget.client['loyalty']),
                clientName: name,
                busy: _loyaltyBusy,
                onRedeem: _redeem,
                onAdjust: _adjust,
                onSend: _sendLoyalty,
                hasPhone: phone.isNotEmpty,
                hasEmail: email.isNotEmpty,
              ),
            ),
          const SizedBox(height: 16),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Text('Historique des RDV',
                style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
          ),
          const SizedBox(height: 8),
          Expanded(
            child: _loading
                ? Center(child: CircularProgressIndicator(color: AppTheme.primary))
                : _bookings.isEmpty
                    ? Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text('📅', style: TextStyle(fontSize: 40)),
                            const SizedBox(height: 12),
                            Text('Aucun RDV trouvé',
                                style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textMuted)),
                          ],
                        ),
                      )
                    : ListView.separated(
                        controller: scrollCtrl,
                        padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
                        itemCount: _bookings.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 8),
                        itemBuilder: (_, i) {
                          final b = _bookings[i];
                          final color = b.status == BookingStatus.completed
                              ? AppTheme.success
                              : b.status == BookingStatus.cancelled || b.status == BookingStatus.noShow
                                  ? AppTheme.error
                                  : AppTheme.primary;
                          return Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: AppTheme.bgDark,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Row(
                              children: [
                                Container(
                                  width: 8, height: 8,
                                  decoration: BoxDecoration(color: color, shape: BoxShape.circle),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(b.serviceName,
                                          style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                                      Text(
                                        DateFormat("d MMM yyyy 'à' HH:mm", 'fr_FR').format(b.dateTime) +
                                            (b.status == BookingStatus.noShow
                                                ? ' · Absent'
                                                : b.status == BookingStatus.cancelled
                                                    ? ' · Annulé'
                                                    : b.late ? ' · En retard' : ''),
                                        style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted),
                                      ),
                                    ],
                                  ),
                                ),
                                Text('${b.price.toInt()} CHF',
                                    style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.primary)),
                              ],
                            ),
                          );
                        },
                      ),
          ),
        ],
      ),
    );
  }
}

class _StatChip extends StatelessWidget {
  final String label;
  final String value;
  final IconData icon;
  final Color color;

  const _StatChip({required this.label, required this.value, required this.icon, required this.color});

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 10),
        decoration: BoxDecoration(
          color: color.withAlpha(20),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Column(
          children: [
            Icon(icon, color: color, size: 18),
            const SizedBox(height: 4),
            Text(value, style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w700, color: color)),
            Text(label, style: GoogleFonts.dmSans(fontSize: 10, color: AppTheme.textMuted)),
          ],
        ),
      ),
    );
  }
}

/// Libellé + couleur affichés sur la fiche d'un client, par ordre d'importance.
(String, Color) clientBadge(Map<String, dynamic> client) {
  final i = client['insights'] is Map ? Map<String, dynamic>.from(client['insights']) : const <String, dynamic>{};
  final segs = (i['segments'] as List?)?.cast<String>() ?? const <String>[];
  if (segs.contains('at_risk')) return ('À risque', AppTheme.error);
  final inactive = (i['inactiveDays'] as num? ?? 0).toInt();
  if (segs.contains('inactive')) return ('Inactif · $inactive j', AppTheme.warning);
  if (segs.contains('loyal')) return ('Client fidèle', AppTheme.success);
  if (segs.contains('new')) return ('Nouveau client', const Color(0xFF2563EB));
  if (i.isEmpty) {
    // Ancienne donnée en cache (avant les catégories)
    final visits = ((client['totalBookings'] ?? 0) as num).toInt();
    if (visits >= 10) return ('Client fidèle', AppTheme.success);
  }
  return ('Client', AppTheme.textMuted);
}

/// Explication affichée en haut de l'historique (à risque / inactif).
String? _infoLine(Map<String, dynamic> client) {
  final i = client['insights'] is Map ? Map<String, dynamic>.from(client['insights']) : const <String, dynamic>{};
  final segs = (i['segments'] as List?)?.cast<String>() ?? const <String>[];
  final parts = <String>[];
  if (segs.contains('at_risk')) {
    final reasons = (i['riskReasons'] as List?)?.cast<String>() ?? const <String>[];
    parts.add('⚠️ À risque : ${reasons.join(', ')} sur 12 mois');
  }
  if (segs.contains('inactive')) {
    parts.add('💤 Pas venu depuis ${i['inactiveDays']} jours, aucun RDV prévu');
  }
  if (segs.contains('loyal')) parts.add('⭐ Client fidèle : ${i['visitsLastYear']} visites sur 12 mois');
  if (segs.contains('new')) parts.add('🆕 Nouveau client');
  return parts.isEmpty ? null : parts.join('\n');
}

/// Petit libellé « carte de fidélité » sur la liste (null si la carte n'est pas activée).
(String, Color)? loyaltyLabel(Map<String, dynamic> client) {
  final l = client['loyalty'];
  if (l is! Map) return null;
  if (((l['rewardsAvailable'] ?? 0) as num) > 0) return ('🎁 Récompense à offrir', AppTheme.success);
  if (l['mode'] == 'points') return ('🎟️ ${l['points'] ?? 0} points', AppTheme.textSecondary);
  return ('🎟️ ${l['stamps']}/${l['stampsRequired']}', AppTheme.textSecondary);
}

Color _hexColor(dynamic hex, Color fallback) {
  final v = hex is String && RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(hex) ? int.tryParse(hex.substring(1), radix: 16) : null;
  return v == null ? fallback : Color(0xFF000000 | v);
}

/// Saisie d'un nombre : montant en francs (« 18,50 ») ou nombre de points ([whole]).
class _NumberDialog extends StatefulWidget {
  const _NumberDialog({required this.title, required this.label, required this.action, this.help, this.whole = false});
  final String title, label, action;
  final String? help;
  final bool whole;

  @override
  State<_NumberDialog> createState() => _NumberDialogState();
}

class _NumberDialogState extends State<_NumberDialog> {
  final _ctrl = TextEditingController();

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  double? get _value {
    final t = _ctrl.text.trim().replaceAll(',', '.');
    if (!RegExp(widget.whole ? r'^\d{1,6}$' : r'^\d{1,5}(\.\d{1,2})?$').hasMatch(t)) return null;
    final v = double.parse(t);
    return v > 0 ? v : null;
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.title),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          TextField(
            controller: _ctrl,
            autofocus: true,
            keyboardType: TextInputType.numberWithOptions(decimal: !widget.whole),
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(labelText: widget.label),
          ),
          if (widget.help != null) ...[const SizedBox(height: 12), Text(widget.help!, style: const TextStyle(fontSize: 14))],
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Annuler')),
          TextButton(onPressed: _value == null ? null : () => Navigator.pop(context, _value), child: Text(widget.action)),
        ],
      );
}

/// Carte de fidélité aux couleurs du salon (`theme` renvoyé par le serveur), avec
/// les boutons pour l'envoyer au client.
class LoyaltyCardView extends StatelessWidget {
  final Map<String, dynamic> card;
  final String clientName;
  final bool busy;
  final VoidCallback onRedeem;
  final void Function(int delta) onAdjust;
  final void Function(String channel) onSend;
  final bool hasPhone;
  final bool hasEmail;

  const LoyaltyCardView({
    super.key,
    required this.card,
    required this.clientName,
    required this.busy,
    required this.onRedeem,
    required this.onAdjust,
    required this.onSend,
    this.hasPhone = false,
    this.hasEmail = false,
  });

  @override
  Widget build(BuildContext context) {
    final n = ((card['stampsRequired'] ?? 10) as num).toInt();
    final stamps = ((card['stamps'] ?? 0) as num).toInt();
    final remaining = ((card['remaining'] ?? 0) as num).toInt();
    final full = ((card['rewardsAvailable'] ?? 0) as num) > 0;
    final usesPoints = card['mode'] == 'points';
    final points = ((card['points'] ?? 0) as num).toInt();
    final next = card['next'] as Map?;
    final nextText = next == null ? '' : 'Encore ${next['missing']} points avant : ${next['name']}';
    final reward = (card['reward'] as String?) ?? '';
    final url = card['url'] as String?;
    final theme = card['theme'] is Map ? card['theme'] as Map : const {};
    final bg = _hexColor(theme['bg'], const Color(0xFF2448E0));
    final fg = _hexColor(theme['fg'], Colors.white);
    final stampColor = _hexColor(theme['stamp'], Colors.white);
    final stampIcon = _hexColor(theme['stampIcon'], const Color(0xFF2448E0));
    final visitIcon = theme['icon'] == 'check' ? Icons.check_rounded : Icons.content_cut_rounded;
    final sendStyle = OutlinedButton.styleFrom(foregroundColor: fg, side: BorderSide(color: fg.withAlpha(110)));

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: bg,
        border: Border.all(color: Colors.white.withAlpha(20)),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text('Carte de fidélité', style: GoogleFonts.dmSans(fontSize: 13, color: fg))),
              Text(usesPoints ? '$points points' : '$stamps/$n', style: GoogleFonts.dmSans(fontSize: 18, fontWeight: FontWeight.w700, color: fg)),
            ],
          ),
          const SizedBox(height: 10),
          if (usesPoints)
            ClipRRect(
              borderRadius: BorderRadius.circular(6),
              child: LinearProgressIndicator(
                value: ((card['progress'] ?? 0) as num).toDouble().clamp(0, 1),
                minHeight: 12,
                color: stampColor,
                backgroundColor: fg.withAlpha(50),
              ),
            )
          else
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: List.generate(n, (i) {
              final on = i < stamps;
              final last = i == n - 1;
              return Container(
                width: 34, height: 34,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: on ? stampColor : null,
                  border: on ? null : Border.all(color: last ? stampColor : fg.withAlpha(90), width: 2),
                ),
                child: Icon(last ? Icons.card_giftcard_rounded : (on ? visitIcon : null), size: 16, color: on ? stampIcon : stampColor),
              );
            }),
          ),
          const SizedBox(height: 10),
          Text(
            usesPoints
                ? [if (full) 'À offrir : $reward', if (next != null) nextText].join('\n')
                : full ? 'Carte pleine : $reward' : (remaining == 1 ? 'Plus qu\'un tampon avant : $reward' : 'Encore $remaining visites avant : $reward'),
            style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w600, color: fg),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              if (full)
                ElevatedButton(
                  onPressed: busy ? null : onRedeem,
                  style: ElevatedButton.styleFrom(backgroundColor: stampColor, foregroundColor: stampIcon),
                  child: Text(usesPoints ? 'Offrir' : 'Récompense offerte'),
                ),
              const Spacer(),
              if (url != null)
                IconButton(
                  tooltip: 'Copier le lien de sa carte',
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: url));
                    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Lien de la carte copié ✅')));
                  },
                  icon: Icon(Icons.link_rounded, color: fg),
                ),
              IconButton(
                tooltip: usesPoints ? 'Retirer des points' : 'Retirer un tampon',
                onPressed: busy || (usesPoints ? points : stamps) == 0 ? null : () => onAdjust(-1),
                icon: Icon(Icons.remove_circle_outline_rounded, color: fg),
              ),
              IconButton(
                tooltip: usesPoints ? 'Ajouter des points' : 'Ajouter un tampon',
                onPressed: busy ? null : () => onAdjust(1),
                icon: Icon(Icons.add_circle_outline_rounded, color: fg),
              ),
            ],
          ),
          if (hasPhone || hasEmail) ...[
            const SizedBox(height: 6),
            Text('Envoyer la carte au client', style: GoogleFonts.dmSans(fontSize: 13, color: fg)),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                if (hasPhone)
                  ElevatedButton(
                    onPressed: busy ? null : () => onSend('whatsapp'),
                    style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF25D366), foregroundColor: const Color(0xFF0B2B17)),
                    child: const Text('WhatsApp'),
                  ),
                if (hasEmail) OutlinedButton(onPressed: busy ? null : () => onSend('email'), style: sendStyle, child: const Text('E-mail')),
                if (hasPhone) OutlinedButton(onPressed: busy ? null : () => onSend('sms'), style: sendStyle, child: const Text('SMS (1 crédit)')),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
