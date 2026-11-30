import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:kreno_app/screens/admin_salons_screen.dart';
import 'package:kreno_app/screens/login_screen.dart';
import 'package:kreno_app/screens/settings_screen.dart';
import 'package:kreno_app/theme/app_theme.dart';
import 'package:shared_preferences/shared_preferences.dart';

// Smoke tests without network: nobody is logged in, so ApiService answers
// from local state only (no salon id, no admin token).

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

  Future<void> pump(WidgetTester tester, Widget screen,
      {double height = 844}) async {
    tester.view.physicalSize = Size(390, height);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.themeFor(_salonPink),
      home: MediaQuery(
        data: MediaQueryData(
          size: Size(390, height),
          textScaler: const TextScaler.linear(1.3),
        ),
        child: screen,
      ),
    ));
    await tester.pumpAndSettle();
  }

  testWidgets('login: wordmark, fields, readable primary button',
      (tester) async {
    await pump(tester, const LoginScreen());
    expect(tester.takeException(), isNull);
    expect(find.text('Kreno'), findsOneWidget);
    expect(find.byType(TextField), findsNWidgets(2));
    expect(find.text('Se connecter'), findsOneWidget);
    expect(find.text('Mot de passe oublié ?'), findsOneWidget);
    expect(find.text('Accès admin'), findsOneWidget);
    // Empty submit still shows the validation message.
    await tester.tap(find.text('Se connecter'));
    await tester.pumpAndSettle();
    expect(find.text('Veuillez remplir tous les champs'), findsOneWidget);
    // Button foreground follows the salon colour's luminance (ink on pink).
    final btn = tester.widget<ElevatedButton>(find.byType(ElevatedButton));
    expect(btn.style!.foregroundColor!.resolve({}), AppTheme.onColor(_salonPink));
  });

  testWidgets('settings: sections and navigation cards render',
      (tester) async {
    await pump(tester, const SettingsScreen(), height: 3200);
    expect(tester.takeException(), isNull);
    expect(find.text('Mon Salon'), findsWidgets);
    expect(find.text('Mon équipe'), findsOneWidget);
    expect(find.text('Mes prestations'), findsOneWidget);
    expect(find.text('Créneaux bloqués'), findsOneWidget);
    expect(find.text('Modifier le design'), findsOneWidget);
    expect(find.text('Supprimer mon compte'), findsOneWidget);
    // Logout still asks for confirmation.
    await tester.tap(find.byIcon(Icons.logout_rounded));
    await tester.pumpAndSettle();
    expect(find.text('Se déconnecter ?'), findsOneWidget);
  });

  testWidgets('admin console without token still returns to login',
      (tester) async {
    await pump(tester, const AdminSalonsScreen());
    expect(tester.takeException(), isNull);
    expect(find.byType(LoginScreen), findsOneWidget);
  });
}
