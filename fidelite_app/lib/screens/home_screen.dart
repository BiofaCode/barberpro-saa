import 'package:flutter/material.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import 'card_screen.dart';
import 'clients_screen.dart';
import 'scan_screen.dart';
import 'setup_screen.dart';

/// Trois onglets. L'app s'ouvre sur le scanner.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.api});
  final Api api;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;
  CardSettings? _settings;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final s = await widget.api.settings();
      if (mounted) setState(() => _settings = s);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  /// Commerce neuf : le propriétaire règle d'abord sa carte.
  bool _guided(CardSettings s) => s.setup && s.pointsAllowed && widget.api.canEdit;

  Widget _body(CardSettings s) {
    if (!s.allowed) {
      return ui.Notice(
        title: 'La carte de fidélité n\'est pas comprise dans votre formule.',
        action: 'Se déconnecter',
        onAction: widget.api.logout,
      );
    }
    if (_guided(s)) return SetupScreen(api: widget.api, settings: s, onDone: (v) => setState(() => _settings = v));
    // L'onglet caché n'est pas gardé : la caméra s'arrête dès qu'on quitte le scanner.
    if (_tab == 2 || !s.enabled) {
      return CardScreen(api: widget.api, settings: s, onChanged: (v) => setState(() => _settings = v));
    }
    if (_tab == 1) return ClientsScreen(api: widget.api, settings: s);
    return ScanScreen(api: widget.api, settings: s, onSearch: () => setState(() => _tab = 1));
  }

  @override
  Widget build(BuildContext context) {
    final s = _settings;
    final ready = s != null && s.allowed && s.enabled && !_guided(s);
    return Scaffold(
      body: s != null
          ? _body(s)
          : _error != null
              ? ui.Notice(title: 'Impossible de charger votre commerce.', text: '$_error', action: 'Réessayer', onAction: _load)
              : const ui.Spinner(),
      bottomNavigationBar: !ready
          ? null
          : NavigationBarTheme(
              data: NavigationBarThemeData(
                backgroundColor: Brand.surface,
                indicatorColor: Brand.pale,
                iconTheme: WidgetStateProperty.resolveWith((st) => IconThemeData(color: st.contains(WidgetState.selected) ? Brand.ink : Brand.muted)),
                labelTextStyle: WidgetStateProperty.resolveWith((st) => TextStyle(
                    fontFamily: 'Brand', fontSize: 13, fontWeight: FontWeight.w700, color: st.contains(WidgetState.selected) ? Brand.ink : Brand.muted)),
              ),
              child: NavigationBar(
                selectedIndex: _tab,
                onDestinationSelected: (i) => setState(() => _tab = i),
                destinations: const [
                  NavigationDestination(icon: Icon(Icons.qr_code_scanner), label: 'Scanner'),
                  NavigationDestination(icon: Icon(Icons.people_outline), label: 'Clients'),
                  NavigationDestination(icon: Icon(Icons.card_giftcard), label: 'Ma carte'),
                ],
              ),
            ),
    );
  }
}
