import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../services/api_service.dart';
import '../theme/app_theme.dart';
import 'clients_screen.dart';
import 'loyalty_screen.dart';

/// Onglet « Clients » : la liste, et la carte de fidélité si le salon y a droit.
/// Le choix est en haut de la page pour garder « Nouveau » au centre de la barre du bas.
class ClientsTab extends StatefulWidget {
  const ClientsTab({super.key});

  @override
  State<ClientsTab> createState() => ClientsTabState();
}

class ClientsTabState extends State<ClientsTab> {
  final _clientsKey = GlobalKey<ClientsScreenState>();
  final _loyaltyKey = GlobalKey<LoyaltyScreenState>();
  int _index = 0;
  bool _loyaltyOpened = false; // chargé seulement à la première ouverture

  void showClients() => _select(0);

  void _select(int index) {
    if (index == _index) return;
    setState(() {
      _index = index;
      _loyaltyOpened |= index == 1;
    });
    // Une récompense a pu être offerte dans l'autre page.
    index == 0 ? _clientsKey.currentState?.reload() : _loyaltyKey.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    final hasLoyalty = salonHasLoyalty(ApiService.currentSalon);
    return ColoredBox(
      color: AppTheme.bgMain,
      child: SafeArea(
        bottom: false,
        child: Column(children: [
          if (hasLoyalty)
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
              child: Container(
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(color: AppTheme.primary.withAlpha(20), borderRadius: BorderRadius.circular(14)),
                child: Row(children: [_choice(0, 'Clients'), _choice(1, 'Fidélité')]),
              ),
            ),
          Expanded(
            child: IndexedStack(index: hasLoyalty ? _index : 0, children: [
              ClientsScreen(key: _clientsKey),
              _loyaltyOpened ? LoyaltyScreen(key: _loyaltyKey) : const SizedBox.shrink(),
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _choice(int index, String label) {
    final selected = index == _index;
    return Expanded(
      child: Semantics(
        button: true,
        selected: selected,
        child: GestureDetector(
          onTap: () => _select(index),
          behavior: HitTestBehavior.opaque,
          child: Container(
            constraints: const BoxConstraints(minHeight: 40),
            alignment: Alignment.center,
            decoration: BoxDecoration(color: selected ? AppTheme.bgCard : null, borderRadius: BorderRadius.circular(10)),
            child: Text(label,
                style: GoogleFonts.dmSans(
                    fontSize: 14, fontWeight: selected ? FontWeight.w700 : FontWeight.w500, color: selected ? AppTheme.primary : AppTheme.textSecondary)),
          ),
        ),
      ),
    );
  }
}
