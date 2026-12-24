import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'models.dart';

class ApiException implements Exception {
  const ApiException(this.message, {this.status});
  final String message;
  final int? status;
  @override
  String toString() => message;
}

/// Même serveur, mêmes comptes et mêmes tampons que Kreno.
class Api {
  Api({http.Client? client, this.baseUrl = const String.fromEnvironment('API_URL', defaultValue: 'https://kreno.ch')})
      : _http = client ?? http.Client();

  final http.Client _http;
  final String baseUrl;

  // Le serveur peut mettre une trentaine de secondes à se réveiller.
  static const _timeout = Duration(seconds: 40);

  String? _token;
  String? _shopId;
  String role = '';

  /// Passe à false quand la session n'est plus valable : l'app revient à la connexion.
  final signedIn = ValueNotifier(false);

  bool get canEdit => role == 'owner';

  String assetUrl(String path) => path.startsWith('/') ? '$baseUrl$path' : path;

  void wakeUp() => unawaited(_http.get(Uri.parse('$baseUrl/api/health')).then((_) {}, onError: (_) {}));

  Future<void> restore() async {
    final p = await SharedPreferences.getInstance();
    _token = p.getString('token');
    _shopId = p.getString('shopId');
    role = p.getString('role') ?? '';
    signedIn.value = _token != null && _shopId != null;
  }

  Future<void> login(String email, String password) async {
    final j = await _send('POST', '/api/pro/login', body: {'email': email.trim(), 'password': password}, auth: false);
    final user = Map<String, dynamic>.from(j['user'] as Map);
    _token = j['token'] as String;
    _shopId = '${user['salonId']}';
    role = '${user['role']}';
    final p = await SharedPreferences.getInstance();
    await p.setString('token', _token!);
    await p.setString('shopId', _shopId!);
    await p.setString('role', role);
    signedIn.value = true;
  }

  Future<void> forgotPassword(String email) => _send('POST', '/api/pro/forgot-password', body: {'email': email.trim()}, auth: false);

  Future<void> logout() async {
    _token = _shopId = null;
    role = '';
    final p = await SharedPreferences.getInstance();
    for (final k in ['token', 'shopId', 'role']) {
      await p.remove(k);
    }
    signedIn.value = false;
  }

  String get _shop => '/api/pro/salon/${Uri.encodeComponent(_shopId ?? '')}';
  String _client(String id) => '$_shop/clients/${Uri.encodeComponent(id)}/loyalty';

  /// Tampons : ajoute un tampon. Points : lit la carte, ou ajoute les points du montant payé.
  Future<ScanResult> scan(String clientId, {bool force = false, double? amount}) async =>
      ScanResult.fromJson(_data(await _send('POST', '${_client(clientId)}/scan', body: {'force': force, 'amount': ?amount})));

  Future<LoyaltyCard> removePoints(String clientId, int points) async =>
      LoyaltyCard.fromJson(_data(await _send('POST', '${_client(clientId)}/adjust', body: {'points': -points})));

  Future<LoyaltyCard> removeStamp(String clientId) async =>
      LoyaltyCard.fromJson(_data(await _send('POST', '${_client(clientId)}/adjust', body: {'delta': -1})));

  Future<LoyaltyCard> redeem(String clientId, {String? rewardId}) async =>
      LoyaltyCard.fromJson(_data(await _send('POST', '${_client(clientId)}/redeem', body: {'rewardId': ?rewardId})));

  /// Lien WhatsApp avec le message déjà écrit : la carte, ou [text] pour un client qui accepte les offres.
  Future<String> whatsappLink(String clientId, {String? text}) async =>
      '${_data(await _send('POST', '${_client(clientId)}/send', body: {'channel': 'whatsapp', 'text': ?text}))['url']}';

  Future<void> emailCard(String clientId, {String? text}) => _send('POST', '${_client(clientId)}/send', body: {'channel': 'email', 'text': ?text});

  Future<void> stopOffers(String clientId) => _send('POST', '${_client(clientId)}/stop-offers', body: {});

  Future<List<Client>> clients() async {
    final j = await _send('GET', '$_shop/clients');
    return [for (final c in j['data'] as List) Client.fromJson(Map<String, dynamic>.from(c as Map))];
  }

  Future<History> history(String clientId) async => History.fromJson(_data(await _send('GET', '${_client(clientId)}/history')));

  Future<MonthSummary> month() async => MonthSummary.fromJson(_data(await _send('GET', '$_shop/loyalty/month')));

  Future<List<Member>> team() async {
    final j = await _send('GET', '$_shop/employees');
    return [for (final m in j['data'] as List) Member.fromJson(Map<String, dynamic>.from(m as Map))];
  }

  Future<void> addEmployee({required String name, required String email, required String password}) =>
      _send('POST', '$_shop/employees', body: {'role': 'employee', 'name': name, 'email': email, 'password': password});

  Future<void> removeEmployee(String id) => _send('DELETE', '$_shop/employees/${Uri.encodeComponent(id)}?role=employee');

  Future<void> resetEmployeePassword(String id, String password) =>
      _send('PUT', '$_shop/employees/${Uri.encodeComponent(id)}/password?role=employee', body: {'password': password});

  String get privacyUrl => '$baseUrl/privacy';

  Future<CardSettings> settings() async => CardSettings.fromJson(_data(await _send('GET', '$_shop/loyalty-settings')));

  Future<CardSettings> saveSettings(Map<String, dynamic> changes) async =>
      CardSettings.fromJson(_data(await _send('PUT', '$_shop/loyalty-settings', body: changes)));

  Future<void> uploadLogo(Uint8List bytes, String fileName) async {
    final req = http.MultipartRequest('POST', Uri.parse('$baseUrl$_shop/logo'))
      ..headers['Authorization'] = 'Bearer $_token'
      ..files.add(http.MultipartFile.fromBytes('logo', bytes, filename: fileName));
    await _read(() async => http.Response.fromStream(await _http.send(req)), auth: true);
  }

  Map<String, dynamic> _data(Map<String, dynamic> j) => Map<String, dynamic>.from(j['data'] as Map);

  Future<Map<String, dynamic>> _send(String method, String path, {Map<String, dynamic>? body, bool auth = true}) {
    final req = http.Request(method, Uri.parse('$baseUrl$path'));
    if (auth) req.headers['Authorization'] = 'Bearer $_token';
    if (body != null) {
      req.headers['Content-Type'] = 'application/json';
      req.body = jsonEncode(body);
    }
    return _read(() async => http.Response.fromStream(await _http.send(req)), auth: auth);
  }

  Future<Map<String, dynamic>> _read(Future<http.Response> Function() call, {required bool auth}) async {
    final http.Response res;
    try {
      res = await call().timeout(_timeout);
    } catch (_) {
      throw const ApiException('Pas de connexion. Vérifiez le réseau et réessayez.');
    }
    if (auth && res.statusCode == 401) {
      await logout();
      throw const ApiException('Votre session a expiré, reconnectez-vous.', status: 401);
    }
    Map<String, dynamic> j;
    try {
      j = Map<String, dynamic>.from(jsonDecode(utf8.decode(res.bodyBytes)) as Map);
    } catch (_) {
      throw ApiException('Le serveur ne répond pas correctement, réessayez.', status: res.statusCode);
    }
    if (res.statusCode >= 400 || j['success'] != true) {
      throw ApiException('${j['error'] ?? 'Une erreur est survenue, réessayez.'}', status: res.statusCode);
    }
    return j;
  }
}
