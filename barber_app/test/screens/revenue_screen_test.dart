import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:kreno_app/screens/revenue_screen.dart';

Map<String, dynamic> _report(String period, String date) {
  final n = {'day': 0, 'week': 7, 'month': 31, 'year': 12}[period]!;
  return {
    'period': period, 'date': date, 'start': '2026-12-07', 'end': '2026-12-13',
    'revenue': 1234.5, 'realizedRevenue': 1000, 'expectedRevenue': 234.5,
    'bookings': 31, 'averageTicket': 39.82, 'previousRevenue': 1100,
    'buckets': List.generate(n, (i) => {
      'key': period == 'year' ? '2026-${(i + 1).toString().padLeft(2, '0')}' : '2026-12-${(i + 1).toString().padLeft(2, '0')}',
      'label': '${i + 1}', 'revenue': (i * 37) % 200, 'bookings': i % 5,
    }),
    'byEmployee': [
      {'name': 'Divio', 'revenue': 800, 'bookings': 20},
      {'name': 'Léo', 'revenue': 434.5, 'bookings': 11},
    ],
    'byService': [
      {'name': 'Coupe + barbe avec un nom très très long pour tester', 'revenue': 900, 'bookings': 22},
    ],
  };
}

Widget _app(Widget child) => MaterialApp(
      locale: const Locale('fr', 'FR'),
      supportedLocales: const [Locale('fr', 'FR')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: child,
    );

void main() {
  setUpAll(() async {
    GoogleFonts.config.allowRuntimeFetching = false;
    await initializeDateFormatting('fr_FR', null);
  });

  for (final period in ['day', 'week', 'month', 'year']) {
    testWidgets('CA $period s\'affiche sans débordement sur iPhone', (tester) async {
      tester.view.physicalSize = const Size(1179, 2556);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      final calls = <String>[];
      await tester.pumpWidget(_app(RevenueScreen(
        initialPeriod: period,
        loader: (p, d) async { calls.add('$p $d'); return _report(p, d); },
      )));
      await tester.pumpAndSettle();
      expect(find.textContaining('CHF'), findsWidgets);
      expect(find.text('Réalisé'), findsOneWidget);
      expect(find.text('Prévu'), findsOneWidget);
      // Flèche suivante → nouvelle requête
      await tester.tap(find.byIcon(Icons.chevron_right_rounded));
      await tester.pumpAndSettle();
      expect(calls.length, 2);
      expect(calls.first.startsWith(period), isTrue);
    });
  }

  testWidgets('erreur → bouton Réessayer', (tester) async {
    await tester.pumpWidget(_app(RevenueScreen(loader: (p, d) async => null)));
    await tester.pumpAndSettle();
    expect(find.text('Réessayer'), findsOneWidget);
  });
}
