import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../models/booking_model.dart';
import '../theme/app_theme.dart';
import 'push_service.dart';

class ApiService {
  // URL de production par défaut
  static const String _defaultUrl = 'https://kreno.ch';

  static String? _customUrl;

  static String get _url => _customUrl ?? _defaultUrl;

  // Sauvegarder l'URL serveur dans les préférences
  static Future<void> saveServerUrl(String url) async {
    final cleaned = url.trim().replaceAll(RegExp(r'/+$'), '');
    _customUrl = cleaned;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('serverUrl', cleaned);
  }

  static String get currentServerUrl => _url;

  static void setBaseUrl(String url) => _customUrl = url;

  static const _timeout = Duration(seconds: 15);

  // Fire-and-forget ping to wake up the Render server. Called from main()
  // before the user even sees the login screen, so the first authenticated
  // call doesn't pay the ~30s cold-start latency.
  static void warmupServer() {
    http.get(Uri.parse('$_url/api/health'))
        .timeout(const Duration(seconds: 40))
        .catchError((_) => http.Response('', 0));
  }

  static Future<http.Response> _get(Uri uri, {Map<String, String>? headers}) =>
      http.get(uri, headers: headers).timeout(_timeout);
  static Future<http.Response> _post(Uri uri, {Map<String, String>? headers, Object? body}) =>
      http.post(uri, headers: headers, body: body).timeout(_timeout);
  static Future<http.Response> _put(Uri uri, {Map<String, String>? headers, Object? body}) =>
      http.put(uri, headers: headers, body: body).timeout(_timeout);
  static Future<http.Response> _delete(Uri uri, {Map<String, String>? headers}) =>
      http.delete(uri, headers: headers).timeout(_timeout);

  // Employé/Propriétaire connecté
  static String? _token;
  static String? _salonId;
  static Map<String, dynamic>? _currentUser;
  static Map<String, dynamic>? _currentSalon;

  static String? get salonId => _salonId;
  static String? get authToken => _token;
  static Map<String, dynamic>? get currentUser => _currentUser;
  static Map<String, dynamic>? get currentSalon => _currentSalon;
  static bool get isLoggedIn => _token != null && _salonId != null;

  static void _applyBrandingColor() {
    final hex = _currentSalon?['branding']?['primaryColor'] as String?;
    final color = AppTheme.colorFromHex(hex);
    if (color != null) AppTheme.primaryNotifier.value = color;
  }

  // ---- Initialiser la session ----
  static Future<bool> loadSession() async {
    try {
      final prefs = await SharedPreferences.getInstance();

      // Charger l'URL serveur sauvegardée
      final savedUrl = prefs.getString('serverUrl');
      if (savedUrl != null && savedUrl.isNotEmpty) _customUrl = savedUrl;

      final token = prefs.getString('token');
      final userStr = prefs.getString('currentUser');
      final salonStr = prefs.getString('currentSalon');

      if (token != null && userStr != null) {
        _token = token;
        _currentUser = jsonDecode(userStr);
        if (salonStr != null) {
          _currentSalon = jsonDecode(salonStr);
        }
        _salonId = _currentUser?['salonId'];
        _applyBrandingColor();
        return true;
      }
    } catch (e) {
      debugPrint('Error loading session: $e');
    }
    return false;
  }

  // ---- Mot de passe oublié ----
  static Future<bool> forgotPassword(String email) async {
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/forgot-password'),
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode({'email': email}),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (forgotPassword): $e');
      return false;
    }
  }

  // ---- Login ----
  static Future<bool> login(String email, String password) async {
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/login'),
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode({'email': email, 'password': password}),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) {
        _token = data['token'];
        _currentUser = Map<String, dynamic>.from(data['user']);
        _currentSalon = data['salon'] != null ? Map<String, dynamic>.from(data['salon']) : null;
        _salonId = _currentUser?['salonId'];
        _applyBrandingColor();

        // Sauvegarder dans SharedPreferences
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString('token', _token!);
        await prefs.setString('currentUser', jsonEncode(_currentUser));
        if (_currentSalon != null) {
          await prefs.setString('currentSalon', jsonEncode(_currentSalon));
        }

        // Register push token after successful login (non-blocking).
        PushService.registerToken();

        return true;
      }
    } catch (e) {
      debugPrint('Login error: $e');
    }
    return false;
  }

  // ---- Console admin (super-admin Kreno) ----
  // Le jeton admin est gardé à part : se « déconnecter » d'un salon ramène à la
  // liste des salons sans redemander le mot de passe admin.
  static const _adminTokenKey = 'adminToken';

  /// Vrai quand le salon affiché a été ouvert depuis la console admin.
  static bool get isAdminSession => _currentUser?['impersonated'] == true;

  static Future<bool> hasAdminToken() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_adminTokenKey) != null;
  }

  static Future<String?> adminLogin(String password) async {
    try {
      final res = await _post(
        Uri.parse('$_url/api/admin/login'),
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode({'password': password}),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true && data['token'] != null) {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString(_adminTokenKey, data['token']);
        return null;
      }
      return data['error']?.toString() ?? 'Mot de passe incorrect';
    } catch (e) {
      debugPrint('adminLogin error: $e');
      return 'Connexion impossible';
    }
  }

  static Future<Map<String, String>?> _adminHeaders() async {
    final prefs = await SharedPreferences.getInstance();
    final t = prefs.getString(_adminTokenKey);
    if (t == null) return null;
    return {'Content-Type': 'application/json', 'Authorization': 'Bearer $t'};
  }

  /// Liste de tous les salons. `null` = jeton admin absent ou expiré.
  static Future<List<Map<String, dynamic>>?> getAdminSalons() async {
    final headers = await _adminHeaders();
    if (headers == null) return null;
    try {
      final res = await _get(Uri.parse('$_url/api/admin/salons'), headers: headers);
      if (res.statusCode == 401 || res.statusCode == 403) {
        await adminLogout();
        return null;
      }
      final data = jsonDecode(res.body);
      if (data['success'] == true) return List<Map<String, dynamic>>.from(data['data']);
    } catch (e) {
      debugPrint('getAdminSalons error: $e');
    }
    return [];
  }

  /// Totaux plateforme (salons, propriétaires, RDV, clients).
  static Future<Map<String, dynamic>?> getAdminStats() async {
    final headers = await _adminHeaders();
    if (headers == null) return null;
    try {
      final res = await _get(Uri.parse('$_url/api/admin/stats'), headers: headers);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return Map<String, dynamic>.from(data['data']);
    } catch (e) {
      debugPrint('getAdminStats error: $e');
    }
    return null;
  }

  /// Crée un salon + son propriétaire. Renvoie `null` si OK, sinon l'erreur.
  static Future<({String? error, Map<String, dynamic>? salon})> adminCreateSalon(
      Map<String, dynamic> body) async {
    final headers = await _adminHeaders();
    if (headers == null) return (error: 'Session admin expirée', salon: null);
    try {
      final res = await _post(Uri.parse('$_url/api/admin/salons'),
          headers: headers, body: jsonEncode(body));
      final data = jsonDecode(res.body);
      if (data['success'] == true) {
        return (error: null, salon: Map<String, dynamic>.from(data['data']['salon']));
      }
      return (error: data['error']?.toString() ?? 'Erreur lors de la création', salon: null);
    } catch (e) {
      debugPrint('adminCreateSalon error: $e');
      return (error: 'Connexion impossible', salon: null);
    }
  }

  /// Ouvre un salon comme son gérant (session marquée « admin » côté serveur :
  /// pas de notifications push, pas de suppression de compte).
  static Future<String?> openSalonAsAdmin(String salonId) async {
    final headers = await _adminHeaders();
    if (headers == null) return 'Session admin expirée';
    try {
      final res = await _get(Uri.parse('$_url/api/admin/salons/$salonId/magic-link'), headers: headers);
      final data = jsonDecode(res.body);
      if (data['success'] != true) return data['error']?.toString() ?? 'Erreur';
      final d = Map<String, dynamic>.from(data['data']);
      _token = d['token'];
      _currentUser = Map<String, dynamic>.from(d['user']);
      loyaltySettings.value = null;
      _currentSalon = d['salon'] != null ? Map<String, dynamic>.from(d['salon']) : null;
      _salonId = _currentUser?['salonId']?.toString();
      _currentUser?['salonId'] = _salonId;
      _applyBrandingColor();
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('token', _token!);
      await prefs.setString('currentUser', jsonEncode(_currentUser));
      if (_currentSalon != null) await prefs.setString('currentSalon', jsonEncode(_currentSalon));
      return null;
    } catch (e) {
      debugPrint('openSalonAsAdmin error: $e');
      return 'Connexion impossible';
    }
  }

  /// Quitte le salon ouvert en admin, garde le jeton admin.
  static Future<void> leaveAdminSalon() async {
    _token = null;
    _salonId = null;
    _currentUser = null;
    _currentSalon = null;
    loyaltySettings.value = null;
    AppTheme.primaryNotifier.value = AppTheme.defaultPrimary;
    final prefs = await SharedPreferences.getInstance();
    for (final k in ['token', 'currentUser', 'currentSalon']) {
      await prefs.remove(k);
    }
  }

  static Future<void> adminLogout() async {
    await leaveAdminSalon();
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_adminTokenKey);
  }

  static Future<void> logout() async {
    // Drop server-side token while we still have auth.
    await PushService.clearToken();
    _token = null;
    _salonId = null;
    _currentUser = null;
    _currentSalon = null;
    loyaltySettings.value = null;
    AppTheme.primaryNotifier.value = AppTheme.defaultPrimary;
    final prefs = await SharedPreferences.getInstance();
    await prefs.clear();
  }

  // ---- Demande de suppression de compte (App Store 5.1.1(v)) ----
  static Future<bool> requestAccountDeletion() async {
    try {
      final res = await _post(Uri.parse('$_url/api/pro/account/delete-request'), headers: _authHeaders, body: '{}');
      return (jsonDecode(res.body) as Map)['success'] == true;
    } catch (e) {
      debugPrint('API Error (requestAccountDeletion): $e');
      return false;
    }
  }

  // ---- Helper pour injecter le token ----
  static Map<String, String> get _authHeaders {
    return {
      'Content-Type': 'application/json',
      if (_token != null) 'Authorization': 'Bearer $_token',
    };
  }

  // ---- Mon salon ----
  static Future<Map<String, dynamic>?> getMySalon() async {
    if (_salonId == null) return null;
    try {
      final res = await _get(Uri.parse('$_url/api/pro/salon/$_salonId'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) {
        _currentSalon = Map<String, dynamic>.from(data['data']);
        _applyBrandingColor();
        return _currentSalon;
      }
    } catch (e) {
      debugPrint('API Error (getMySalon): $e');
    }
    return null;
  }

  static const _bootstrapCacheKey = 'cachedBootstrap_';

  // Returns the last successful bootstrap payload so the dashboard renders
  // instantly on cold-start. Network refresh runs in parallel.
  static Future<Map<String, dynamic>?> getCachedBootstrap() async {
    if (_salonId == null) return null;
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString('$_bootstrapCacheKey$_salonId');
      if (raw == null) return null;
      return Map<String, dynamic>.from(jsonDecode(raw) as Map);
    } catch (e) {
      debugPrint('getCachedBootstrap error: $e');
      return null;
    }
  }

  // Bootstrap — single round-trip returning salon + employees + services + stats + todayBookings.
  // Used by dashboard/settings to avoid 5 sequential cold-start hits.
  // Also persists fresh salon to SharedPreferences for next launch.
  static Future<Map<String, dynamic>?> getBootstrap() async {
    if (_salonId == null) return null;
    try {
      final res = await _get(
        Uri.parse('$_url/api/pro/salon/$_salonId/bootstrap'),
        headers: _authHeaders,
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) {
        final payload = Map<String, dynamic>.from(data['data']);
        final salon = payload['salon'] as Map?;
        final prefs = await SharedPreferences.getInstance();
        if (salon != null) {
          _currentSalon = Map<String, dynamic>.from(salon);
          _applyBrandingColor();
          await prefs.setString('currentSalon', jsonEncode(_currentSalon));
        }
        // Cache the full payload so the next cold-start has something to show.
        await prefs.setString('$_bootstrapCacheKey$_salonId', jsonEncode(payload));
        return payload;
      }
    } catch (e) {
      debugPrint('API Error (getBootstrap): $e');
    }
    return null;
  }

  static Future<bool> updateMySalon(Map<String, dynamic> updates) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId'),
        headers: _authHeaders,
        body: jsonEncode(updates),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) {
        _currentSalon = Map<String, dynamic>.from(data['data']);
        return true;
      }
    } catch (e) {
      debugPrint('API Error (updateMySalon): $e');
    }
    return false;
  }

  // ---- Stats de mon salon ----
  static Future<Map<String, dynamic>> getMyStats() async {
    if (_salonId == null) return {};
    try {
      final res = await _get(Uri.parse('$_url/api/pro/salon/$_salonId/stats'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return Map<String, dynamic>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getMyStats): $e');
    }
    return {};
  }

  // ---- CA par période (day | week | month | year), date au format YYYY-MM-DD ----
  // Retourne null en cas d'erreur (réseau, serveur), pour afficher « Réessayer ».
  static Future<Map<String, dynamic>?> getRevenue(String period, String date) async {
    if (_salonId == null) return null;
    try {
      final uri = Uri.parse('$_url/api/pro/salon/$_salonId/revenue')
          .replace(queryParameters: {'period': period, 'date': date});
      final res = await _get(uri, headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return Map<String, dynamic>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getRevenue): $e');
    }
    return null;
  }

  // ---- Mes RDV ----
  static const _bookingsCacheKey = 'cachedBookings_';

  // Returns the locally cached bookings (last successful fetch). Lets the UI
  // render instantly on cold-start / weak connection while a fresh fetch runs.
  // Only the unfiltered list is cached, so callers passing date/status will
  // miss the cache — that's intentional.
  static Future<List<BookingModel>?> getCachedBookings() async {
    if (_salonId == null) return null;
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString('$_bookingsCacheKey$_salonId');
      if (raw == null) return null;
      final list = jsonDecode(raw) as List;
      return list
          .map((j) => BookingModel.fromApi(Map<String, dynamic>.from(j as Map)))
          .toList();
    } catch (e) {
      debugPrint('getCachedBookings error: $e');
      return null;
    }
  }

  static Future<List<BookingModel>> getMyBookings({String? date, String? status}) async {
    if (_salonId == null) return [];
    try {
      final params = <String, String>{};
      if (date != null) params['date'] = date;
      if (status != null) params['status'] = status;
      final uri = Uri.parse('$_url/api/pro/salon/$_salonId/bookings')
          .replace(queryParameters: params.isEmpty ? null : params);
      final res = await _get(uri, headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) {
        final rawList = data['data'] as List;
        // Persist only the unfiltered list so the cache always reflects "everything".
        if (date == null && status == null) {
          SharedPreferences.getInstance().then((prefs) {
            prefs.setString('$_bookingsCacheKey$_salonId', jsonEncode(rawList));
          });
        }
        return rawList.map((j) => BookingModel.fromApi(j)).toList();
      }
    } catch (e) {
      debugPrint('API Error (getMyBookings): $e');
    }
    return [];
  }

  static Future<BookingModel?> getBookingById(String bookingId) async {
    if (_salonId == null) return null;
    try {
      final res = await _get(
        Uri.parse('$_url/api/pro/salon/$_salonId/bookings/$bookingId'),
        headers: _authHeaders,
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) return BookingModel.fromApi(data['data']);
    } catch (e) {
      debugPrint('API Error (getBookingById): $e');
    }
    return null;
  }

  static Future<bool> updateBookingStatus(String bookingId, String status) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/bookings/$bookingId'),
        headers: _authHeaders,
        body: jsonEncode({'status': status}),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (updateBookingStatus): $e');
    }
    return false;
  }

  /// Marque (ou retire) « Arrivé en retard » sur un RDV.
  static Future<bool> setBookingLate(String bookingId, bool late) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/bookings/$bookingId'),
        headers: _authHeaders,
        body: jsonEncode({'late': late}),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (setBookingLate): $e');
    }
    return false;
  }

  static Future<bool> rescheduleBooking(String bookingId, String date, String time) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/bookings/$bookingId'),
        headers: _authHeaders,
        body: jsonEncode({'date': date, 'time': time}),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (rescheduleBooking): $e');
    }
    return false;
  }

  // ---- Avis clients (modération) ----
  static Future<List<Map<String, dynamic>>> getReviews() async {
    if (_salonId == null) return [];
    try {
      final res = await _get(Uri.parse('$_url/api/pro/salon/$_salonId/reviews'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return List<Map<String, dynamic>>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getReviews): $e');
    }
    return [];
  }

  static Future<bool> moderateReview(String bookingId, bool approved) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/reviews/$bookingId/moderate'),
        headers: _authHeaders,
        body: jsonEncode({'approved': approved}),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (moderateReview): $e');
    }
    return false;
  }

  // ---- Mes clients ----
  static const _clientsCacheKey = 'cachedClients_';

  /// Locally cached clients so the Clients tab isn't empty offline / cold-start.
  static Future<List<Map<String, dynamic>>?> getCachedClients() async {
    if (_salonId == null) return null;
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString('$_clientsCacheKey$_salonId');
      if (raw == null) return null;
      final list = jsonDecode(raw) as List;
      return list.map((j) => Map<String, dynamic>.from(j as Map)).toList();
    } catch (e) {
      debugPrint('getCachedClients error: $e');
      return null;
    }
  }

  static Future<List<Map<String, dynamic>>> getMyClients() async {
    if (_salonId == null) return [];
    try {
      final res = await _get(Uri.parse('$_url/api/pro/salon/$_salonId/clients'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) {
        final list = List<Map<String, dynamic>>.from(data['data']);
        SharedPreferences.getInstance().then((prefs) {
          prefs.setString('$_clientsCacheKey$_salonId', jsonEncode(list));
        });
        return list;
      }
    } catch (e) {
      debugPrint('API Error (getMyClients): $e');
    }
    return [];
  }

  // ---- Carte de fidélité ----
  /// Derniers réglages lus ou enregistrés, partagés par l'onglet Fidélité et la page Salon.
  static final ValueNotifier<Map<String, dynamic>?> loyaltySettings = ValueNotifier(null);

  /// action = 'redeem' (récompense offerte ; points : rewardId), 'adjust' (delta = +1 / -1 tampon,
  /// ou points = n) ou 'scan' (points : amount = montant payé, force = même si déjà compté).
  /// Renvoie la carte à jour ('scan' : { result, card, … }), ou le message d'erreur du serveur.
  static Future<(Map<String, dynamic>?, String?)> loyaltyAction(String clientId, String action, [Map<String, dynamic> body = const {}]) async {
    if (_salonId == null) return (null, 'Non connecté');
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/salon/$_salonId/clients/$clientId/loyalty/$action'),
        headers: _authHeaders,
        body: jsonEncode(body),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) return (Map<String, dynamic>.from(data['data']), null);
      return (null, (data['error'] as String?) ?? 'Erreur');
    } catch (e) {
      debugPrint('API Error (loyaltyAction): $e');
    }
    return (null, 'Erreur réseau');
  }

  /// Envoie sa carte au client. channel = 'whatsapp' (renvoie `url`, à ouvrir), 'email' ou 'sms'.
  static Future<(Map<String, dynamic>?, String?)> sendLoyaltyCard(String clientId, String channel) async {
    if (_salonId == null) return (null, 'Non connecté');
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/salon/$_salonId/clients/$clientId/loyalty/send'),
        headers: _authHeaders,
        body: jsonEncode({'channel': channel}),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) return (Map<String, dynamic>.from(data['data']), null);
      return (null, (data['error'] as String?) ?? 'Erreur');
    } catch (e) {
      debugPrint('API Error (sendLoyaltyCard): $e');
    }
    return (null, 'Erreur réseau');
  }

  /// Réglages de la carte de fidélité (mêmes données que le portail web).
  static Future<Map<String, dynamic>?> getLoyaltySettings() async {
    if (_salonId == null) return null;
    try {
      final res = await _get(Uri.parse('$_url/api/pro/salon/$_salonId/loyalty-settings'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return loyaltySettings.value = Map<String, dynamic>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getLoyaltySettings): $e');
    }
    return null;
  }

  /// Enregistre les réglages (seuls les champs envoyés changent).
  /// Renvoie les réglages à jour, ou le message d'erreur du serveur.
  static Future<(Map<String, dynamic>?, String?)> updateLoyaltySettings(Map<String, dynamic> body) async {
    if (_salonId == null) return (null, 'Non connecté');
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/loyalty-settings'),
        headers: _authHeaders,
        body: jsonEncode(body),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) return (loyaltySettings.value = Map<String, dynamic>.from(data['data']), null);
      return (null, (data['error'] as String?) ?? 'Erreur');
    } catch (e) {
      debugPrint('API Error (updateLoyaltySettings): $e');
    }
    return (null, 'Erreur réseau');
  }

  // ---- E-mail après la prestation (expéditeur, lien d'avis Google) ----
  /// Mêmes réglages que le portail web (Avis clients → E-mail après la prestation).
  static Future<Map<String, dynamic>?> getEmailSettings() async {
    if (_salonId == null) return null;
    try {
      final res = await _get(Uri.parse('$_url/api/pro/salon/$_salonId/email-settings'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return Map<String, dynamic>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getEmailSettings): $e');
    }
    return null;
  }

  /// Renvoie les réglages à jour, ou le message d'erreur du serveur.
  static Future<(Map<String, dynamic>?, String?)> updateEmailSettings(Map<String, dynamic> body) async {
    if (_salonId == null) return (null, 'Non connecté');
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/email-settings'),
        headers: _authHeaders,
        body: jsonEncode(body),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) return (Map<String, dynamic>.from(data['data']), null);
      if (res.statusCode == 403) return (null, 'Réservé au propriétaire du salon');
      return (null, (data['error'] as String?) ?? 'Erreur');
    } catch (e) {
      debugPrint('API Error (updateEmailSettings): $e');
    }
    return (null, 'Erreur réseau');
  }

  /// Envoie l'e-mail d'avis de test au propriétaire. Renvoie (adresse, erreur).
  static Future<(String?, String?)> sendTestReviewEmail() async {
    if (_salonId == null) return (null, 'Non connecté');
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/salon/$_salonId/email-settings/test'),
        headers: _authHeaders,
        body: jsonEncode({}),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) return ((data['data']?['to'] as String?) ?? '', null);
      return (null, (data['error'] as String?) ?? 'Erreur');
    } catch (e) {
      debugPrint('API Error (sendTestReviewEmail): $e');
    }
    return (null, 'Erreur réseau');
  }

  // ---- Mes employés ----
  static Future<List<Map<String, dynamic>>> getMyEmployees() async {
    if (_salonId == null) return [];
    try {
      final res = await _get(Uri.parse('$_url/api/pro/salon/$_salonId/employees'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return List<Map<String, dynamic>>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getMyEmployees): $e');
    }
    return [];
  }

  static Future<bool> addEmployee(Map<String, dynamic> empData) async {
    if (_salonId == null) return false;
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/salon/$_salonId/employees'),
        headers: _authHeaders,
        body: jsonEncode(empData),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (addEmployee): $e');
    }
    return false;
  }

  static Future<bool> deleteEmployee(String empId, {String role = 'employee'}) async {
    if (_salonId == null) return false;
    try {
      // Owners are stored in a separate collection; the server needs ?role=owner
      // to delete the right record.
      final q = role == 'owner' ? '?role=owner' : '';
      final res = await _delete(Uri.parse('$_url/api/pro/salon/$_salonId/employees/$empId$q'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (deleteEmployee): $e');
    }
    return false;
  }

  // ---- Mes services ----
  static Future<List<Map<String, dynamic>>> getMyServices() async {
    if (_salonId == null) return [];
    try {
      final res = await _get(Uri.parse('$_url/api/pro/salon/$_salonId/services'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return List<Map<String, dynamic>>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getMyServices): $e');
    }
    return [];
  }

  static Future<bool> addService(Map<String, dynamic> svcData) async {
    if (_salonId == null) return false;
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/salon/$_salonId/services'),
        headers: _authHeaders,
        body: jsonEncode(svcData),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (addService): $e');
    }
    return false;
  }

  static Future<bool> updateService(String svcId, Map<String, dynamic> updates) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/services/$svcId'),
        headers: _authHeaders,
        body: jsonEncode(updates),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (updateService): $e');
    }
    return false;
  }

  static Future<bool> deleteService(String svcId) async {
    if (_salonId == null) return false;
    try {
      final res = await _delete(Uri.parse('$_url/api/pro/salon/$_salonId/services/$svcId'), headers: _authHeaders);
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (deleteService): $e');
    }
    return false;
  }

  // ---- Branding ----
  /// Styles, polices et thèmes du site public (même liste que le portail pro,
  /// lib/site-themes.js côté serveur). Null si hors ligne.
  static Future<Map<String, dynamic>?> getSiteThemes() async {
    try {
      final res = await _get(Uri.parse('$_url/api/site-themes'));
      final data = jsonDecode(res.body);
      if (data['success'] == true) return Map<String, dynamic>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getSiteThemes): $e');
    }
    return null;
  }

  static Future<bool> updateBranding(Map<String, dynamic> branding) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/branding'),
        headers: _authHeaders,
        body: jsonEncode(branding),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (updateBranding): $e');
    }
    return false;
  }

  // ---- SMS ----
  /// Récupère le solde de crédits SMS + packs + réglages.
  /// Retourne { credits, packs, configured, settings } ou null.
  static Future<Map<String, dynamic>?> getSmsStatus() async {
    if (_salonId == null) return null;
    try {
      final res = await _get(
        Uri.parse('$_url/api/pro/salon/$_salonId/sms-status'),
        headers: _authHeaders,
      );
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body);
        if (data['success'] == true) {
          return Map<String, dynamic>.from(data['data'] ?? {});
        }
      }
    } catch (e) {
      debugPrint('API Error (getSmsStatus): $e');
    }
    return null;
  }

  /// Met à jour les préférences d'envoi SMS (confirmation / rappel).
  static Future<bool> updateSmsSettings(Map<String, dynamic> settings) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/sms-settings'),
        headers: _authHeaders,
        body: jsonEncode(settings),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (updateSmsSettings): $e');
    }
    return false;
  }

  // ---- Testimonials ----
  static Future<bool> addTestimonial(Map<String, dynamic> data) async {
    if (_salonId == null) return false;
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/salon/$_salonId/testimonials'),
        headers: _authHeaders,
        body: jsonEncode(data),
      );
      final decoded = jsonDecode(res.body);
      return decoded['success'] == true;
    } catch (e) {
      debugPrint('API Error (addTestimonial): $e');
    }
    return false;
  }

  static Future<bool> updateTestimonial(String id, Map<String, dynamic> data) async {
    if (_salonId == null) return false;
    try {
      final res = await _put(
        Uri.parse('$_url/api/pro/salon/$_salonId/testimonials/$id'),
        headers: _authHeaders,
        body: jsonEncode(data),
      );
      final decoded = jsonDecode(res.body);
      return decoded['success'] == true;
    } catch (e) {
      debugPrint('API Error (updateTestimonial): $e');
    }
    return false;
  }

  static Future<bool> deleteTestimonial(String id) async {
    if (_salonId == null) return false;
    try {
      final res = await _delete(
        Uri.parse('$_url/api/pro/salon/$_salonId/testimonials/$id'),
        headers: _authHeaders,
      );
      final decoded = jsonDecode(res.body);
      return decoded['success'] == true;
    } catch (e) {
      debugPrint('API Error (deleteTestimonial): $e');
    }
    return false;
  }

  // ---- Gallery ----
  static Future<bool> addGalleryPhoto(String title, File image) async {
    if (_salonId == null || _token == null) return false;
    try {
      final request = http.MultipartRequest('POST', Uri.parse('$_url/api/pro/salon/$_salonId/gallery'));
      request.headers['Authorization'] = 'Bearer $_token';
      request.fields['title'] = title;
      request.files.add(await http.MultipartFile.fromPath('image', image.path));

      final streamedResponse = await request.send();
      final response = await http.Response.fromStream(streamedResponse);
      final decoded = jsonDecode(response.body);
      return decoded['success'] == true;
    } catch (e) {
      debugPrint('API Error (addGalleryPhoto): $e');
    }
    return false;
  }

  static Future<bool> deleteGalleryPhoto(String id) async {
    if (_salonId == null) return false;
    try {
      final res = await _delete(
        Uri.parse('$_url/api/pro/salon/$_salonId/gallery/$id'),
        headers: _authHeaders,
      );
      final decoded = jsonDecode(res.body);
      return decoded['success'] == true;
    } catch (e) {
      debugPrint('API Error (deleteGalleryPhoto): $e');
    }
    return false;
  }

  // ---- Hero image upload / delete ----
  static Future<String?> uploadHeroImage(File image) async {
    if (_salonId == null || _token == null) return null;
    try {
      final request = http.MultipartRequest(
        'POST', Uri.parse('$_url/api/pro/salon/$_salonId/hero-image'),
      );
      request.headers['Authorization'] = 'Bearer $_token';
      request.files.add(await http.MultipartFile.fromPath('image', image.path));
      final streamed = await request.send();
      final response = await http.Response.fromStream(streamed);
      final decoded = jsonDecode(response.body);
      if (decoded['success'] == true) return decoded['data']['heroImage'] as String?;
    } catch (e) {
      debugPrint('API Error (uploadHeroImage): $e');
    }
    return null;
  }

  static Future<bool> deleteHeroImage() async {
    if (_salonId == null) return false;
    try {
      final res = await _delete(
        Uri.parse('$_url/api/pro/salon/$_salonId/hero-image'),
        headers: _authHeaders,
      );
      final decoded = jsonDecode(res.body);
      return decoded['success'] == true;
    } catch (e) {
      debugPrint('API Error (deleteHeroImage): $e');
    }
    return false;
  }

  // ---- Créer un RDV ----
  static Future<Map<String, dynamic>?> createBooking(Map<String, dynamic> bookingData) async {
    if (_salonId == null) return null;
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/salon/$_salonId/bookings'),
        headers: _authHeaders,
        body: jsonEncode(bookingData),
      );
      final data = jsonDecode(res.body);
      if (data['success'] == true) return Map<String, dynamic>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (createBooking): $e');
    }
    return null;
  }

  // ---- Recherche clients ----
  static Future<List<Map<String, dynamic>>> searchClients(String query) async {
    if (_salonId == null) return [];
    try {
      final uri = Uri.parse('$_url/api/pro/salon/$_salonId/clients/search')
          .replace(queryParameters: {'q': query});
      final res = await _get(uri, headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return List<Map<String, dynamic>>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (searchClients): $e');
    }
    return [];
  }

  // ---- Blocs (indisponibilités) ----
  /// Heures libres d'un jour, calculées par le serveur (même calcul que le site).
  /// `null` si le serveur ne répond pas (l'app calcule alors elle-même).
  static Future<Map<String, dynamic>?> getFreeSlots({
    required String date,
    required int duration,
    String? employeeId,
    String? excludeBookingId,
  }) async {
    if (_salonId == null) return null;
    try {
      final params = <String, String>{
        'date': date,
        'duration': '$duration',
        'employeeId': ?employeeId,
        'excludeBookingId': ?excludeBookingId,
      };
      final uri = Uri.parse('$_url/api/pro/salon/$_salonId/free-slots')
          .replace(queryParameters: params);
      final res = await _get(uri, headers: _authHeaders);
      if (res.statusCode != 200) return null;
      final data = jsonDecode(res.body);
      if (data['success'] == true && data['data'] is Map) {
        return Map<String, dynamic>.from(data['data']);
      }
    } catch (e) {
      debugPrint('API Error (getFreeSlots): $e');
    }
    return null;
  }

  static Future<List<Map<String, dynamic>>> getBlocks({String? from, String? to}) async {
    if (_salonId == null) return [];
    try {
      final params = <String, String>{
        'from': ?from,
        'to': ?to,
      };
      final uri = Uri.parse('$_url/api/pro/salon/$_salonId/blocks')
          .replace(queryParameters: params.isEmpty ? null : params);
      final res = await _get(uri, headers: _authHeaders);
      final data = jsonDecode(res.body);
      if (data['success'] == true) return List<Map<String, dynamic>>.from(data['data']);
    } catch (e) {
      debugPrint('API Error (getBlocks): $e');
    }
    return [];
  }

  static Future<bool> createBlock(Map<String, dynamic> blockData) async {
    if (_salonId == null) return false;
    try {
      final res = await _post(
        Uri.parse('$_url/api/pro/salon/$_salonId/blocks'),
        headers: _authHeaders,
        body: jsonEncode(blockData),
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (createBlock): $e');
    }
    return false;
  }

  static Future<bool> deleteBlock(String blockId) async {
    if (_salonId == null) return false;
    try {
      final res = await _delete(
        Uri.parse('$_url/api/pro/salon/$_salonId/blocks/$blockId'),
        headers: _authHeaders,
      );
      final data = jsonDecode(res.body);
      return data['success'] == true;
    } catch (e) {
      debugPrint('API Error (deleteBlock): $e');
    }
    return false;
  }
}
