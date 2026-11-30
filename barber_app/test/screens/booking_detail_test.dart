import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:kreno_app/models/booking_model.dart';
import 'package:kreno_app/screens/booking_detail_screen.dart';
import 'package:kreno_app/services/free_slots.dart';
import 'package:kreno_app/theme/app_theme.dart';

const _salonPink = Color(0xFFFF66C4);

double _contrast(Color a, Color b) {
  final l1 = a.computeLuminance();
  final l2 = b.computeLuminance();
  final hi = l1 > l2 ? l1 : l2;
  final lo = l1 > l2 ? l2 : l1;
  return (hi + 0.05) / (lo + 0.05);
}

BookingModel _booking() {
  final start = DateTime.now().add(const Duration(days: 2));
  return BookingModel(
    id: 'booking-0001',
    serviceName: 'Coupe + barbe',
    serviceIcon: '✂️',
    price: 45,
    durationMinutes: 45,
    dateTime: DateTime(start.year, start.month, start.day, 9, 0),
    clientName: 'Jean Dupont',
    clientEmail: 'jean@example.com',
    clientPhone: '+41790000000',
    status: BookingStatus.confirmed,
    createdAt: DateTime(2026, 11, 20),
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  GoogleFonts.config.allowRuntimeFetching = false;

  setUpAll(() => initializeDateFormatting('fr_FR'));
  setUp(() => AppTheme.primaryNotifier.value = _salonPink);
  tearDown(() => AppTheme.primaryNotifier.value = AppTheme.defaultPrimary);

  Future<void> pump(WidgetTester tester, Widget child,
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
        child: Scaffold(body: child),
      ),
    ));
  }

  testWidgets('detail sheet renders at 1.3x, keeps its actions',
      (tester) async {
    await pump(tester, BookingDetailSheet(booking: _booking()));
    expect(tester.takeException(), isNull);
    expect(find.text('Détails du rendez-vous'), findsOneWidget);
    expect(find.text('Commencer le RDV'), findsOneWidget);
    expect(find.text('Reprogrammer'), findsOneWidget);
    expect(find.text('Annuler le rendez-vous'), findsOneWidget);
    expect(find.text('Appeler'), findsOneWidget);
    expect(find.text('SMS'), findsOneWidget);
    expect(find.text('Email'), findsOneWidget);

    // Primary action label is readable on the salon colour.
    final start = tester.widget<Text>(find.text('Commencer le RDV'));
    expect(_contrast(start.style!.color!, _salonPink),
        greaterThanOrEqualTo(4.5));

    // No gradient anywhere in the sheet.
    final gradients = tester
        .widgetList<Container>(find.byType(Container))
        .where((c) =>
            c.decoration is BoxDecoration &&
            (c.decoration! as BoxDecoration).gradient != null);
    expect(gradients, isEmpty);
  });

  testWidgets('cancel button still opens the confirmation dialog',
      (tester) async {
    // Tall screen so the whole sheet is on screen without scrolling.
    await pump(tester, BookingDetailSheet(booking: _booking()), height: 1800);
    await tester.tap(find.text('Annuler le rendez-vous'));
    await tester.pumpAndSettle();
    expect(find.text('Annuler le rendez-vous ?'), findsOneWidget);
    expect(find.text('Garder'), findsOneWidget);
  });

  testWidgets('NoSlotsNotice stays visible and distinct', (tester) async {
    await pump(tester, const NoSlotsNotice(closed: false));
    expect(find.text('Aucun créneau libre'), findsOneWidget);
    expect(find.byIcon(Icons.event_busy_outlined), findsOneWidget);
    await pump(tester, const NoSlotsNotice(closed: true));
    expect(find.text('Salon fermé ce jour-là'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
