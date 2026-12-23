import 'package:flutter_test/flutter_test.dart';
import 'package:kreno_app/models/booking_model.dart';
import 'package:kreno_app/screens/clients_screen.dart';
import 'package:kreno_app/theme/app_theme.dart';

void main() {
  test('statut no_show lu et renvoyé', () {
    final b = BookingModel.fromApi({'_id': 'b1', 'date': '2026-12-08', 'time': '10:00', 'status': 'no_show', 'late': true});
    expect(b.status, BookingStatus.noShow);
    expect(b.status.label, 'Absent');
    expect(b.statusString, 'no_show');
    expect(b.late, isTrue);
  });

  test('badge client : à risque prioritaire, puis inactif, fidèle, nouveau', () {
    Map<String, dynamic> c(List<String> segs, {int days = 0}) =>
        {'insights': {'segments': segs, 'inactiveDays': days}};
    expect(clientBadge(c(['loyal', 'at_risk'])).$1, 'À risque');
    expect(clientBadge(c(['inactive'], days: 45)).$1, 'Inactif · 45 j');
    expect(clientBadge(c(['loyal'])).$1, 'Client fidèle');
    expect(clientBadge(c(['new'])).$1, 'Nouveau client');
    expect(clientBadge(c([])).$2, AppTheme.textMuted);
    // ancien cache sans catégories
    expect(clientBadge({'totalBookings': 12}).$1, 'Client fidèle');
  });

  test('carte de fidélité : rien si non activée, tampons ou récompense sinon', () {
    expect(loyaltyLabel({'name': 'Ali'}), isNull);
    expect(loyaltyLabel({'loyalty': {'stamps': 6, 'stampsRequired': 10, 'rewardsAvailable': 0}})!.$1, 'Carte 6/10');
    expect(loyaltyLabel({'loyalty': {'stamps': 10, 'stampsRequired': 10, 'rewardsAvailable': 1}})!.$1, 'Récompense à offrir');
  });
}
