import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import 'client_screen.dart';
import 'comeback_screen.dart';
import 'join_screen.dart';

enum _Filter { all, away, gift }

class ClientsScreen extends StatefulWidget {
  const ClientsScreen({super.key, required this.api, required this.settings});
  final Api api;
  final CardSettings settings;

  @override
  State<ClientsScreen> createState() => _ClientsScreenState();
}

class _ClientsScreenState extends State<ClientsScreen> {
  List<Client>? _clients;
  MonthSummary? _month;
  Object? _error;
  String _query = '';
  _Filter _filter = _Filter.all;

  /// Absent depuis plus de… jours : un café et un coiffeur n'ont pas le même rythme.
  int _days = 30;
  final _now = DateTime.now();

  @override
  void initState() {
    super.initState();
    _load();
    SharedPreferences.getInstance().then((p) => mounted ? setState(() => _days = p.getInt('awayDays') ?? _days) : null);
  }

  Future<void> _load() async {
    if (_error != null) setState(() => _error = null);
    try {
      final c = await widget.api.clients();
      if (mounted) setState(() => _clients = c);
    } catch (e) {
      if (!mounted) return;
      _clients == null ? setState(() => _error = e) : ui.showMessage(context, e);
      return;
    }
    // Avec l'agenda, les passages sont des rendez-vous : ces chiffres seraient trop bas.
    if (widget.settings.booking) return;
    try {
      final m = await widget.api.month();
      if (mounted) setState(() => _month = m);
    } catch (_) {} // la liste des clients suffit
  }

  Future<void> _open(Client c) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) =>
        _filter == _Filter.away && c.offers ? ComebackScreen(api: widget.api, client: c, settings: widget.settings) : ClientScreen(api: widget.api, client: c, settings: widget.settings)));
    _load();
  }

  void _setDays(int days) {
    setState(() => _days = days);
    SharedPreferences.getInstance().then((p) => p.setInt('awayDays', days));
  }

  /// Ceux à qui on peut écrire d'abord, puis les absences les plus récentes.
  List<Client> _away(List<Client> all) => all.where((c) => c.isAway(_days, _now)).toList()
    ..sort((a, b) => a.offers == b.offers ? b.lastVisit!.compareTo(a.lastVisit!) : (a.offers ? -1 : 1));

  Future<void> _join() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => JoinScreen(settings: widget.settings)));
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final all = _clients;
    final away = widget.settings.comeback && all != null ? _away(all) : const <Client>[];
    final gifts = all?.where((c) => c.card.isFull).toList() ?? const <Client>[];
    final list = switch (_filter) { _Filter.all => all, _Filter.away => away, _Filter.gift => gifts };
    final shown = list?.where((c) => c.matches(_query)).toList();
    return SafeArea(
      child: ui.Page(
        maxWidth: 640,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 20, 12, 12),
            child: Row(children: [
              const Expanded(child: ui.PageTitle('Clients')),
              if (widget.settings.joinUrl != null) TextButton.icon(onPressed: _join, icon: const Icon(Icons.qr_code_2), label: const Text('Nouveau client')),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 24),
            child: TextField(
              onChanged: (v) => setState(() => _query = v),
              textInputAction: TextInputAction.search,
              autocorrect: false,
              decoration: const InputDecoration(hintText: 'Nom, téléphone ou e-mail', prefixIcon: Icon(Icons.search)),
            ),
          ),
          if (widget.settings.comeback && all != null && all.isNotEmpty)
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(24, 12, 24, 0),
              child: Row(spacing: 8, children: [
                _chip(_Filter.all, 'Tous'),
                _chip(_Filter.away, 'À faire revenir', away.length),
                _chip(_Filter.gift, 'À offrir', gifts.length),
              ]),
            ),
          if (_filter == _Filter.away)
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 4, 12, 0),
              child: Row(children: [
                const Flexible(child: Text('Pas revenus depuis plus de', style: TextStyle(fontSize: 16, color: Brand.muted))),
                PopupMenuButton<int>(
                  tooltip: 'Changer la durée',
                  initialValue: _days,
                  onSelected: _setDays,
                  itemBuilder: (_) => [for (final d in const [14, 30, 60, 90]) PopupMenuItem(value: d, child: Text('$d jours'))],
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 12),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      Text('$_days jours', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                      const Icon(Icons.expand_more, size: 20),
                    ]),
                  ),
                ),
              ]),
            ),
          if (_month case final m? when _filter == _Filter.all && all != null && all.isNotEmpty && _query.isEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 16, 24, 8),
              child: MergeSemantics(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 6, children: [
                  const Text('Ce mois-ci', style: TextStyle(fontSize: 15, color: Brand.muted)),
                  Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 12, children: [
                    _figure(m.visits, m.visits > 1 ? 'passages' : 'passage'),
                    _figure(m.rewards, m.rewards > 1 ? 'récompenses offertes' : 'récompense offerte'),
                    _figure(m.newClients, m.newClients > 1 ? 'nouveaux clients' : 'nouveau client'),
                  ]),
                ]),
              ),
            ),
          const SizedBox(height: 8),
          Expanded(
            child: _error != null
                ? ui.Notice(title: 'Impossible de charger vos clients.', text: '$_error', action: 'Réessayer', onAction: _load)
                : shown == null
                    ? const ui.Spinner()
                    : all!.isEmpty
                        ? ui.Notice(
                            title: 'Pas encore de client.',
                            text: 'Montrez votre QR code : chaque client crée sa carte en quelques secondes, sans installer d\'app.',
                            action: widget.settings.joinUrl == null ? null : 'Afficher le QR code',
                            onAction: _join)
                        : shown.isEmpty
                            ? ui.Notice(
                                title: _query.isNotEmpty
                                    ? 'Aucun client trouvé.'
                                    : _filter == _Filter.away ? 'Personne ne manque à l\'appel.' : 'Aucune récompense à offrir.')
                            : RefreshIndicator(
                                onRefresh: _load,
                                child: ListView.separated(
                                  itemCount: shown.length,
                                  separatorBuilder: (_, _) => const Divider(height: 1, indent: 24, endIndent: 24, color: Brand.line),
                                  itemBuilder: (_, i) => _row(shown[i]),
                                ),
                              ),
          ),
        ]),
      ),
    );
  }

  Widget _figure(int n, String label) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('$n', style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800, letterSpacing: -.5, height: 1.1)),
          Text(label, style: const TextStyle(fontSize: 14, height: 1.25)),
        ]),
      );

  Widget _chip(_Filter f, String label, [int count = 0]) {
    final on = f == _filter;
    return ChoiceChip(
      label: Text(count > 0 ? '$label $count' : label),
      selected: on,
      onSelected: (_) => setState(() => _filter = f),
      showCheckmark: false,
      selectedColor: Brand.ink,
      backgroundColor: Brand.surface,
      labelStyle: TextStyle(fontFamily: 'Brand', fontSize: 16, fontWeight: FontWeight.w600, color: on ? Colors.white : Brand.ink),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
      shape: const StadiumBorder(),
      side: BorderSide(color: on ? Brand.ink : Brand.line, width: 1.5),
    );
  }

  String _details(Client c) {
    if (_filter != _Filter.away) return c.phone.isEmpty ? c.email : c.phone;
    final last = agoText(c.lastVisit!, _now);
    if (!c.offers) return '$last, n\'a pas accepté les offres';
    return c.nudgedAt == null || c.nudgedAt!.isBefore(c.lastVisit!) ? last : '$last, message envoyé ${agoText(c.nudgedAt!, _now)}';
  }

  Widget _row(Client c) => ListTile(
        onTap: () => _open(c),
        contentPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 6),
        title: Text(c.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
        subtitle: _details(c).isEmpty ? null : Text(_details(c), style: const TextStyle(fontSize: 15, color: Brand.muted)),
        trailing: c.card.isFull
            ? Row(mainAxisSize: MainAxisSize.min, spacing: 6, children: [
                const Icon(Icons.card_giftcard, color: Brand.ink, size: 20, semanticLabel: 'Récompense disponible'),
                Text(c.card.usesPoints ? c.card.short : 'À offrir', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: Brand.ink)),
              ])
            : Text(c.card.short, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
      );
}
