import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:kreno_app/screens/clients_screen.dart';
import 'package:kreno_app/screens/clients_tab.dart';
import 'package:kreno_app/screens/loyalty_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:kreno_app/widgets/loyalty_settings_sheet.dart';

Map<String, dynamic> _stamps(String name, int n) => {
      'name': name,
      'loyalty': {'mode': 'stamps', 'stamps': n, 'stampsRequired': 10, 'remaining': 10 - n, 'rewardsAvailable': n == 10 ? 1 : 0, 'reward': 'Coupe offerte'},
    };

const _pointsCard = {
  'mode': 'points', 'points': 57, 'progress': .57, 'rewardsAvailable': 1, 'reward': 'Café offert',
  'next': {'name': 'Coupe offerte', 'missing': 43},
  'rewards': [{'id': 'a', 'name': 'Café offert', 'points': 20}, {'id': 'b', 'name': 'Coupe offerte', 'points': 100}],
};

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  Future<void> show(WidgetTester tester, Widget child, {double width = 320}) async {
    tester.view.physicalSize = Size(width * 3, 2000); // 320 : le plus petit iPhone
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: child)));
    await tester.pumpAndSettle();
  }

  test('onglet : selon la formule, ou si la carte est déjà utilisée', () {
    Map<String, dynamic> salon(String plan, [bool on = false]) => {'subscription': {'plan': plan}, 'loyalty': {'enabled': on}};
    expect(['fidelite', 'starter', 'pro', 'premium'].map((p) => salonHasLoyalty(salon(p))), [true, false, true, true]);
    expect(salonHasLoyalty(salon('starter', true)), isTrue);
  });

  test('récompenses à offrir d\'abord, puis les plus proches', () {
    final g = loyaltyGroups([_stamps('A', 6), _stamps('B', 10), _stamps('C', 9), _stamps('D', 1), {'name': 'sans carte'}, {'name': 'P', 'loyalty': _pointsCard}]);
    expect(g.ready.map((c) => c['name']), ['B', 'P']);
    expect(g.soon.map((c) => c['name']), ['C', 'A']);
    expect(loyaltyMissing(_stamps('C', 9)['loyalty']), 'Encore 1 visite avant : Coupe offerte');
    expect(loyaltyMissing(_pointsCard), 'Encore 43 points avant : Coupe offerte');
  });

  testWidgets('Clients / Fidélité : le choix est en haut de la page Clients', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await show(tester, const ClientsTab(), width: 500); // la police de test est deux fois plus large
    expect(find.text('0 clients'), findsOneWidget);
    await tester.tap(find.text('Fidélité').first);
    await tester.pumpAndSettle();
    expect(find.text('0 clients'), findsNothing);
    tester.state<ClientsTabState>(find.byType(ClientsTab)).showClients();
    await tester.pumpAndSettle();
    expect(find.text('0 clients'), findsOneWidget);
  });

  testWidgets('réglages : passer aux points montre ses champs et prévient', (tester) async {
    await show(tester, const LoyaltySettingsForm(settings: {'enabled': true, 'mode': 'stamps', 'stampsRequired': 10, 'reward': 'Coupe offerte', 'booking': true}));
    expect(find.text('Nombre de visites (2 à 50)'), findsOneWidget);
    expect(find.textContaining('commenceront à zéro'), findsNothing);
    await tester.tap(find.text('Points'));
    await tester.pumpAndSettle();
    expect(find.text('Nombre de visites (2 à 50)'), findsNothing);
    expect(find.text('Points pour 1 CHF (1 à 100)'), findsOneWidget);
    expect(find.textContaining('commenceront à zéro'), findsOneWidget);
    await tester.ensureVisible(find.text('Ajouter une récompense'));
    await tester.tap(find.text('Ajouter une récompense'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Retirer cette récompense'), findsNWidgets(2));
    await tester.tap(find.byTooltip('Retirer cette récompense').first);
    await tester.pumpAndSettle();
    expect(find.byTooltip('Retirer cette récompense'), findsOneWidget);
  });

  testWidgets('carte à points : solde, récompense disponible et prochaine', (tester) async {
    await show(tester, LoyaltyCardView(card: _pointsCard, clientName: 'Léa', busy: false, onRedeem: () {}, onAdjust: (_) {}, onSend: (_) {}));
    expect(find.text('57 points'), findsOneWidget);
    expect(find.text('À offrir : Café offert\nEncore 43 points avant : Coupe offerte'), findsOneWidget);
    expect(find.text('Offrir'), findsOneWidget);
    expect(loyaltyLabel({'loyalty': {..._pointsCard, 'rewardsAvailable': 0}})!.$1, '🎟️ 57 points');
  });
}
