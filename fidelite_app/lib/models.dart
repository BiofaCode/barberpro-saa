import 'package:flutter/material.dart';

Color? parseHex(Object? v) {
  final m = RegExp(r'^#?([0-9a-fA-F]{6})$').firstMatch('${v ?? ''}'.trim());
  return m == null ? null : Color(0xFF000000 | int.parse(m[1]!, radix: 16));
}

/// Identifiant du client dans le QR code de sa carte, ou null si ce n'est pas une carte.
/// Le domaine n'est pas vérifié (il changera avec la marque) : le serveur refuse les clients
/// des autres commerces.
String? cardIdFromCode(String raw) {
  final uri = Uri.tryParse(raw.trim());
  if (uri == null || !uri.isScheme('https') && !uri.isScheme('http')) return null;
  final parts = uri.pathSegments;
  final id = uri.queryParameters['carte'] ?? (parts.length == 3 && parts[0] == 'fidelite' ? parts[1] : null);
  return id != null && RegExp(r'^[\w-]{1,64}$').hasMatch(id) ? id : null;
}

/// QR code d'inscription du comptoir (…/carte/nom), souvent scanné par erreur.
bool isJoinCode(String raw) {
  final parts = Uri.tryParse(raw.trim())?.pathSegments ?? const [];
  return parts.length == 2 && parts[0] == 'carte';
}

/// Jours du calendrier entre deux dates, sans se tromper au changement d'heure.
int daysBetween(DateTime from, DateTime to) => DateTime.utc(to.year, to.month, to.day).difference(DateTime.utc(from.year, from.month, from.day)).inDays;

String agoText(DateTime at, DateTime now) => switch (daysBetween(at, now)) { <= 0 => 'aujourd\'hui', 1 => 'hier', final n => 'il y a $n jours' };

String pts(int n) => '$n ${n > 1 ? 'points' : 'point'}';

/// Récompense du système de points.
class Reward {
  const Reward({this.id, required this.name, required this.points});
  factory Reward.fromJson(Map<String, dynamic> j) => Reward(id: j['id'] as String?, name: '${j['name'] ?? ''}', points: (j['points'] as num?)?.toInt() ?? 0);

  final String? id;
  final String name;
  final int points;

  Map<String, dynamic> toJson() => {'id': ?id, 'name': name, 'points': points};
}

List<Reward> _rewards(Object? list) => [for (final r in list as List? ?? const []) Reward.fromJson(Map<String, dynamic>.from(r as Map))];

/// Montant tapé (« 18,50 ») en francs, ou null.
double? parseAmount(String text) {
  final t = text.trim().replaceAll(RegExp(r"['’\s]"), '').replaceAll(',', '.');
  if (!RegExp(r'^\d{1,5}(\.\d{0,2})?$').hasMatch(t)) return null;
  final v = double.parse(t);
  return v > 0 && v <= 10000 ? v : null;
}

/// Même calcul que le serveur, en centimes.
int pointsFor(double amount, int perChf) => (amount * 100).round() * perChf ~/ 100;

/// Carte d'un client : à tampons, ou à points (usesPoints).
class LoyaltyCard {
  const LoyaltyCard({
    required this.stamps,
    required this.required,
    required this.balance,
    required this.rewards,
    required this.reward,
    this.usesPoints = false,
    this.pointsPerChf = 1,
    this.catalog = const [],
  });

  factory LoyaltyCard.fromJson(Map<String, dynamic> j) => LoyaltyCard(
        stamps: (j['stamps'] as num?)?.toInt() ?? 0,
        required: (j['stampsRequired'] as num?)?.toInt() ?? 10,
        balance: (j['balance'] as num?)?.toInt() ?? 0,
        rewards: (j['rewardsAvailable'] as num?)?.toInt() ?? 0,
        reward: '${j['reward'] ?? ''}',
        usesPoints: j['mode'] == 'points',
        pointsPerChf: (j['pointsPerChf'] as num?)?.toInt() ?? 1,
        catalog: _rewards(j['mode'] == 'points' ? j['rewards'] : null),
      );

  /// balance : tampons ou points disponibles. rewards : nombre de récompenses à offrir.
  final int stamps, required, balance, rewards, pointsPerChf;
  final String reward;
  final bool usesPoints;
  final List<Reward> catalog;

  Iterable<Reward> get available => catalog.where((r) => r.points <= balance);
  Reward? get next => catalog.where((r) => r.points > balance).firstOrNull;

  bool get isFull => rewards > 0;

  String get short => usesPoints ? '$balance pts' : '$stamps/$required';

  String get progress {
    if (usesPoints) {
      final n = next;
      return n == null ? pts(balance) : '${pts(balance)}, encore ${n.points - balance} avant : ${n.name}';
    }
    final extra = isFull ? balance - required : 0;
    final base = '$stamps ${stamps > 1 ? 'tampons' : 'tampon'} sur $required';
    return extra > 0 ? '$base, et $extra d\'avance' : base;
  }
}

class CardLook {
  const CardLook({required this.bg, required this.fg, required this.stamp, required this.stampIcon});

  factory CardLook.fromJson(Map<String, dynamic>? j) {
    final bg = parseHex(j?['bg']) ?? const Color(0xFF151316);
    final fg = parseHex(j?['fg']) ?? Colors.white;
    return CardLook(bg: bg, fg: fg, stamp: parseHex(j?['stamp']) ?? fg, stampIcon: parseHex(j?['stampIcon']) ?? bg);
  }

  /// Carte unie dans cette couleur, avec le même choix de texte clair ou foncé que le serveur.
  factory CardLook.of(Color bg) {
    const dark = Color(0xFF111111);
    final l = bg.computeLuminance();
    final fg = 1.05 / (l + .05) >= (l + .05) / (dark.computeLuminance() + .05) ? Colors.white : dark;
    return CardLook(bg: bg, fg: fg, stamp: fg, stampIcon: bg);
  }

  final Color bg, fg, stamp, stampIcon;
}

/// amount : carte à points lue, il reste à saisir le montant payé.
enum ScanKind { stamped, recent, full, amount, earned }

class ScanResult {
  const ScanResult({required this.kind, required this.clientId, required this.clientName, required this.card, this.minutesAgo = 0, this.points = 0, this.fromBooking = false});

  factory ScanResult.fromJson(Map<String, dynamic> j) => ScanResult(
        kind: switch (j['result']) { 'recent' => ScanKind.recent, 'full' => ScanKind.full, 'amount' => ScanKind.amount, 'earned' => ScanKind.earned, _ => ScanKind.stamped },
        clientId: '${j['client']?['id'] ?? ''}',
        clientName: '${j['client']?['name'] ?? ''}',
        card: LoyaltyCard.fromJson(Map<String, dynamic>.from(j['card'] as Map)),
        minutesAgo: (j['minutesAgo'] as num?)?.toInt() ?? 0,
        points: (j['points'] as num?)?.toInt() ?? 0,
        fromBooking: j['reason'] == 'booking',
      );

  final ScanKind kind;
  final String clientId, clientName;
  final LoyaltyCard card;
  final int minutesAgo, points;

  /// recent : c'est le rendez-vous du jour qui compte déjà, pas un double scan.
  final bool fromBooking;
}

class Client {
  const Client({required this.id, required this.name, required this.phone, required this.email, required this.card, this.offers = false, this.lastVisit, this.nudgedAt, this.expected = false});

  factory Client.fromJson(Map<String, dynamic> j) => Client(
        id: '${j['_id'] ?? ''}',
        name: '${j['name'] ?? ''}',
        phone: '${j['phone'] ?? ''}',
        email: '${j['email'] ?? ''}',
        card: LoyaltyCard.fromJson(Map<String, dynamic>.from(j['loyalty'] as Map? ?? const {})),
        offers: j['offers']?['ok'] == true,
        lastVisit: DateTime.tryParse('${j['loyalty']?['lastVisit']}')?.toLocal(),
        nudgedAt: DateTime.tryParse('${j['loyalty']?['nudgedAt']}')?.toLocal(),
        expected: j['insights']?['nextBooking'] != null,
      );

  final String id, name, phone, email;
  final LoyaltyCard card;

  /// offers : le client accepte de recevoir les offres. expected : il a déjà un rendez-vous.
  final bool offers, expected;
  final DateTime? lastVisit, nudgedAt;

  String get firstName => name.trim().split(RegExp(r'\s+')).first;

  bool isAway(int days, DateTime now) => !expected && lastVisit != null && daysBetween(lastVisit!, now) > days;

  /// Message proposé pour le faire revenir. Le serveur ajoute le lien de la carte.
  String comeback(String shop) {
    final next = card.next;
    final missing = card.required - card.stamps;
    final String news;
    if (card.isFull) {
      news = 'Votre récompense vous attend chez $shop : ${card.usesPoints ? card.available.last.name : card.reward}.';
    } else if (card.usesPoints) {
      news = next == null ? 'Vos points vous attendent chez $shop.' : 'Il vous manque ${pts(next.points - card.balance)} chez $shop pour votre récompense : ${next.name}.';
    } else {
      news = '${missing == 1 ? 'Il ne vous manque qu\'un tampon' : 'Il vous manque $missing tampons'} chez $shop pour votre récompense : ${card.reward}.';
    }
    return 'Bonjour $firstName ! $news À bientôt ?';
  }

  bool matches(String query) {
    final q = _fold(query);
    if (q.isEmpty) return true;
    if (_fold(name).contains(q) || email.toLowerCase().contains(q)) return true;
    final digits = _digits(q);
    return digits.length >= 3 && _digits(phone).contains(digits);
  }

  // « 079 123 » doit retrouver « +41 79 123 ».
  static String _digits(String s) => s.replaceAll(RegExp(r'\D'), '').replaceFirst(RegExp(r'^(0041|41|0)'), '');

  static String _fold(String s) {
    const from = 'àâäáãåçéèêëíìîïñóòôöõúùûüÿ', to = 'aaaaaaceeeeiiiinooooouuuuy';
    return s.trim().toLowerCase().split('').map((c) {
      final i = from.indexOf(c);
      return i < 0 ? c : to[i];
    }).join();
  }
}

/// Un mouvement de la carte : tampons ou points (en plus ou en moins), ou récompense offerte.
class CardEvent {
  const CardEvent({required this.at, required this.kind, this.value = 0, this.amount, this.name = '', this.gift = false, this.who = ''});
  factory CardEvent.fromJson(Map<String, dynamic> j) => CardEvent(
        at: DateTime.tryParse('${j['at']}')?.toLocal(),
        kind: '${j['kind']}',
        value: (j['value'] as num?)?.toInt() ?? 0,
        amount: (j['amount'] as num?)?.toDouble(),
        name: '${j['name'] ?? ''}',
        gift: j['gift'] == true,
        who: '${j['who'] ?? ''}',
      );

  /// Cadeau de bienvenue.
  final bool gift;
  final DateTime? at;
  final String kind, name;

  /// Qui l'a fait, quand le commerce a une équipe.
  final String who;
  final int value;
  final double? amount;

  String get label {
    if (kind == 'reward') return name.isEmpty ? 'Récompense offerte' : 'Offert : $name';
    final n = value.abs();
    final unit = kind == 'points' ? pts(n) : '$n ${n > 1 ? 'tampons' : 'tampon'}';
    if (gift) return '+ $unit de bienvenue';
    final paid = amount == null ? '' : ' pour ${amount!.toStringAsFixed(2).replaceAll('.', ',')} CHF';
    return value < 0 ? '$unit ${n > 1 ? 'retirés' : 'retiré'}' : '+ $unit$paid';
  }

  String day(DateTime now) {
    final d = at;
    if (d == null) return '';
    String two(int n) => '$n'.padLeft(2, '0');
    final hour = '${two(d.hour)}:${two(d.minute)}';
    return switch (daysBetween(d, now)) { 0 => 'Aujourd\'hui, $hour', 1 => 'Hier, $hour', _ => '${two(d.day)}.${two(d.month)}.${d.year}' };
  }
}

class Member {
  const Member({required this.id, required this.name, required this.email, required this.owner});
  factory Member.fromJson(Map<String, dynamic> j) =>
      Member(id: '${j['_id'] ?? ''}', name: '${j['name'] ?? ''}', email: '${j['email'] ?? ''}', owner: j['role'] == 'owner');

  final String id, name, email;
  final bool owner;
}

class History {
  const History({required this.events, required this.booking});
  factory History.fromJson(Map<String, dynamic> j) =>
      History(booking: j['booking'] == true, events: [for (final e in j['events'] as List? ?? const []) CardEvent.fromJson(Map<String, dynamic>.from(e as Map))]);

  final List<CardEvent> events;

  /// Le commerce a l'agenda : ses rendez-vous comptent mais ne sont pas dans la liste.
  final bool booking;
}

class MonthSummary {
  const MonthSummary({required this.visits, required this.rewards, required this.newClients});
  factory MonthSummary.fromJson(Map<String, dynamic> j) =>
      MonthSummary(visits: (j['visits'] as num?)?.toInt() ?? 0, rewards: (j['rewards'] as num?)?.toInt() ?? 0, newClients: (j['newClients'] as num?)?.toInt() ?? 0);
  final int visits, rewards, newClients;
}

class CardSettings {
  const CardSettings({
    required this.enabled,
    required this.allowed,
    required this.booking,
    required this.required,
    required this.reward,
    required this.joinUrl,
    required this.shopName,
    required this.logo,
    required this.look,
    this.usesPoints = false,
    this.pointsAllowed = false,
    this.setup = false,
    this.comeback = false,
    this.welcome = false,
    this.welcomePoints = 10,
    this.pointsPerChf = 1,
    this.rewards = const [],
  });

  factory CardSettings.fromJson(Map<String, dynamic> j) => CardSettings(
        enabled: j['enabled'] == true,
        allowed: j['allowed'] != false,
        booking: j['booking'] == true,
        required: (j['stampsRequired'] as num?)?.toInt() ?? 10,
        reward: '${j['reward'] ?? ''}',
        joinUrl: j['joinUrl'] as String?,
        shopName: '${j['salon']?['name'] ?? ''}',
        logo: '${j['salon']?['logo'] ?? ''}',
        usesPoints: j['mode'] == 'points',
        pointsAllowed: j['pointsAllowed'] == true,
        setup: j['setup'] == true,
        comeback: j.containsKey('welcome'),
        welcome: j['welcome'] == true,
        welcomePoints: (j['welcomePoints'] as num?)?.toInt() ?? 10,
        pointsPerChf: (j['pointsPerChf'] as num?)?.toInt() ?? 1,
        rewards: _rewards(j['rewards']),
        look: CardLook.fromJson(j['theme'] == null ? null : Map<String, dynamic>.from(j['theme'] as Map)),
      );

  /// booking : le commerce a aussi l'agenda Kreno, qui ajoute déjà les tampons des rendez-vous.
  /// setup : commerce neuf, le démarrage guidé n'est pas encore fait.
  final bool enabled, allowed, booking, usesPoints, pointsAllowed, setup;

  /// comeback : le serveur connaît le cadeau de bienvenue et les messages aux absents.
  final bool comeback, welcome;
  final int required, pointsPerChf, welcomePoints;
  final List<Reward> rewards;
  final String reward, shopName, logo;
  final String? joinUrl;
  final CardLook look;
}
