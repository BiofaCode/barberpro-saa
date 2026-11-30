import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../theme/app_text.dart';
import '../theme/app_theme.dart';
import '../services/api_service.dart';
import '../models/booking_model.dart';

class ClientsScreen extends StatefulWidget {
  const ClientsScreen({super.key});

  @override
  State<ClientsScreen> createState() => _ClientsScreenState();
}

class _ClientsScreenState extends State<ClientsScreen> {
  final TextEditingController _searchController = TextEditingController();
  String _searchQuery = '';
  List<Map<String, dynamic>> _clients = [];
  bool _loading = true;
  bool _hasError = false;
  bool _offline = false;

  @override
  void initState() {
    super.initState();
    _loadClients();
  }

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
    if (_searchQuery.isEmpty) return _clients;
    final q = _searchQuery.toLowerCase();
    return _clients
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
                  Expanded(
                    child: Text(
                      'Clients',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppText.display,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Row(
                    children: [
                      GestureDetector(
                        onTap: _loadClients,
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: AppTheme.bgCard,
                            borderRadius: BorderRadius.circular(AppTheme.rSm),
                            border: Border.all(color: AppTheme.border),
                          ),
                          child: const Icon(Icons.refresh_rounded,
                              color: AppTheme.textPrimary, size: 20),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: AppTheme.bgSurface,
                          borderRadius: BorderRadius.circular(AppTheme.rSm),
                        ),
                        child: Text(
                          '${_clients.length} clients',
                          maxLines: 1,
                          style: AppText.num(AppText.caption).copyWith(fontWeight: FontWeight.w600, color: AppTheme.textSecondary),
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
                  color: AppTheme.warning.withAlpha(14),
                  borderRadius: BorderRadius.circular(AppTheme.rSm),
                  border: Border.all(color: AppTheme.warning.withAlpha(120)),
                ),
                child: Row(
                  children: [
                    Icon(Icons.cloud_off_rounded, size: 16, color: AppTheme.warning),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Hors ligne — données en cache, possiblement pas à jour',
                        style: AppText.caption.copyWith(fontWeight: FontWeight.w500, color: AppTheme.warning),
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
                                style: AppText.body.copyWith(color: AppTheme.textMuted),
                              ),
                              const SizedBox(height: 16),
                              ElevatedButton(
                                onPressed: _loadClients,
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: AppTheme.primary,
                                  foregroundColor: AppTheme.onPrimary,
                                  shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(AppTheme.rMd),
                                  ),
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 24, vertical: 12),
                                ),
                                child: const Text('Réessayer'),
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
                                          const Icon(Icons.people_outline_rounded,
                                              size: 32, color: AppTheme.textMuted),
                                          const SizedBox(height: 12),
                                          Text(
                                            _searchQuery.isNotEmpty
                                                ? 'Aucun client trouvé'
                                                : 'Aucun client pour l\'instant',
                                            style: AppText.body.copyWith(color: AppTheme.textMuted),
                                          ),
                                          if (_searchQuery.isEmpty) ...[
                                            const SizedBox(height: 8),
                                            Text(
                                              'Les clients ajoutés depuis l\'admin\nou le site apparaîtront ici',
                                              textAlign: TextAlign.center,
                                              style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textMuted, height: 1.5),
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
    final visits = (client['totalBookings'] ?? client['visits'] ?? 0) as int;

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
          borderRadius: BorderRadius.circular(AppTheme.rMd),
          border: Border.all(color: AppTheme.border),
        ),
        child: Row(
          children: [
            // Avatar
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(
                color: AppTheme.bgSurface,
                borderRadius: BorderRadius.circular(AppTheme.rMd),
              ),
              child: Center(
                child: Text(
                  initials,
                  maxLines: 1,
                  style: AppText.body.copyWith(fontWeight: FontWeight.w600, color: AppTheme.textSecondary),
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
                    style: AppText.body.copyWith(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    phone,
                    style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textSecondary),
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
                      maxLines: 1,
                      style: AppText.num(AppText.label).copyWith(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      visits >= 10 ? 'Client fidèle' : 'Client',
                      style: AppText.caption.copyWith(color: visits >= 10 ? AppTheme.success : AppTheme.textMuted),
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
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.rLg))),
      builder: (_) => _ClientHistorySheet(client: client),
    );
  }
}

// ─── Client History Bottom Sheet ─────────────────────────────────────────────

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
    final filtered = all.where((b) {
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
                  color: AppTheme.borderDark,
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
                    color: AppTheme.bgSurface,
                    borderRadius: BorderRadius.circular(AppTheme.rMd),
                  ),
                  child: Center(
                    child: Text(initials,
                        maxLines: 1,
                        style: AppText.heading.copyWith(color: AppTheme.textSecondary)),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(name, style: AppText.heading.copyWith(fontWeight: FontWeight.w700)),
                      if (phone.isNotEmpty)
                        Text(phone, style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textSecondary)),
                      if (email.isNotEmpty)
                        Text(email, style: AppText.caption),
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
                _StatChip(label: 'Visites', value: '${completed.length}', icon: Icons.check_circle_outline_rounded, color: AppTheme.textSecondary),
                const SizedBox(width: 10),
                _StatChip(label: 'Dépensé', value: '${totalSpent.toInt()} CHF', icon: Icons.payments_outlined, color: AppTheme.textSecondary),
                const SizedBox(width: 10),
                if (_bookings.isNotEmpty)
                  _StatChip(
                    label: 'Dernier RDV',
                    value: DateFormat('d MMM', 'fr_FR').format(_bookings.first.dateTime),
                    icon: Icons.calendar_today_outlined,
                    color: AppTheme.textSecondary,
                  ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Text('Historique des RDV',
                style: AppText.body.copyWith(fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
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
                            const Icon(Icons.event_available_outlined, size: 32, color: AppTheme.textMuted),
                            const SizedBox(height: 12),
                            Text('Aucun RDV trouvé',
                                style: AppText.body.copyWith(color: AppTheme.textMuted)),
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
                              : b.status == BookingStatus.cancelled
                                  ? AppTheme.error
                                  : AppTheme.primary; // status dot only (never text)
                          return Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: AppTheme.bgCard,
                              border: Border.all(color: AppTheme.border),
                              borderRadius: BorderRadius.circular(AppTheme.rMd),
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
                                          style: AppText.body.copyWith(fontWeight: FontWeight.w600)),
                                      Text(
                                        DateFormat("d MMM yyyy 'à' HH:mm", 'fr_FR').format(b.dateTime),
                                        style: AppText.caption,
                                      ),
                                    ],
                                  ),
                                ),
                                Text('${b.price.toInt()} CHF',
                                    maxLines: 1,
                                    style: AppText.num(AppText.body).copyWith(fontWeight: FontWeight.w600)),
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
          color: AppTheme.bgCard,
          borderRadius: BorderRadius.circular(AppTheme.rMd),
          border: Border.all(color: AppTheme.border),
        ),
        child: Column(
          children: [
            Icon(icon, color: color, size: 18),
            const SizedBox(height: 4),
            FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(value,
                  maxLines: 1,
                  style: AppText.num(AppText.label).copyWith(fontWeight: FontWeight.w700)),
            ),
            Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.caption),
          ],
        ),
      ),
    );
  }
}
