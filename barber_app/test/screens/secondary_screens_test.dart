import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:kreno_app/screens/blocks_screen.dart';
import 'package:kreno_app/screens/clients_screen.dart';
import 'package:kreno_app/screens/employees_screen.dart';
import 'package:kreno_app/screens/reviews_screen.dart';
import 'package:kreno_app/screens/services_screen.dart';
import 'package:kreno_app/theme/app_theme.dart';
import 'package:shared_preferences/shared_preferences.dart';

// Smoke tests: with no logged-in salon, ApiService returns empty lists without
// any network call, so each screen renders its empty state. Checks the
// restyled screens build at iOS large text (1.3x) without overflow and keep
// their main entry points.

const _salonPink = Color(0xFFFF66C4);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  GoogleFonts.config.allowRuntimeFetching = false;

  setUpAll(() => initializeDateFormatting('fr_FR'));
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    AppTheme.primaryNotifier.value = _salonPink;
  });
  tearDown(() => AppTheme.primaryNotifier.value = AppTheme.defaultPrimary);

  Future<void> pump(WidgetTester tester, Widget screen) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.themeFor(_salonPink),
      home: MediaQuery(
        data: const MediaQueryData(
          size: Size(390, 844),
          textScaler: TextScaler.linear(1.3),
        ),
        child: screen,
      ),
    ));
    await tester.pumpAndSettle();
  }

  testWidgets('clients: empty state, search field, refresh', (tester) async {
    await pump(tester, const ClientsScreen());
    expect(tester.takeException(), isNull);
    expect(find.text('Clients'), findsOneWidget);
    expect(find.text('0 clients'), findsOneWidget);
    expect(find.byType(TextField), findsOneWidget);
    expect(find.byIcon(Icons.refresh_rounded), findsOneWidget);
    expect(find.text('Aucun client pour l\'instant'), findsOneWidget);
  });

  testWidgets('services: empty state keeps the add buttons', (tester) async {
    await pump(tester, const ServicesScreen());
    expect(tester.takeException(), isNull);
    expect(find.text('Aucune prestation'), findsOneWidget);
    expect(find.text('Ajouter une prestation'), findsOneWidget);
    await tester.tap(find.text('Ajouter une prestation'));
    await tester.pumpAndSettle();
    expect(find.text('Nom de la prestation *'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('employees: empty state opens the add sheet', (tester) async {
    await pump(tester, const EmployeesScreen());
    expect(tester.takeException(), isNull);
    expect(find.text('Aucun employé'), findsOneWidget);
    await tester.tap(find.text('Ajouter un employé'));
    await tester.pumpAndSettle();
    expect(find.text('Ajouter un membre'), findsOneWidget);
    expect(find.text('Manager'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('blocks: empty state opens the add sheet', (tester) async {
    await pump(tester, const BlocksScreen());
    expect(tester.takeException(), isNull);
    expect(find.text('Aucun créneau bloqué'), findsOneWidget);
    await tester.tap(find.text('Ajouter un créneau'));
    await tester.pumpAndSettle();
    expect(find.text('Bloquer un créneau'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('reviews: filter tabs without emojis, selection works',
      (tester) async {
    await pump(tester, const ReviewsScreen());
    expect(tester.takeException(), isNull);
    expect(find.text('En attente'), findsOneWidget);
    expect(find.text('Aucun avis en attente'), findsOneWidget);
    await tester.tap(find.text('Publiés'));
    await tester.pumpAndSettle();
    expect(find.text('Aucun avis publié'), findsOneWidget);
    // Selected tab text is readable on the salon colour.
    final t = tester.widget<Text>(find.text('Publiés'));
    expect(t.style!.color, AppTheme.onColor(_salonPink));
  });
}
