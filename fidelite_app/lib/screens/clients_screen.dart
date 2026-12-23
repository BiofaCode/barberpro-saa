import 'package:flutter/material.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import 'client_screen.dart';
import 'join_screen.dart';

class ClientsScreen extends StatefulWidget {
  const ClientsScreen({super.key, required this.api, required this.settings});
  final Api api;
  final CardSettings settings;

  @override
  State<ClientsScreen> createState() => _ClientsScreenState();
}

class _ClientsScreenState extends State<ClientsScreen> {
  List<Client>? _clients;
  Object? _error;
  String _query = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_error != null) setState(() => _error = null);
    try {
      final c = await widget.api.clients();
      if (mounted) setState(() => _clients = c);
    } catch (e) {
      if (!mounted) return;
      _clients == null ? setState(() => _error = e) : ui.showMessage(context, e);
    }
  }

  Future<void> _open(Client c) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ClientScreen(api: widget.api, client: c)));
    _load();
  }

  Future<void> _join() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => JoinScreen(settings: widget.settings)));
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final all = _clients;
    final shown = all?.where((c) => c.matches(_query)).toList();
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
                            ? const ui.Notice(title: 'Aucun client trouvé.')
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

  Widget _row(Client c) => ListTile(
        onTap: () => _open(c),
        contentPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 6),
        title: Text(c.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
        subtitle: c.phone.isEmpty && c.email.isEmpty ? null : Text(c.phone.isEmpty ? c.email : c.phone, style: const TextStyle(fontSize: 15, color: Brand.muted)),
        trailing: c.card.isFull
            ? Row(mainAxisSize: MainAxisSize.min, spacing: 6, children: [
                const Icon(Icons.card_giftcard, color: Brand.accent, size: 20, semanticLabel: 'Récompense disponible'),
                Text(c.card.usesPoints ? c.card.short : 'À offrir', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: Brand.accent)),
              ])
            : Text(c.card.short, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
      );
}
