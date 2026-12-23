import 'package:fidelite_app/models.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('QR code de la carte du client', () {
    expect(cardIdFromCode('https://kreno.ch/pro?carte=64ab_1-x'), '64ab_1-x');
    expect(cardIdFromCode('https://autre-marque.ch/pro?carte=abc'), 'abc');
    expect(cardIdFromCode('https://kreno.ch/fidelite/abc/0123'), 'abc');
    for (final bad in ['', 'bonjour', 'carte=abc', 'https://kreno.ch/carte/cafe', 'https://x.ch/?carte=../a', 'WIFI:S:cafe;;', 'tel:+41791234567']) {
      expect(cardIdFromCode(bad), isNull, reason: bad);
    }
    expect(isJoinCode('https://kreno.ch/carte/cafe-du-port'), isTrue);
    expect(isJoinCode('https://kreno.ch/pro?carte=abc'), isFalse);
  });

  test('montant et points, sans erreur de centimes', () {
    expect(parseAmount('18,50'), 18.5);
    expect(parseAmount('1\'200.05'), 1200.05);
    for (final bad in ['', '0', '-3', '1,234', 'abc', '10001', '1.2.3']) {
      expect(parseAmount(bad), isNull, reason: bad);
    }
    expect(pointsFor(18.5, 1), 18);
    expect(pointsFor(0.29, 100), 29);
  });

  test('recherche : accents, ordre du numéro, indicatif', () {
    Client c(String name, String phone) => Client.fromJson({'_id': '1', 'name': name, 'phone': phone, 'loyalty': {}});
    expect(c('Léa Morel', '').matches('lea'), isTrue);
    expect(c('Léa', '+41 79 123 45 67').matches('079 123'), isTrue);
    expect(c('Léa', '079 123 45 67').matches('+4179123'), isTrue);
    expect(c('Léa', '079 123 45 67').matches('marc'), isFalse);
  });

  test('historique : libellés et jours', () {
    CardEvent e(Map<String, dynamic> j) => CardEvent.fromJson({'at': DateTime(2026, 3, 28, 23, 5).toIso8601String(), ...j});
    expect(e({'kind': 'points', 'value': 18, 'amount': 18.5}).label, '+ 18 points pour 18,50 CHF');
    expect(e({'kind': 'points', 'value': -18}).label, '18 points retirés');
    expect(e({'kind': 'stamps', 'value': -1}).label, '1 tampon retiré');
    expect(e({'kind': 'reward', 'name': 'Menu'}).label, 'Offert : Menu');
    expect(e({}).day(DateTime(2026, 3, 28, 23, 50)), 'Aujourd\'hui, 23:05');
    expect(e({}).day(DateTime(2026, 3, 29, 0, 10)), 'Hier, 23:05'); // changement d'heure
    expect(e({}).day(DateTime(2026, 4, 2)), '28.03.2026');
  });
}
