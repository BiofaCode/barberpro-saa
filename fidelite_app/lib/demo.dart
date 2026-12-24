import 'dart:math';

import 'api.dart';
import 'models.dart';

/// Une fausse cliente, gardée dans le téléphone : rien ne part au serveur, donc rien à effacer.
/// Suit les mêmes règles que le serveur, sauf la protection contre les doubles scans.
class DemoApi extends Api {
  DemoApi(this.shop) : _balance = _start(shop);
  final CardSettings shop;
  int _balance;

  static const name = 'Léa (carte de test)';

  /// Tout près de la récompense, pour voir le parcours entier en deux scans.
  static int _start(CardSettings s) => s.usesPoints ? ((s.rewards.firstOrNull?.points ?? 100) * .8).floor() : max(0, s.required - 2);

  LoyaltyCard get card {
    final points = shop.usesPoints, n = shop.required;
    final won = points ? shop.rewards.where((r) => r.points <= _balance).length : _balance ~/ n;
    return LoyaltyCard(
      stamps: points ? 0 : (won > 0 ? n : _balance),
      required: n,
      balance: _balance,
      rewards: won,
      reward: shop.reward,
      usesPoints: points,
      pointsPerChf: shop.pointsPerChf,
      catalog: shop.rewards,
    );
  }

  ScanResult _result(ScanKind kind, [int points = 0]) => ScanResult(kind: kind, clientId: 'test', clientName: name, card: card, points: points);

  @override
  Future<ScanResult> scan(String clientId, {bool force = false, double? amount}) async {
    if (shop.usesPoints) {
      if (amount == null) return _result(ScanKind.amount);
      final gain = pointsFor(amount, shop.pointsPerChf);
      _balance += gain;
      return _result(ScanKind.earned, gain);
    }
    if (card.isFull && !force) return _result(ScanKind.full);
    _balance++;
    return _result(ScanKind.stamped);
  }

  @override
  Future<LoyaltyCard> removePoints(String clientId, int points) async {
    _balance = max(0, _balance - points);
    return card;
  }

  @override
  Future<LoyaltyCard> removeStamp(String clientId) => removePoints(clientId, 1);

  @override
  Future<LoyaltyCard> redeem(String clientId, {String? rewardId}) =>
      removePoints(clientId, shop.usesPoints ? shop.rewards.firstWhere((r) => r.id == rewardId).points : shop.required);
}
