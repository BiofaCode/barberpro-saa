import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_colorpicker/flutter_colorpicker.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import '../theme/app_theme.dart';
import '../services/api_service.dart';
import 'login_screen.dart';
import 'admin_salons_screen.dart';
import 'employees_screen.dart';
import 'services_screen.dart';
import 'blocks_screen.dart';
import 'special_days_screen.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  bool _notifications = true;
  bool _autoConfirm = false;
  Map<String, dynamic>? _salon;
  List<Map<String, dynamic>> _employees = [];
  List<Map<String, dynamic>> _services = [];
  bool _loading = false;
  Map<String, dynamic>? _smsStatus; // { credits, packs, configured, settings }
  Map<String, dynamic>? _loyalty; // { enabled, stampsRequired, reward, countPastVisits, startDate }
  bool _loyaltySaving = false;
  Map<String, dynamic>? _emailSettings; // { senderName, replyTo, googleReviewUrl, salonEmail, preview }
  bool get _isEmployee => ApiService.currentUser?['role'] == 'employee';

  @override
  void initState() {
    super.initState();
    // Render immediately with whatever is cached from login/SharedPreferences,
    // then refresh in background.
    _salon = ApiService.currentSalon;
    if (_salon != null) {
      final svc = _salon!['services'];
      if (svc is List) _services = List<Map<String, dynamic>>.from(svc.map((e) => Map<String, dynamic>.from(e)));
      final emp = _salon!['employees'];
      if (emp is List) _employees = List<Map<String, dynamic>>.from(emp.map((e) => Map<String, dynamic>.from(e)));
    }
    _loadSalonData();
  }

  Future<void> _loadSalonData() async {
    // Only show spinner if we have absolutely nothing cached.
    final hasNothing = _salon == null;
    setState(() {
      if (hasNothing) _loading = true;
    });
    final payload = await ApiService.getBootstrap();
    if (!mounted) return;
    if (payload == null) {
      setState(() => _loading = false);
      return;
    }
    setState(() {
      _salon = Map<String, dynamic>.from(payload['salon'] ?? {});
      _employees = List<Map<String, dynamic>>.from(
        (payload['employees'] as List? ?? []).map((e) => Map<String, dynamic>.from(e)),
      );
      _services = List<Map<String, dynamic>>.from(
        (payload['services'] as List? ?? []).map((e) => Map<String, dynamic>.from(e)),
      );
      _loading = false;
    });

    // SMS status (non bloquant — la carte affiche un placeholder si null)
    final sms = await ApiService.getSmsStatus();
    if (mounted && sms != null) setState(() => _smsStatus = sms);

    // Carte de fidélité : même réglage que le portail web (lu sur le serveur).
    final loyalty = await ApiService.getLoyaltySettings();
    if (mounted && loyalty != null) setState(() => _loyalty = loyalty);

    // E-mail après la prestation : même réglage que le portail web.
    final emailSettings = await ApiService.getEmailSettings();
    if (mounted && emailSettings != null) setState(() => _emailSettings = emailSettings);
  }

  void _requestAccountDeletion() {
    showDialog(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: Text('Supprimer votre compte ?', style: GoogleFonts.dmSans(color: AppTheme.textPrimary, fontWeight: FontWeight.w600)),
        content: Text(
          'Votre demande sera traitée sous 30 jours et vous recevrez une confirmation par e-mail. '
          'Pour un compte propriétaire, le salon, ses rendez-vous et ses clients seront supprimés '
          'et l\'abonnement résilié. Vous serez déconnecté.',
          style: GoogleFonts.dmSans(color: AppTheme.textSecondary),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogCtx),
            child: Text('Annuler', style: GoogleFonts.dmSans(color: AppTheme.textMuted)),
          ),
          TextButton(
            onPressed: () async {
              Navigator.pop(dialogCtx);
              final ok = await ApiService.requestAccountDeletion();
              if (!mounted) return;
              if (!ok) {
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                    content: Text('Impossible d\'envoyer la demande. Vérifiez votre connexion.')));
                return;
              }
              // Root-level messenger: grabbed before this screen is removed.
              final messenger = ScaffoldMessenger.of(context);
              final navigator = Navigator.of(context);
              await ApiService.logout();
              navigator.pushAndRemoveUntil(
                MaterialPageRoute(builder: (_) => const LoginScreen()),
                (_) => false,
              );
              messenger.showSnackBar(const SnackBar(
                  content: Text('Demande de suppression envoyée. Confirmation par e-mail.')));
            },
            child: Text('Supprimer', style: GoogleFonts.dmSans(color: AppTheme.error, fontWeight: FontWeight.w600)),
          ),
        ],
      ),
    );
  }

  void _logout() {
    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: Text('Se déconnecter ?', style: GoogleFonts.dmSans(color: AppTheme.textPrimary, fontWeight: FontWeight.w600)),
        content: Text('Voulez-vous vraiment vous déconnecter ?', style: GoogleFonts.dmSans(color: AppTheme.textSecondary)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text('Annuler', style: GoogleFonts.dmSans(color: AppTheme.textMuted)),
          ),
          TextButton(
            onPressed: () async {
              final nav = Navigator.of(context);
              // En mode admin : on quitte juste ce salon et on revient à la console.
              if (ApiService.isAdminSession) {
                await ApiService.leaveAdminSalon();
                nav.pushAndRemoveUntil(
                  MaterialPageRoute(builder: (_) => const AdminSalonsScreen()),
                  (_) => false,
                );
                return;
              }
              ApiService.logout();
              nav.pushAndRemoveUntil(
                MaterialPageRoute(builder: (_) => const LoginScreen()),
                (_) => false,
              );
            },
            child: Text('Déconnexion', style: GoogleFonts.dmSans(color: AppTheme.error, fontWeight: FontWeight.w600)),
          ),
        ],
      ),
    );
  }

  void _editSalonInfo() {
    final nameCtrl = TextEditingController(text: _salon?['name'] ?? '');
    final addrCtrl = TextEditingController(text: _salon?['address'] ?? '');
    final phoneCtrl = TextEditingController(text: _salon?['phone'] ?? '');
    final emailCtrl = TextEditingController(text: _salon?['email'] ?? '');
    bool saving = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom, left: 20, right: 20, top: 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // drag handle
              Center(child: Container(width: 36, height: 4, decoration: BoxDecoration(color: AppTheme.textMuted.withAlpha(80), borderRadius: BorderRadius.circular(2)))),
              const SizedBox(height: 16),
              Text('Informations du salon', style: GoogleFonts.bricolageGrotesque(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
              const SizedBox(height: 20),
              _buildTextField(nameCtrl, 'Nom du salon', Icons.storefront_rounded),
              const SizedBox(height: 12),
              _buildTextField(addrCtrl, 'Adresse', Icons.location_on_rounded),
              const SizedBox(height: 12),
              _buildTextField(phoneCtrl, 'Téléphone', Icons.phone_rounded, keyboardType: TextInputType.phone),
              const SizedBox(height: 12),
              _buildTextField(emailCtrl, 'Email', Icons.email_rounded, keyboardType: TextInputType.emailAddress),
              const SizedBox(height: 24),
              SizedBox(
                width: double.infinity,
                child: ElevatedButton(
                  onPressed: saving ? null : () async {
                    setModalState(() => saving = true);
                    final ok = await ApiService.updateMySalon({
                      'name': nameCtrl.text.trim(),
                      'address': addrCtrl.text.trim(),
                      'phone': phoneCtrl.text.trim(),
                      'email': emailCtrl.text.trim(),
                    });
                    if (ctx.mounted) Navigator.pop(ctx);
                    if (ok) {
                      _loadSalonData();
                      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('✓ Informations mises à jour')));
                    } else {
                      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Erreur lors de la sauvegarde')));
                    }
                  },
                  style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary, padding: const EdgeInsets.symmetric(vertical: 16)),
                  child: saving ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2)) : Text('Sauvegarder', style: GoogleFonts.dmSans(fontWeight: FontWeight.w600)),
                ),
              ),
              const SizedBox(height: 24),
            ],
          ),
        ),
      ),
    );
  }

  void _editHours() {
    final days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
    final Map<String, Map<String, dynamic>> hours = {};
    for (final day in days) {
      final h = (_salon?['hours'] ?? {})[day] ?? {};
      hours[day] = {
        'open': h['open'] == true || (h['open'] is String && (h['open'] as String).isNotEmpty),
        'openTime': h['openTime'] ?? (h['open'] is String ? h['open'] as String : '09:00'),
        'closeTime': h['closeTime'] ?? (h['close'] is String ? h['close'] as String : '18:00'),
        if (h['breakStart'] is String && h['breakEnd'] is String) ...{
          'breakStart': h['breakStart'],
          'breakEnd': h['breakEnd'],
        },
      };
    }

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) {
          bool saving = false;
          return DraggableScrollableSheet(
            initialChildSize: 0.85,
            maxChildSize: 0.95,
            minChildSize: 0.5,
            expand: false,
            builder: (_, scrollCtrl) => Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 20, 20, 0),
                  child: Column(
                    children: [
                      Center(child: Container(width: 36, height: 4, decoration: BoxDecoration(color: AppTheme.textMuted.withAlpha(80), borderRadius: BorderRadius.circular(2)))),
                      const SizedBox(height: 16),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text('Horaires d\'ouverture', style: GoogleFonts.bricolageGrotesque(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                          ElevatedButton(
                            onPressed: saving ? null : () async {
                              setModalState(() => saving = true);
                              // Pause invalide (fin avant début) : on ne l'envoie pas.
                              for (final h in hours.values) {
                                final bs = h['breakStart'] as String?, be = h['breakEnd'] as String?;
                                // null = « pas de pause » (le serveur la supprime)
                                if (bs == null || be == null || be.compareTo(bs) <= 0) {
                                  h['breakStart'] = null;
                                  h['breakEnd'] = null;
                                }
                              }
                              final ok = await ApiService.updateMySalon({'hours': hours});
                              if (ctx.mounted) Navigator.pop(ctx);
                              if (ok) {
                                _loadSalonData();
                                if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('✓ Horaires mis à jour')));
                              }
                            },
                            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary, padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8)),
                            child: saving ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2)) : Text('Sauvegarder', style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w600)),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 8),
                Expanded(
                  child: ListView(
                    controller: scrollCtrl,
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    children: days.map((day) {
                      final h = hours[day]!;
                      return Container(
                        margin: const EdgeInsets.only(bottom: 12),
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                        decoration: BoxDecoration(color: AppTheme.bgDark, borderRadius: BorderRadius.circular(12)),
                        child: Column(
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(day[0].toUpperCase() + day.substring(1), style: GoogleFonts.dmSans(color: AppTheme.textPrimary, fontWeight: FontWeight.w600)),
                                Switch(
                                  value: h['open'] as bool,
                                  onChanged: (v) => setModalState(() => h['open'] = v),
                                  activeThumbColor: Colors.white,
                                  activeTrackColor: AppTheme.primary,
                                ),
                              ],
                            ),
                            if (h['open'] == true) ...[
                              const SizedBox(height: 8),
                              Row(
                                children: [
                                  Expanded(child: _buildTimeButton(ctx, 'Ouverture', h['openTime'] as String, (t) => setModalState(() => h['openTime'] = t))),
                                  const SizedBox(width: 12),
                                  Expanded(child: _buildTimeButton(ctx, 'Fermeture', h['closeTime'] as String, (t) => setModalState(() => h['closeTime'] = t))),
                                ],
                              ),
                              const SizedBox(height: 8),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  Text('Pause (midi)', style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary)),
                                  Switch(
                                    value: h['breakStart'] is String,
                                    onChanged: (v) => setModalState(() {
                                      if (v) {
                                        h['breakStart'] = '12:00';
                                        h['breakEnd'] = '13:00';
                                      } else {
                                        h['breakStart'] = null;
                                        h['breakEnd'] = null;
                                      }
                                    }),
                                    activeThumbColor: Colors.white,
                                    activeTrackColor: AppTheme.primary,
                                  ),
                                ],
                              ),
                              if (h['breakStart'] is String)
                                Row(
                                  children: [
                                    Expanded(child: _buildTimeButton(ctx, 'Début pause', h['breakStart'] as String, (t) => setModalState(() => h['breakStart'] = t))),
                                    const SizedBox(width: 12),
                                    Expanded(child: _buildTimeButton(ctx, 'Fin pause', h['breakEnd'] as String, (t) => setModalState(() => h['breakEnd'] = t))),
                                  ],
                                ),
                            ],
                          ],
                        ),
                      );
                    }).toList(),
                  ),
                ),
              ],
            ),
          );
        }
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: _loading
            ? Center(child: CircularProgressIndicator(color: AppTheme.primary))
            : RefreshIndicator(
                color: AppTheme.primary,
                onRefresh: _loadSalonData,
                child: SingleChildScrollView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'Mon Salon',
                            style: GoogleFonts.bricolageGrotesque(
                              fontSize: 28,
                              fontWeight: FontWeight.w700,
                              color: AppTheme.textPrimary,
                            ),
                          ),
                          GestureDetector(
                            onTap: _logout,
                            child: Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: AppTheme.error.withAlpha(20),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: const Icon(Icons.logout_rounded, color: AppTheme.error, size: 20),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 24),

                      // Profile card
                      _buildProfileCard(),
                      const SizedBox(height: 24),

                      // Salon info
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text('Informations du salon', style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                          IconButton(
                            icon: Icon(Icons.edit_rounded, color: AppTheme.primary, size: 20),
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(),
                            onPressed: _editSalonInfo,
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      _buildInfoTile(Icons.store_rounded, 'Nom', _salon?['name'] ?? '—'),
                      _buildInfoTile(Icons.location_on_rounded, 'Adresse', _salon?['address'] ?? '—'),
                      _buildInfoTile(Icons.phone_rounded, 'Téléphone', _salon?['phone'] ?? '—'),
                      _buildInfoTile(Icons.email_rounded, 'Email', _salon?['email'] ?? '—'),
                      const SizedBox(height: 24),

                      // Website link
                      _buildSectionTitle('Site web dédié'),
                      const SizedBox(height: 12),
                      _buildWebsiteLink(),
                      const SizedBox(height: 24),

                      // Subscription
                      _buildSectionTitle('Abonnement'),
                      const SizedBox(height: 12),
                      _buildSubscriptionCard(),
                      const SizedBox(height: 24),

                      // SMS credits
                      _buildSectionTitle('Crédits SMS'),
                      const SizedBox(height: 12),
                      _buildSmsCard(),
                      const SizedBox(height: 24),

                      // E-mail d'avis après la prestation
                      if (!_loyaltyOnly) ...[
                      _buildSectionTitle('E-mail après la prestation'),
                      const SizedBox(height: 12),
                      _buildReviewEmailCard(),
                      const SizedBox(height: 24),
                      ],

                      // Carte de fidélité
                      _buildSectionTitle('Carte de fidélité'),
                      const SizedBox(height: 12),
                      _buildLoyaltyCard(),
                      const SizedBox(height: 24),

                      // Branding
                      _buildSectionTitle('Personnalisation'),
                      const SizedBox(height: 12),
                      _buildBrandingCard(),
                      const SizedBox(height: 24),

                      // Employees
                      _buildNavCard(
                        icon: Icons.people_rounded,
                        title: 'Mon équipe',
                        subtitle: '${_employees.length} employé${_employees.length > 1 ? 's' : ''}',
                        onTap: () async {
                          await Navigator.push(context,
                              MaterialPageRoute(builder: (_) => const EmployeesScreen()));
                          _loadSalonData();
                        },
                      ),
                      const SizedBox(height: 12),

                      // Services
                      if (!_loyaltyOnly) ...[
                      _buildNavCard(
                        icon: Icons.spa_rounded,
                        title: 'Mes prestations',
                        subtitle: '${_services.length} prestation${_services.length > 1 ? 's' : ''}',
                        onTap: () async {
                          await Navigator.push(context,
                              MaterialPageRoute(builder: (_) => const ServicesScreen()));
                          _loadSalonData();
                        },
                      ),
                      const SizedBox(height: 12),

                      // Blocks
                      _buildNavCard(
                        icon: Icons.block_rounded,
                        title: 'Créneaux bloqués',
                        subtitle: 'Gérez les indisponibilités',
                        onTap: () {
                          Navigator.push(context,
                              MaterialPageRoute(builder: (_) => const BlocksScreen()));
                        },
                      ),
                      ],
                      const SizedBox(height: 24),

                      // Gallery
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'Galerie Photos',
                            style: GoogleFonts.bricolageGrotesque(fontSize: 20, fontWeight: FontWeight.w700, color: AppTheme.textPrimary),
                          ),
                          IconButton(
                            icon: Icon(Icons.add_photo_alternate_outlined, color: AppTheme.primary),
                            onPressed: _pickAndUploadPhoto,
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      _buildGalleryList(),
                      const SizedBox(height: 24),

                      // Testimonials
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'Avis & Témoignages',
                            style: GoogleFonts.bricolageGrotesque(fontSize: 20, fontWeight: FontWeight.w700, color: AppTheme.textPrimary),
                          ),
                          IconButton(
                            icon: Icon(Icons.add_circle_outline, color: AppTheme.primary),
                            onPressed: () => _showTestimonialSheet(null),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      _buildTestimonialsList(),
                      const SizedBox(height: 24),

                      // Hours
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text('Horaires d\'ouverture', style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                          IconButton(
                            icon: Icon(Icons.edit_rounded, color: AppTheme.primary, size: 20),
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(),
                            onPressed: _editHours,
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      _buildScheduleCard(),
                      const SizedBox(height: 8),
                      _buildSpecialDaysTile(),
                      const SizedBox(height: 24),

                      // Preferences
                      _buildSectionTitle('Préférences'),
                      const SizedBox(height: 12),
                      _buildSwitchTile(
                        Icons.notifications_rounded, 'Notifications',
                        'Recevoir les notifications de nouveaux RDV',
                        _notifications, (v) => setState(() => _notifications = v),
                      ),
                      _buildSwitchTile(
                        Icons.check_circle_rounded, 'Confirmation auto',
                        'Confirmer automatiquement les réservations',
                        _autoConfirm, (v) => setState(() => _autoConfirm = v),
                      ),
                      const SizedBox(height: 24),

                      // Account deletion (App Store guideline 5.1.1(v)) — jamais en mode admin
                      if (!ApiService.isAdminSession) Center(
                        child: TextButton(
                          onPressed: _requestAccountDeletion,
                          child: Text('Supprimer mon compte',
                              style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.error)),
                        ),
                      ),
                      const SizedBox(height: 8),

                      // Version
                      Center(
                        child: Text(
                          'Kreno v1.0.0\nPlateforme SaaS pour professionnels',
                          textAlign: TextAlign.center,
                          style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted, height: 1.6),
                        ),
                      ),
                      const SizedBox(height: 20),
                    ],
                  ),
                ),
              ),
      ),
    );
  }

  Widget _buildProfileCard() {
    final ownerName = ApiService.currentUser?['name'] ?? 'Propriétaire';
    final salonName = _salon?['name'] ?? 'Mon Salon';
    final rating = _salon?['rating'] ?? 0;
    final reviews = _salon?['reviewCount'] ?? 0;

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [AppTheme.primary.withAlpha(31), AppTheme.primary.withAlpha(8)],
          begin: Alignment.topLeft, end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppTheme.primary.withAlpha(51)),
      ),
      child: Row(
        children: [
          Container(
            width: 64, height: 64,
            decoration: BoxDecoration(
              gradient: LinearGradient(colors: [AppTheme.primary, AppTheme.primaryDark]),
              borderRadius: BorderRadius.circular(18),
            ),
            child: Center(
              child: Text(
                ownerName.isNotEmpty ? ownerName[0].toUpperCase() : '?',
                style: GoogleFonts.dmSans(fontSize: 26, fontWeight: FontWeight.w700, color: AppTheme.bgDark),
              ),
            ),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(ownerName, style: GoogleFonts.bricolageGrotesque(fontSize: 20, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                const SizedBox(height: 4),
                Text(salonName, style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary)),
                const SizedBox(height: 4),
                Row(
                  children: [
                    const Icon(Icons.star_rounded, color: AppTheme.warning, size: 16),
                    const SizedBox(width: 4),
                    Text('$rating ($reviews avis)', style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.primary, fontWeight: FontWeight.w500)),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildWebsiteLink() {
    final slug = _salon?['slug'] ?? '';
    return GestureDetector(
      onTap: () async {
        if (slug.isNotEmpty) {
          final serverBase = ApiService.currentServerUrl;
          final uri = Uri.parse('$serverBase/s/$slug');
          await launchUrl(uri, mode: LaunchMode.externalApplication);
        }
      },
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTheme.bgCard,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppTheme.primary.withAlpha(31)),
        ),
        child: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: AppTheme.primary.withAlpha(26),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(Icons.language_rounded, color: AppTheme.primary, size: 22),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '/s/$slug',
                    style: GoogleFonts.dmSans(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: AppTheme.primary,
                      decoration: TextDecoration.underline,
                      decorationColor: AppTheme.primary,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text('Site de réservation de vos clients', style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
                ],
              ),
            ),
            Icon(Icons.launch_rounded, color: AppTheme.primary, size: 18),
          ],
        ),
      ),
    );
  }

  Widget _buildEmptyCard(String title, String subtitle) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Column(
        children: [
          Text(title, style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textMuted)),
          const SizedBox(height: 4),
          Text(subtitle, style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
        ],
      ),
    );
  }

  Widget _buildNavCard({required IconData icon, required String title, required String subtitle, required VoidCallback onTap}) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTheme.bgCard,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppTheme.primary.withAlpha(31)),
        ),
        child: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: AppTheme.primary.withAlpha(26),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: AppTheme.primary, size: 22),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: GoogleFonts.bricolageGrotesque(fontSize: 15, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                  const SizedBox(height: 2),
                  Text(subtitle, style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textMuted)),
                ],
              ),
            ),
            const Icon(Icons.chevron_right_rounded, color: AppTheme.textMuted, size: 22),
          ],
        ),
      ),
    );
  }

  Widget _buildSectionTitle(String title) {
    return Text(title, style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.textPrimary));
  }

  Widget _buildInfoTile(IconData icon, String label, String value) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTheme.bgCard, borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Row(
        children: [
          Icon(icon, color: AppTheme.primary, size: 20),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
                const SizedBox(height: 2),
                Text(value, style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textPrimary, fontWeight: FontWeight.w500)),
              ],
            ),
          ),
        ],
      ),
    );
  }

  /// Ouvertures exceptionnelles, congés et limite de réservation en ligne.
  Widget _buildSpecialDaysTile() {
    final today = DateTime.now().toIso8601String().substring(0, 10);
    final opens = (_salon?['openDates'] as List? ?? [])
        .whereType<Map>()
        .where((o) => '${o['date']}'.compareTo(today) >= 0)
        .length;
    final bs = _salon?['bookingSettings'];
    final maxDays = bs is Map && bs['maxAdvanceDays'] is num ? (bs['maxAdvanceDays'] as num).toInt() : 0;
    final limit = kMaxAdvanceOptions
        .firstWhere((o) => o.key == maxDays, orElse: () => kMaxAdvanceOptions.first)
        .value;
    final subtitle = [
      opens == 0 ? 'Ouvrir un jour exceptionnel, congés' : '$opens ouverture${opens > 1 ? 's' : ''} exceptionnelle${opens > 1 ? 's' : ''}',
      'Réservation : ${limit.toLowerCase()}',
    ].join(' · ');
    return GestureDetector(
      onTap: () async {
        await Navigator.push(context, MaterialPageRoute(builder: (_) => const SpecialDaysScreen()));
        if (mounted) _loadSalonData();
      },
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppTheme.bgCard, borderRadius: BorderRadius.circular(12),
          border: Border.all(color: Colors.white.withAlpha(10)),
        ),
        child: Row(
          children: [
            Icon(Icons.event_note_rounded, color: AppTheme.primary, size: 20),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Jours spéciaux & réservation', style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w500, color: AppTheme.textPrimary)),
                  Text(subtitle, style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
                ],
              ),
            ),
            Icon(Icons.chevron_right_rounded, color: AppTheme.textMuted),
          ],
        ),
      ),
    );
  }

  Widget _buildScheduleCard() {
    final hours = _salon?['hours'] as Map<String, dynamic>? ?? {};
    final days = {'lundi': 'Lundi', 'mardi': 'Mardi', 'mercredi': 'Mercredi', 'jeudi': 'Jeudi', 'vendredi': 'Vendredi', 'samedi': 'Samedi', 'dimanche': 'Dimanche'};

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard, borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Column(
        children: days.entries.map((entry) {
          final h = hours[entry.key];
          final isClosed = h == null || (h['open'] != true && !(h['open'] is String && (h['open'] as String).isNotEmpty));
          String timeStr;
          if (isClosed) {
            timeStr = 'Fermé';
          } else {
            final openTime = h['openTime'] ?? h['open'] ?? '';
            final closeTime = h['closeTime'] ?? h['close'] ?? '';
            final bs = h['breakStart'], be = h['breakEnd'];
            timeStr = bs is String && be is String
                ? '$openTime - $bs · $be - $closeTime'
                : '$openTime - $closeTime';
          }
          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(entry.value, style: GoogleFonts.dmSans(fontSize: 14, color: isClosed ? AppTheme.textMuted : AppTheme.textPrimary)),
                Text(timeStr, style: GoogleFonts.dmSans(fontSize: 14, color: isClosed ? AppTheme.error : AppTheme.primary, fontWeight: FontWeight.w500)),
              ],
            ),
          );
        }).toList(),
      ),
    );
  }

  Widget _buildSwitchTile(IconData icon, String title, String subtitle, bool value, ValueChanged<bool> onChanged) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTheme.bgCard, borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Row(
        children: [
          Icon(icon, color: AppTheme.primary, size: 20),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w500, color: AppTheme.textPrimary)),
                Text(subtitle, style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
              ],
            ),
          ),
          Switch(
            value: value, onChanged: onChanged,
            activeThumbColor: AppTheme.primary,
            activeTrackColor: AppTheme.primary.withAlpha(77),
          ),
        ],
      ),
    );
  }

  // Formule « Fidélité » : pas de rendez-vous.
  bool get _loyaltyOnly => _salon?['subscription']?['plan'] == 'fidelite';

  Widget _buildSubscriptionCard() {
    final sub = _salon?['subscription'];
    final plan = sub?['plan'] ?? 'pro';
    final status = sub?['status'] ?? 'active';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text('Plan professionnel', style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textMuted)),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  color: AppTheme.success.withAlpha(26),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(status.toString().toUpperCase(), style: GoogleFonts.dmSans(fontSize: 11, color: AppTheme.success, fontWeight: FontWeight.w600)),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            'Pack ${plan.toString().toUpperCase()}',
            style: GoogleFonts.bricolageGrotesque(fontSize: 20, fontWeight: FontWeight.w700, color: AppTheme.primary),
          ),
        ],
      ),
    );
  }

  Widget _buildSmsCard() {
    final configured = _smsStatus?['configured'] == true;
    final credits = (_smsStatus?['credits'] as num?)?.toInt() ?? 0;
    final settings = (_smsStatus?['settings'] as Map?)?.cast<String, dynamic>() ??
        {'clientConfirmation': false, 'clientReminder': true};
    final plan = (_salon?['subscription']?['plan'] ?? 'pro').toString();

    final Color creditColor = credits == 0
        ? AppTheme.error
        : credits < 20
            ? AppTheme.warning
            : AppTheme.success;

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!configured) ...[
            Text('Envoi SMS bientôt disponible',
                style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textMuted)),
          ] else ...[
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('Crédits disponibles',
                    style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textMuted)),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: creditColor.withAlpha(26),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text('$credits SMS',
                      style: GoogleFonts.dmSans(
                          fontSize: 14, fontWeight: FontWeight.w700, color: creditColor)),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              plan == 'starter' || plan == 'fidelite'
                  ? 'Aucun SMS inclus dans votre plan, rechargez à la demande.'
                  : plan == 'premium'
                      ? 'Inclus dans votre plan : 400 SMS par mois.'
                      : 'Inclus dans votre plan : 200 SMS par mois.',
              style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted),
            ),
            const SizedBox(height: 14),
            _buildSmsToggle(
              'SMS de confirmation au client',
              settings['clientConfirmation'] == true,
              (v) => _saveSmsToggle(clientConfirmation: v),
            ),
            _buildSmsToggle(
              'SMS rappel (la veille)',
              settings['clientReminder'] != false,
              (v) => _saveSmsToggle(clientReminder: v),
            ),
            const SizedBox(height: 14),
          ],
        ],
      ),
    );
  }

  Widget _buildSmsToggle(String label, bool value, ValueChanged<bool> onChanged) {
    return Row(
      children: [
        Expanded(
          child: Text(label,
              style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textPrimary)),
        ),
        Switch(
          value: value,
          onChanged: onChanged,
          activeThumbColor: AppTheme.primary,
          activeTrackColor: AppTheme.primary.withAlpha(77),
        ),
      ],
    );
  }

  Future<void> _saveSmsToggle({bool? clientConfirmation, bool? clientReminder}) async {
    final settings = (_smsStatus?['settings'] as Map?)?.cast<String, dynamic>() ??
        {'clientConfirmation': false, 'clientReminder': true};
    // Optimistic local update so the switch flips immediately.
    final newSettings = {
      'clientConfirmation': clientConfirmation ?? (settings['clientConfirmation'] == true),
      'clientReminder': clientReminder ?? (settings['clientReminder'] != false),
      'ownerNotification': settings['ownerNotification'] == true,
      'ownerPhone': settings['ownerPhone'] ?? '',
    };
    setState(() => _smsStatus = {...?_smsStatus, 'settings': newSettings});
    final ok = await ApiService.updateSmsSettings(newSettings);
    if (!ok && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Erreur lors de la sauvegarde des préférences SMS')));
    }
  }

  // ---- E-mail après la prestation (expéditeur + lien d'avis Google) ----
  Widget _buildReviewEmailCard() {
    final e = _emailSettings;
    final preview = (e?['preview'] as Map?)?.cast<String, dynamic>();
    final google = (e?['googleReviewUrl'] ?? '').toString();
    final lines = <String>[
      if (e == null) 'Chargement…'
      else ...[
        preview == null
            ? 'Expéditeur : réglage par défaut de Kreno'
            : 'Le client voit : ${preview['from']}',
        if (preview?['replyTo'] != null) 'Réponses vers : ${preview!['replyTo']}',
        google.isEmpty
            ? 'Bouton « Laisser un avis » : page d\'avis Kreno (aucun lien Google)'
            : 'Bouton « Laisser un avis » : avis Google ✓',
      ],
    ];
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Envoyé environ 2 h après chaque rendez-vous pour demander un avis.',
              style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
          const SizedBox(height: 10),
          for (final l in lines)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Text(l, style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textPrimary)),
            ),
          if (_isEmployee) ...[
            const SizedBox(height: 6),
            Text('Seul le propriétaire peut modifier ce réglage.',
                style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
          ] else if (e != null) ...[
            const SizedBox(height: 6),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                key: const Key('reviewEmailEdit'),
                onPressed: _editReviewEmailSettings,
                icon: Icon(Icons.tune_rounded, size: 18, color: AppTheme.primary),
                label: Text('Modifier / envoyer un test', style: GoogleFonts.dmSans(color: AppTheme.primary, fontWeight: FontWeight.w600)),
              ),
            ),
          ],
        ],
      ),
    );
  }

  void _editReviewEmailSettings() {
    final e = _emailSettings ?? {};
    final senderCtrl = TextEditingController(text: (e['senderName'] ?? '').toString());
    final replyCtrl = TextEditingController(text: (e['replyTo'] ?? '').toString());
    final googleCtrl = TextEditingController(text: (e['googleReviewUrl'] ?? '').toString());
    final salonName = (_salon?['name'] ?? '').toString();
    final salonEmail = (e['salonEmail'] ?? '').toString();
    bool busy = false;

    Future<bool> save(BuildContext ctx, StateSetter setModalState) async {
      setModalState(() => busy = true);
      final (data, error) = await ApiService.updateEmailSettings({
        'senderName': senderCtrl.text.trim(),
        'replyTo': replyCtrl.text.trim(),
        'googleReviewUrl': googleCtrl.text.trim(),
      });
      if (!mounted) return false;
      if (ctx.mounted) setModalState(() => busy = false);
      if (data != null) {
        setState(() => _emailSettings = data);
        googleCtrl.text = (data['googleReviewUrl'] ?? '').toString();
      }
      if (error != null) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error)));
      return error == null;
    }

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom, left: 20, right: 20, top: 20),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Center(child: Container(width: 36, height: 4, decoration: BoxDecoration(color: AppTheme.textMuted.withAlpha(80), borderRadius: BorderRadius.circular(2)))),
                const SizedBox(height: 16),
                Text('E-mail après la prestation', style: GoogleFonts.bricolageGrotesque(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                const SizedBox(height: 16),
                _buildTextField(senderCtrl, 'Nom de l\'expéditeur${salonName.isEmpty ? '' : ' (ex. $salonName)'}', Icons.badge_outlined),
                const SizedBox(height: 12),
                _buildTextField(replyCtrl, 'E-mail du salon pour les réponses', Icons.alternate_email_rounded, keyboardType: TextInputType.emailAddress),
                const SizedBox(height: 4),
                Text('Vide = l\'e-mail du salon (${salonEmail.isEmpty ? 'non renseigné' : salonEmail}).',
                    style: GoogleFonts.dmSans(fontSize: 11, color: AppTheme.textMuted)),
                const SizedBox(height: 12),
                _buildTextField(googleCtrl, 'Lien pour laisser un avis Google', Icons.star_rounded, keyboardType: TextInputType.url),
                const SizedBox(height: 4),
                Text('Où le trouver : sur Google, connecté au compte qui gère la fiche du salon, cherchez le salon → « Demander des avis » → copiez le lien (g.page/r/…/review). Vide = page d\'avis Kreno.',
                    style: GoogleFonts.dmSans(fontSize: 11, color: AppTheme.textMuted)),
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: busy ? null : () async {
                      if (await save(ctx, setModalState) && ctx.mounted) {
                        Navigator.pop(ctx);
                        if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('✓ Réglages enregistrés')));
                      }
                    },
                    style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary, padding: const EdgeInsets.symmetric(vertical: 16)),
                    child: busy
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                        : Text('Enregistrer', style: GoogleFonts.dmSans(fontWeight: FontWeight.w600)),
                  ),
                ),
                const SizedBox(height: 8),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: busy ? null : () async {
                      if (!await save(ctx, setModalState) || !ctx.mounted) return;
                      setModalState(() => busy = true);
                      final (to, error) = await ApiService.sendTestReviewEmail();
                      if (!mounted) return;
                      if (ctx.mounted) setModalState(() => busy = false);
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                        content: Text(error ?? 'E-mail de test envoyé à $to ✓'),
                      ));
                    },
                    icon: Icon(Icons.send_rounded, size: 18, color: AppTheme.primary),
                    label: Text('Envoyer un e-mail de test', style: GoogleFonts.dmSans(color: AppTheme.primary, fontWeight: FontWeight.w600)),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      side: BorderSide(color: AppTheme.primary.withAlpha(120)),
                    ),
                  ),
                ),
                const SizedBox(height: 24),
              ],
            ),
          ),
        ),
      ),
    );
  }

  // ---- Carte de fidélité ----
  Widget _buildLoyaltyCard() {
    final l = _loyalty;
    final enabled = l?['enabled'] == true;
    final n = (l?['stampsRequired'] as num?)?.toInt() ?? 10;
    final reward = (l?['reward'] ?? '').toString();
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text('Activer la carte de fidélité',
                    style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
              ),
              if (_loyaltySaving)
                const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
              else
                Switch(
                  key: const Key('loyaltySwitch'),
                  value: enabled,
                  onChanged: (l == null || _isEmployee || l['allowed'] == false) ? null : (v) => _toggleLoyalty(v),
                  activeThumbColor: AppTheme.primary,
                  activeTrackColor: AppTheme.primary.withAlpha(77),
                ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            l == null
                ? 'Chargement…'
                : l['allowed'] == false
                    ? 'Incluse dans les plans Pro et Premium.'
                : enabled
                    ? '$n visites → ${reward.isEmpty ? 'récompense' : reward}. ${_loyaltyOnly ? 'Ouvrez la fiche du client pour ajouter un tampon.' : 'Un tampon est ajouté après chaque visite.'}'
                    : 'Désactivée. Un tampon par visite, la récompense quand la carte est pleine.',
            style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted),
          ),
          if (_isEmployee) ...[
            const SizedBox(height: 6),
            Text('Seul le propriétaire peut modifier ce réglage.',
                style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
          ] else if (l != null) ...[
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: () => _editLoyaltySettings(),
                icon: Icon(Icons.tune_rounded, size: 18, color: AppTheme.primary),
                label: Text('Modifier les réglages', style: GoogleFonts.dmSans(color: AppTheme.primary, fontWeight: FontWeight.w600)),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Future<void> _toggleLoyalty(bool value) async {
    // Activer sans récompense : le serveur refuse, on ouvre directement les réglages.
    if (value && ((_loyalty?['reward'] ?? '') as String).trim().isEmpty) {
      _editLoyaltySettings(enable: true);
      return;
    }
    await _saveLoyalty({'enabled': value});
  }

  Future<bool> _saveLoyalty(Map<String, dynamic> body) async {
    setState(() => _loyaltySaving = true);
    final (data, error) = await ApiService.updateLoyaltySettings(body);
    if (!mounted) return false;
    setState(() {
      _loyaltySaving = false;
      if (data != null) _loyalty = data;
    });
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(error ?? (data?['enabled'] == true ? 'Carte de fidélité activée ✓' : 'Réglages enregistrés ✓')),
    ));
    return error == null;
  }

  void _editLoyaltySettings({bool enable = false}) {
    final l = _loyalty ?? {};
    final stampsCtrl = TextEditingController(text: '${(l['stampsRequired'] as num?)?.toInt() ?? 10}');
    final rewardCtrl = TextEditingController(text: (l['reward'] ?? '').toString());
    bool enabled = enable || l['enabled'] == true;
    bool countPast = l['countPastVisits'] != false;
    bool colorBg = l['cardStyle'] == 'color';
    bool saving = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom, left: 20, right: 20, top: 20),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Center(child: Container(width: 36, height: 4, decoration: BoxDecoration(color: AppTheme.textMuted.withAlpha(80), borderRadius: BorderRadius.circular(2)))),
                const SizedBox(height: 16),
                Text('Carte de fidélité', style: GoogleFonts.bricolageGrotesque(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                const SizedBox(height: 6),
                Text('Un tampon est ajouté automatiquement après chaque visite (les RDV annulés ou « Absent » ne comptent pas).',
                    style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
                const SizedBox(height: 12),
                _buildSmsToggle('Activer la carte de fidélité', enabled, (v) => setModalState(() => enabled = v)),
                const SizedBox(height: 8),
                _buildTextField(stampsCtrl, 'Nombre de visites pour la récompense (2 à 50)', Icons.confirmation_number_outlined, keyboardType: TextInputType.number),
                const SizedBox(height: 12),
                _buildTextField(rewardCtrl, 'Récompense (ex. 10e coupe offerte)', Icons.card_giftcard_rounded),
                const SizedBox(height: 8),
                _buildSmsToggle('Compter aussi les visites déjà faites', countPast, (v) => setModalState(() => countPast = v)),
                const SizedBox(height: 8),
                _buildSmsToggle('Fond de la carte dans votre couleur principale', colorBg, (v) => setModalState(() => colorBg = v)),
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: saving ? null : () async {
                      setModalState(() => saving = true);
                      final ok = await _saveLoyalty({
                        'enabled': enabled,
                        'stampsRequired': int.tryParse(stampsCtrl.text.trim()) ?? 0,
                        'reward': rewardCtrl.text.trim(),
                        'countPastVisits': countPast,
                        'cardStyle': colorBg ? 'color' : 'site',
                      });
                      if (!ctx.mounted) return;
                      if (ok) {
                        Navigator.pop(ctx);
                      } else {
                        setModalState(() => saving = false);
                      }
                    },
                    style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary, padding: const EdgeInsets.symmetric(vertical: 16)),
                    child: saving
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                        : Text('Enregistrer', style: GoogleFonts.dmSans(fontWeight: FontWeight.w600)),
                  ),
                ),
                const SizedBox(height: 24),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildBrandingCard() {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: AppTheme.primary.withAlpha(26), borderRadius: BorderRadius.circular(10)),
                child: Icon(Icons.palette_rounded, color: AppTheme.primary, size: 22),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Apparence du site', style: GoogleFonts.dmSans(fontSize: 15, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                    Text('Personnalisez votre site public', style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          ElevatedButton(
            onPressed: _showBrandingBottomSheet,
            style: ElevatedButton.styleFrom(
              backgroundColor: AppTheme.primary.withAlpha(26),
              foregroundColor: AppTheme.primary,
              elevation: 0,
              padding: const EdgeInsets.symmetric(vertical: 12),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            ),
            child: const Text('Choisir un thème, une police…'),
          ),
        ],
      ),
    );
  }

  // Titre du site public selon le style et la police choisis (mêmes polices
  // que website/fonts, via google_fonts pour l'aperçu).
  TextStyle _siteHeading(String style, String font, {double size = 20, Color? color}) {
    const families = {'archivo': 'Archivo', 'newsreader': 'Newsreader', 'dmserif': 'DM Serif Display', 'manrope': 'Manrope'};
    final family = families[font] ?? 'Archivo';
    final weight = style == 'affiche'
        ? (font == 'dmserif' ? FontWeight.w400 : FontWeight.w800)
        : style == 'epure' ? FontWeight.w700 : FontWeight.w400;
    TextStyle base;
    try {
      base = GoogleFonts.getFont(family);
    } catch (_) {
      base = const TextStyle();
    }
    return base.copyWith(fontSize: size, fontWeight: weight, color: color, height: 1.05, letterSpacing: style == 'epure' ? -0.5 : 0);
  }

  static const _genericSubtitles = [
    'votre salon de coiffure premium', 'excellence, style et précision',
    'coiffure & barber — excellence et style sur mesure', 'institut beauté & spa — prenez soin de vous',
    'épilation douce et professionnelle', "manucure & nail art — l'art à portée de main",
    'massage & bien-être — votre sanctuaire de détente', 'réservez votre rendez-vous en quelques secondes',
  ];

  Future<void> _showBrandingBottomSheet() async {
    final branding = _salon?['branding'] as Map<String, dynamic>? ?? {};
    // Thèmes / styles / polices : servis par le serveur (pas besoin de mettre l'app à jour pour en ajouter).
    final themesData = await ApiService.getSiteThemes();
    if (!mounted) return;
    final rawTitle = (branding['heroTitle'] ?? '').toString();
    final rawSubtitle = (branding['heroSubtitle'] ?? '').toString();
    final titleCtrl = TextEditingController(text: RegExp(r'^bienvenue chez\b', caseSensitive: false).hasMatch(rawTitle) ? '' : rawTitle);
    final subtitleCtrl = TextEditingController(text: _genericSubtitles.contains(rawSubtitle.trim().toLowerCase()) ? '' : rawSubtitle);
    String siteStyle = (branding['style'] ?? '').toString();
    String siteFont = (branding['font'] ?? '').toString();
    String siteTheme = (branding['theme'] ?? '').toString();
    final category = '${_salon?['category'] ?? ''} ${_salon?['sector'] ?? ''}';
    final autoStyle = RegExp(r'beaut|ongl|épil|epil|visage|massage|spa|institut|femme', caseSensitive: false).hasMatch(category) ? 'elegant' : 'affiche';
    const styleFont = {'affiche': 'archivo', 'elegant': 'newsreader', 'epure': 'manrope'};
    final salonName = (_salon?['name'] ?? 'Mon salon').toString();
    final primaryColorCtrl = TextEditingController(text: branding['primaryColor'] ?? '#6366F1');
    final accentColorCtrl = TextEditingController(text: branding['accentColor'] ?? '#818CF8');
    final backgroundColorCtrl = TextEditingController(text: branding['backgroundColor'] ?? '#0A0A0F');
    final textColorCtrl = TextEditingController(text: branding['textColor'] ?? '#F5F0E8');
    String? heroImageUrl = branding['heroImage'] as String?;

    // Chiffres clés : les anciennes valeurs d'exemple (2500+, 8+, 15+) ne sont pas
    // de vrais chiffres, on les retire du formulaire.
    final heroStats = branding['heroStats'] as Map<String, dynamic>? ?? {};
    String statVal(int i, String example) {
      final v = heroStats['stat${i}Value']?.toString() ?? '';
      return v == example ? '' : v;
    }
    String statLab(int i, String example, String value) {
      final l = heroStats['stat${i}Label']?.toString() ?? '';
      return (l == example && value.isEmpty) ? '' : l;
    }
    final stat1ValCtrl = TextEditingController(text: statVal(1, '2500+'));
    final stat1LabCtrl = TextEditingController(text: statLab(1, 'Clients satisfaits', stat1ValCtrl.text));
    final stat2ValCtrl = TextEditingController(text: statVal(2, '8+'));
    final stat2LabCtrl = TextEditingController(text: statLab(2, "Années d'expérience", stat2ValCtrl.text));
    final stat3ValCtrl = TextEditingController(text: statVal(3, '15+'));
    final stat3LabCtrl = TextEditingController(text: statLab(3, 'Services uniques', stat3ValCtrl.text));
    bool hideStats = heroStats.isEmpty || heroStats['hide'] == true;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) {
          Color hexToColor(String hex) {
            final h = hex.trim().replaceFirst('#', '');
            if (h.length != 6) return AppTheme.primary;
            try { return Color(int.parse('FF$h', radix: 16)); } catch (_) { return AppTheme.primary; }
          }

          final themes = ((themesData?['themes'] as List?) ?? const [])
              .whereType<Map>()
              .map((t) => Map<String, dynamic>.from(t))
              .toList();
          final styles = ((themesData?['styles'] as List?) ?? const [])
              .whereType<Map>()
              .map((t) => Map<String, dynamic>.from(t))
              .toList();
          final fonts = ((themesData?['fonts'] as List?) ?? const [])
              .whereType<Map>()
              .map((t) => Map<String, dynamic>.from(t))
              .toList();
          final effStyle = styleFont.containsKey(siteStyle) ? siteStyle : autoStyle;
          final effFont = siteFont.isNotEmpty ? siteFont : (styleFont[effStyle] ?? 'archivo');

          Widget stepTitle(String n, String label) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Row(children: [
                  Container(
                    width: 22, height: 22,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: AppTheme.primary, shape: BoxShape.circle),
                    child: Text(n, style: GoogleFonts.dmSans(fontSize: 12, fontWeight: FontWeight.w700, color: Colors.white)),
                  ),
                  const SizedBox(width: 8),
                  Text(label, style: GoogleFonts.dmSans(fontSize: 15, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                ]),
              );

          Widget buildThemeSelector() {
            if (themes.isEmpty) {
              return Text('Thèmes indisponibles hors connexion. Vous pouvez régler les couleurs plus bas.',
                  style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textMuted));
            }
            return Wrap(
              spacing: 10,
              runSpacing: 10,
              children: themes.map((t) {
                final tStyle = (t['style'] ?? 'affiche').toString();
                final tFont = (t['font'] ?? 'archivo').toString();
                final tText = hexToColor((t['textColor'] ?? '#FFFFFF').toString());
                final isActive = siteTheme == t['id'];
                return GestureDetector(
                  onTap: () => setSheetState(() {
                    primaryColorCtrl.text = (t['primaryColor'] ?? primaryColorCtrl.text).toString();
                    accentColorCtrl.text = (t['accentColor'] ?? accentColorCtrl.text).toString();
                    backgroundColorCtrl.text = (t['backgroundColor'] ?? backgroundColorCtrl.text).toString();
                    textColorCtrl.text = (t['textColor'] ?? textColorCtrl.text).toString();
                    siteStyle = tStyle;
                    siteFont = tFont;
                    siteTheme = (t['id'] ?? '').toString();
                  }),
                  child: Container(
                    width: 104,
                    height: 82,
                    padding: const EdgeInsets.fromLTRB(10, 10, 10, 8),
                    decoration: BoxDecoration(
                      color: hexToColor((t['backgroundColor'] ?? '#000000').toString()),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: isActive ? AppTheme.primary : Colors.white.withAlpha(40),
                        width: isActive ? 2.5 : 1,
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(tStyle == 'affiche' ? salonName.toUpperCase() : salonName,
                            maxLines: 1, overflow: TextOverflow.ellipsis,
                            style: _siteHeading(tStyle, tFont, size: 15, color: tText)),
                        const SizedBox(height: 6),
                        Container(
                          width: 34, height: 8,
                          decoration: BoxDecoration(
                            color: hexToColor((t['primaryColor'] ?? '#000000').toString()),
                            borderRadius: BorderRadius.circular(3),
                          ),
                        ),
                        const Spacer(),
                        Row(children: [
                          Expanded(
                            child: Text((t['name'] ?? '').toString(),
                                maxLines: 1, overflow: TextOverflow.ellipsis,
                                style: GoogleFonts.dmSans(fontSize: 10.5, color: tText.withAlpha(210))),
                          ),
                          if (isActive) Icon(Icons.check_circle_rounded, size: 14, color: AppTheme.primary),
                        ]),
                      ],
                    ),
                  ),
                );
              }).toList(),
            );
          }

          Widget buildStyleSelector() {
            if (styles.isEmpty) return const SizedBox.shrink();
            return Row(
              children: styles.map((st) {
                final id = (st['id'] ?? '').toString();
                final on = effStyle == id;
                return Expanded(
                  child: GestureDetector(
                    onTap: () => setSheetState(() {
                      siteStyle = id;
                      siteFont = '';
                      siteTheme = '';
                    }),
                    child: Container(
                      margin: EdgeInsets.only(right: id == (styles.last['id'] ?? '') ? 0 : 8),
                      padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 8),
                      decoration: BoxDecoration(
                        color: on ? AppTheme.primary.withAlpha(30) : AppTheme.bgDark,
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: on ? AppTheme.primary : Colors.white.withAlpha(25), width: on ? 1.5 : 1),
                      ),
                      child: Text(
                        id == 'affiche' ? (st['label'] ?? '').toString().toUpperCase() : (st['label'] ?? '').toString(),
                        textAlign: TextAlign.center,
                        style: _siteHeading(id, styleFont[id] ?? 'archivo', size: 15, color: AppTheme.textPrimary),
                      ),
                    ),
                  ),
                );
              }).toList(),
            );
          }

          Widget buildFontSelector() {
            if (fonts.isEmpty) return const SizedBox.shrink();
            return Row(
              children: fonts.map((f) {
                final id = (f['id'] ?? '').toString();
                final on = effFont == id;
                return Expanded(
                  child: GestureDetector(
                    onTap: () => setSheetState(() {
                      siteFont = id;
                      siteTheme = '';
                    }),
                    child: Container(
                      margin: EdgeInsets.only(right: id == (fonts.last['id'] ?? '') ? 0 : 8),
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      decoration: BoxDecoration(
                        color: on ? AppTheme.primary.withAlpha(30) : AppTheme.bgDark,
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: on ? AppTheme.primary : Colors.white.withAlpha(25), width: on ? 1.5 : 1),
                      ),
                      child: Column(children: [
                        Text('Aa', style: _siteHeading('elegant', id, size: 22, color: AppTheme.textPrimary)),
                        const SizedBox(height: 4),
                        Text((f['label'] ?? '').toString(), style: GoogleFonts.dmSans(fontSize: 11, color: AppTheme.textMuted)),
                      ]),
                    ),
                  ),
                );
              }).toList(),
            );
          }

          Widget buildColorPicker(String label, TextEditingController ctrl) {
            const palette = [
              '#6366F1', '#818CF8', '#9333EA', '#7C3AED',
              '#3B82F6', '#0EA5E9', '#14B8A6', '#10B981',
              '#F59E0B', '#F97316', '#EF4444', '#EC4899',
              '#F43F5E', '#64748B', '#E8E6E3', '#0A0A14',
            ];
            final currentHex = ctrl.text.trim().toLowerCase();
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Text(label, style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textMuted)),
                    const SizedBox(width: 8),
                    Container(
                      width: 16, height: 16,
                      decoration: BoxDecoration(
                        color: hexToColor(ctrl.text),
                        shape: BoxShape.circle,
                        border: Border.all(color: Colors.white.withAlpha(50)),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: palette.map((hex) {
                    final isSelected = currentHex == hex.toLowerCase();
                    final color = hexToColor(hex);
                    return GestureDetector(
                      onTap: () => setSheetState(() => ctrl.text = hex),
                      child: Container(
                        width: 34, height: 34,
                        decoration: BoxDecoration(
                          color: color,
                          shape: BoxShape.circle,
                          border: Border.all(
                            color: isSelected ? Colors.white : Colors.white.withAlpha(30),
                            width: isSelected ? 2.5 : 1,
                          ),
                          boxShadow: isSelected
                              ? [BoxShadow(color: color.withAlpha(120), blurRadius: 6, spreadRadius: 1)]
                              : null,
                        ),
                        child: isSelected
                            ? Icon(Icons.check_rounded, color: Colors.white.withAlpha(220), size: 16)
                            : null,
                      ),
                    );
                  }).toList(),
                ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton.icon(
                    onPressed: () {
                      Color pickerColor = hexToColor(ctrl.text);
                      showDialog(
                        context: ctx,
                        builder: (dialogCtx) => StatefulBuilder(
                          builder: (dialogCtx, setDialogState) => AlertDialog(
                            backgroundColor: AppTheme.bgCard,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                            title: Text(
                              'Couleur personnalisée',
                              style: GoogleFonts.bricolageGrotesque(
                                color: AppTheme.textPrimary,
                                fontSize: 18,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            content: ColorPicker(
                              pickerColor: pickerColor,
                              onColorChanged: (color) {
                                setDialogState(() => pickerColor = color);
                                final hex = '#${(color.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0').toUpperCase()}';
                                setSheetState(() => ctrl.text = hex);
                              },
                              enableAlpha: false,
                              labelTypes: const [],
                            ),
                            actions: [
                              TextButton(
                                onPressed: () => Navigator.pop(dialogCtx),
                                child: Text(
                                  'OK',
                                  style: GoogleFonts.dmSans(color: AppTheme.primary, fontWeight: FontWeight.w600),
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                    icon: const Icon(Icons.colorize_rounded, size: 16),
                    label: Text('Couleur personnalisée', style: GoogleFonts.dmSans(fontSize: 13)),
                    style: TextButton.styleFrom(
                      foregroundColor: AppTheme.primary,
                      padding: EdgeInsets.zero,
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: ctrl,
                  onChanged: (_) => setSheetState(() {}),
                  style: GoogleFonts.dmSans(color: AppTheme.textPrimary),
                  decoration: InputDecoration(
                    hintText: '#6366F1',
                    hintStyle: GoogleFonts.dmSans(color: AppTheme.textMuted),
                    filled: true,
                    fillColor: AppTheme.bgDark,
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
                    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                    prefixIcon: Padding(
                      padding: const EdgeInsets.all(11),
                      child: Container(
                        width: 18, height: 18,
                        decoration: BoxDecoration(
                          color: hexToColor(ctrl.text),
                          shape: BoxShape.circle,
                          border: Border.all(color: Colors.white.withAlpha(40)),
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            );
          }

          Widget previewField(String label, TextEditingController controller) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textMuted)),
                const SizedBox(height: 6),
                TextField(
                  controller: controller,
                  onChanged: (_) => setSheetState(() {}),
                  style: GoogleFonts.dmSans(color: AppTheme.textPrimary),
                  decoration: InputDecoration(
                    filled: true,
                    fillColor: AppTheme.bgDark,
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
                    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                  ),
                ),
              ],
            );
          }

          final bgColor = hexToColor(backgroundColorCtrl.text);
          final textColor = hexToColor(textColorCtrl.text);
          final primaryColor = hexToColor(primaryColorCtrl.text);
          final accentColor = hexToColor(accentColorCtrl.text);
          final previewTitle = effStyle == 'affiche' ? salonName.toUpperCase() : salonName;
          final previewSubtitle = subtitleCtrl.text.trim().isNotEmpty
              ? subtitleCtrl.text.trim()
              : (_salon?['description'] ?? '').toString();
          final previewCard = Container(
            width: double.infinity,
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: bgColor,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AppTheme.textMuted.withAlpha(50)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: accentColor.withAlpha(40),
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(color: accentColor.withAlpha(120)),
                      ),
                      child: Text(
                        'Aperçu live',
                        style: GoogleFonts.dmSans(fontSize: 10, fontWeight: FontWeight.w600, color: accentColor),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Text(
                  previewTitle,
                  style: _siteHeading(effStyle, effFont, size: 26, color: textColor),
                  maxLines: 2, overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 4),
                Text(
                  previewSubtitle,
                  style: GoogleFonts.dmSans(fontSize: 12, color: textColor.withAlpha(180)),
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                      decoration: BoxDecoration(
                        color: primaryColor,
                        borderRadius: BorderRadius.circular(effStyle == 'epure' ? 999 : 10),
                      ),
                      child: Text(
                        'Réserver',
                        style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w600,
                            color: primaryColor.computeLuminance() > 0.35 ? Colors.black : Colors.white),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          );

          return SafeArea(
            top: true,
            bottom: false,
            child: Container(
            padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom, left: 24, right: 24, top: 20),
            decoration: const BoxDecoration(
              color: AppTheme.bgCard,
              borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text('Apparence du site',
                        style: GoogleFonts.bricolageGrotesque(
                            fontSize: 24, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                    IconButton(
                      onPressed: () => Navigator.pop(ctx),
                      icon: Icon(Icons.close_rounded, color: AppTheme.textMuted),
                      tooltip: 'Fermer',
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                previewCard,
                const SizedBox(height: 16),
                Flexible(
                  child: SingleChildScrollView(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                  stepTitle('1', 'Choisissez un thème'),
                  buildThemeSelector(),
                  const SizedBox(height: 20),
                  stepTitle('2', 'Style des titres'),
                  buildStyleSelector(),
                  const SizedBox(height: 20),
                  stepTitle('3', 'Police des titres'),
                  buildFontSelector(),
                  const SizedBox(height: 12),
                  Theme(
                    data: Theme.of(ctx).copyWith(dividerColor: Colors.transparent),
                    child: ExpansionTile(
                      tilePadding: EdgeInsets.zero,
                      title: Text('Ajuster les couleurs', style: GoogleFonts.dmSans(fontSize: 15, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                      children: [
                        buildColorPicker('Boutons', primaryColorCtrl),
                        const SizedBox(height: 16),
                        buildColorPicker('Accent', accentColorCtrl),
                        const SizedBox(height: 16),
                        buildColorPicker('Fond', backgroundColorCtrl),
                        const SizedBox(height: 16),
                        buildColorPicker('Texte', textColorCtrl),
                        const SizedBox(height: 8),
                      ],
                    ),
                  ),
                  const SizedBox(height: 8),
                  previewField('Phrase de présentation (sous le nom)', subtitleCtrl),
                  const SizedBox(height: 4),
                  Text('Vide = la description du salon.', style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
                  const SizedBox(height: 20),
                  // ---- Hero image ----
                  Text('Photo principale (facultatif)', style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textMuted)),
                  const SizedBox(height: 10),
                  if (heroImageUrl != null && heroImageUrl!.isNotEmpty) ...[
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: Image.network(
                        heroImageUrl!,
                        height: 130,
                        width: double.infinity,
                        fit: BoxFit.cover,
                        errorBuilder: (context2, error, stack) => const SizedBox.shrink(),
                      ),
                    ),
                    const SizedBox(height: 8),
                    Row(children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () async {
                            final picker = ImagePicker();
                            final file = await picker.pickImage(source: ImageSource.gallery, maxWidth: 1920, imageQuality: 85);
                            if (file == null) return;
                            final url = await ApiService.uploadHeroImage(File(file.path));
                            if (url != null) setSheetState(() => heroImageUrl = url);
                          },
                          icon: const Icon(Icons.photo_camera_outlined, size: 16),
                          label: Text('Changer', style: GoogleFonts.dmSans(fontSize: 13)),
                          style: OutlinedButton.styleFrom(foregroundColor: AppTheme.primary, side: BorderSide(color: AppTheme.primary)),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () async {
                            final ok = await ApiService.deleteHeroImage();
                            if (ok) setSheetState(() => heroImageUrl = null);
                          },
                          icon: const Icon(Icons.delete_outline, size: 16),
                          label: Text('Supprimer', style: GoogleFonts.dmSans(fontSize: 13)),
                          style: OutlinedButton.styleFrom(foregroundColor: AppTheme.error, side: BorderSide(color: AppTheme.error)),
                        ),
                      ),
                    ]),
                  ] else
                    SizedBox(
                      width: double.infinity,
                      child: OutlinedButton.icon(
                        onPressed: () async {
                          final picker = ImagePicker();
                          final file = await picker.pickImage(source: ImageSource.gallery, maxWidth: 1920, imageQuality: 85);
                          if (file == null) return;
                          final url = await ApiService.uploadHeroImage(File(file.path));
                          if (url != null) setSheetState(() => heroImageUrl = url);
                        },
                        icon: const Icon(Icons.add_photo_alternate_outlined, size: 18),
                        label: Text('Ajouter une photo du salon', style: GoogleFonts.dmSans(fontSize: 14)),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: AppTheme.primary,
                          side: BorderSide(color: AppTheme.primary.withAlpha(120)),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                      ),
                    ),
                  const SizedBox(height: 20),

                  Theme(
                    data: Theme.of(ctx).copyWith(dividerColor: Colors.transparent),
                    child: ExpansionTile(
                      tilePadding: EdgeInsets.zero,
                      title: Text('Options avancées', style: GoogleFonts.dmSans(fontSize: 15, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                      children: [
                        previewField('Titre en plus (facultatif)', titleCtrl),
                        const SizedBox(height: 16),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: Text('Chiffres clés (seulement s\'ils sont vrais)', style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                        ),
                        SwitchListTile(
                          title: Text('Ne pas afficher de chiffres', style: GoogleFonts.dmSans(color: AppTheme.textPrimary, fontSize: 14)),
                          value: hideStats,
                          activeThumbColor: Colors.white,
                          activeTrackColor: AppTheme.primary,
                          onChanged: (val) => setSheetState(() => hideStats = val),
                          contentPadding: EdgeInsets.zero,
                        ),
                        Row(children: [ Expanded(child: _buildSimpleTextField('Chiffre 1', stat1ValCtrl)), const SizedBox(width: 12), Expanded(child: _buildSimpleTextField('Texte 1', stat1LabCtrl)) ]),
                        const SizedBox(height: 12),
                        Row(children: [ Expanded(child: _buildSimpleTextField('Chiffre 2', stat2ValCtrl)), const SizedBox(width: 12), Expanded(child: _buildSimpleTextField('Texte 2', stat2LabCtrl)) ]),
                        const SizedBox(height: 12),
                        Row(children: [ Expanded(child: _buildSimpleTextField('Chiffre 3', stat3ValCtrl)), const SizedBox(width: 12), Expanded(child: _buildSimpleTextField('Texte 3', stat3LabCtrl)) ]),
                        const SizedBox(height: 12),
                      ],
                    ),
                  ),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton(
                      onPressed: () async {
                        // Capture context-bound objects before any await so we
                        // don't reference BuildContext across async gaps.
                        final messenger = ScaffoldMessenger.of(context);
                        final navigator = Navigator.of(ctx);
                        // Confirm before persisting so colours/names aren't
                        // changed by accident.
                        final confirmed = await showDialog<bool>(
                          context: ctx,
                          builder: (dCtx) => AlertDialog(
                            backgroundColor: AppTheme.bgCard,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                            title: Text('Enregistrer les modifications ?',
                                style: GoogleFonts.bricolageGrotesque(
                                    color: AppTheme.textPrimary, fontWeight: FontWeight.w700, fontSize: 18)),
                            content: Text(
                                'Le thème, la police et les textes seront appliqués à votre page publique.',
                                style: GoogleFonts.dmSans(color: AppTheme.textSecondary)),
                            actions: [
                              TextButton(
                                onPressed: () => Navigator.pop(dCtx, false),
                                child: Text('Annuler', style: GoogleFonts.dmSans(color: AppTheme.textMuted)),
                              ),
                              TextButton(
                                onPressed: () => Navigator.pop(dCtx, true),
                                child: Text('Enregistrer',
                                    style: GoogleFonts.dmSans(color: AppTheme.primary, fontWeight: FontWeight.w700)),
                              ),
                            ],
                          ),
                        );
                        if (confirmed != true) return;
                        navigator.pop();
                        setState(() => _loading = true);
                        final newBranding = {
                          ...branding,
                          // heroImageUrl tracks any upload/delete done in this sheet session.
                          // Must be included explicitly — the spread uses the snapshot taken
                          // at sheet-open time and would otherwise overwrite the new value.
                          'heroImage': heroImageUrl ?? '',
                          'heroTitle': titleCtrl.text.trim(),
                          'heroSubtitle': subtitleCtrl.text.trim(),
                          'primaryColor': primaryColorCtrl.text.trim(),
                          'accentColor': accentColorCtrl.text.trim(),
                          'backgroundColor': backgroundColorCtrl.text.trim(),
                          'textColor': textColorCtrl.text.trim(),
                          'heroStats': {
                            'stat1Value': stat1ValCtrl.text.trim(),
                            'stat1Label': stat1LabCtrl.text.trim(),
                            'stat2Value': stat2ValCtrl.text.trim(),
                            'stat2Label': stat2LabCtrl.text.trim(),
                            'stat3Value': stat3ValCtrl.text.trim(),
                            'stat3Label': stat3LabCtrl.text.trim(),
                            'hide': hideStats ||
                                (stat1ValCtrl.text.trim().isEmpty && stat2ValCtrl.text.trim().isEmpty && stat3ValCtrl.text.trim().isEmpty),
                          },
                          'style': siteStyle,
                          'font': siteFont,
                          // Thème gardé seulement si les couleurs n'ont pas été retouchées.
                          'theme': () {
                            final t = themes.where((x) => x['id'] == siteTheme).toList();
                            if (t.isEmpty) return '';
                            String n(Object? v) => (v ?? '').toString().trim().toLowerCase();
                            final same = n(t.first['primaryColor']) == n(primaryColorCtrl.text) &&
                                n(t.first['accentColor']) == n(accentColorCtrl.text) &&
                                n(t.first['backgroundColor']) == n(backgroundColorCtrl.text) &&
                                n(t.first['textColor']) == n(textColorCtrl.text);
                            return same ? siteTheme : '';
                          }(),
                        };
                        final success = await ApiService.updateBranding(newBranding);
                        if (success) {
                          // Apply new primary color immediately so the app theme
                          // updates in real-time without waiting for a reload.
                          final color = AppTheme.colorFromHex(primaryColorCtrl.text.trim());
                          if (color != null) AppTheme.primaryNotifier.value = color;

                          await _loadSalonData();
                          if (mounted) messenger.showSnackBar(const SnackBar(content: Text('Design mis à jour', style: TextStyle(color: Colors.white)), backgroundColor: AppTheme.success));
                        } else {
                          setState(() => _loading = false);
                          if (mounted) messenger.showSnackBar(const SnackBar(content: Text('Erreur de mise à jour', style: TextStyle(color: Colors.white)), backgroundColor: AppTheme.error));
                        }
                      },
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppTheme.primary,
                        padding: const EdgeInsets.symmetric(vertical: 16),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      child: Text('Enregistrer', style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.bgDark)),
                    ),
                  ),
                  const SizedBox(height: 24),
                ],
              ),
            ),
            ),
              ],
            ),
          ),
          );
        },
      ),
    );
  }

  /// Icon-based text field used for salon info and hours editing.
  Widget _buildTextField(TextEditingController ctrl, String label, IconData icon, {TextInputType? keyboardType}) {
    return TextField(
      controller: ctrl,
      keyboardType: keyboardType,
      style: GoogleFonts.dmSans(color: AppTheme.textPrimary),
      decoration: InputDecoration(
        labelText: label,
        labelStyle: GoogleFonts.dmSans(color: AppTheme.textMuted),
        prefixIcon: Icon(icon, color: AppTheme.textMuted, size: 20),
        filled: true,
        fillColor: AppTheme.bgDark,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: AppTheme.primary)),
      ),
    );
  }

  /// Label-above text field used for branding and testimonial sheets.
  Widget _buildSimpleTextField(String label, TextEditingController controller) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textMuted)),
        const SizedBox(height: 6),
        TextField(
          controller: controller,
          style: GoogleFonts.dmSans(color: AppTheme.textPrimary),
          decoration: InputDecoration(
            filled: true,
            fillColor: AppTheme.bgDark,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
            contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          ),
        ),
      ],
    );
  }

  Widget _buildTimeButton(BuildContext ctx, String label, String time, Function(String) onChanged) {
    return GestureDetector(
      onTap: () async {
        final parts = time.split(':');
        final initial = TimeOfDay(hour: int.tryParse(parts[0]) ?? 9, minute: int.tryParse(parts[1]) ?? 0);
        final picked = await showTimePicker(context: ctx, initialTime: initial);
        if (picked != null) {
          onChanged('${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}');
        }
      },
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
        decoration: BoxDecoration(color: AppTheme.bgCard, borderRadius: BorderRadius.circular(8), border: Border.all(color: AppTheme.primary.withAlpha(40))),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: GoogleFonts.dmSans(fontSize: 11, color: AppTheme.textMuted)),
            const SizedBox(height: 2),
            Text(time, style: GoogleFonts.outfit(fontSize: 15, fontWeight: FontWeight.w600, color: AppTheme.primary)),
          ],
        ),
      ),
    );
  }

  Widget _buildTestimonialsList() {
    final testimonials = _salon?['testimonials'] as List? ?? [];
    if (testimonials.isEmpty) {
      return _buildEmptyCard('Aucun avis', 'Ajoutez les témoignages de vos clients');
    }
    return Column(
      children: testimonials.map((t) => _buildTestimonialTile(t)).toList(),
    );
  }

  Widget _buildTestimonialTile(Map<String, dynamic> t) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgDark.withAlpha(50),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(t['name'] ?? '', style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
              Row(
                children: [
                  IconButton(
                    icon: Icon(Icons.edit_outlined, size: 18, color: AppTheme.primary),
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(),
                    onPressed: () => _showTestimonialSheet(t),
                  ),
                  const SizedBox(width: 8),
                  IconButton(
                    icon: const Icon(Icons.delete_outline, size: 18, color: AppTheme.error),
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(),
                    onPressed: () => _deleteTestimonial(t['_id']),
                  ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(t['role'] ?? 'Client', style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
          const SizedBox(height: 8),
          Text(t['text'] ?? '', style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textPrimary)),
          const SizedBox(height: 8),
          Row(
            children: List.generate(5, (i) => Icon(
              i < (t['stars'] ?? 5) ? Icons.star : Icons.star_border,
              color: Colors.amber, size: 16,
            )),
          ),
        ],
      ),
    );
  }

  void _showTestimonialSheet(Map<String, dynamic>? t) {
    final sub = _salon?['subscription'];
    final plan = sub?['plan'] ?? 'pro';
    if (plan == 'starter' || plan == 'fidelite') {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Le Pack Pro est requis pour personnaliser les témoignages.')));
      return;
    }

    final isEdit = t != null;
    final nameCtrl = TextEditingController(text: t?['name'] ?? '');
    final textCtrl = TextEditingController(text: t?['text'] ?? '');
    final roleCtrl = TextEditingController(text: t?['role'] ?? 'Client');
    int stars = t?['stars'] ?? 5;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setStateSheet) => Container(
            padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom, left: 24, right: 24, top: 24),
            decoration: const BoxDecoration(
              color: AppTheme.bgCard,
              borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
            ),
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(isEdit ? 'Modifier l\'avis' : 'Ajouter un avis', style: GoogleFonts.bricolageGrotesque(fontSize: 24, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                  const SizedBox(height: 20),
                  _buildSimpleTextField('Nom du client', nameCtrl),
                  const SizedBox(height: 16),
                  _buildSimpleTextField('Rôle / Description', roleCtrl),
                  const SizedBox(height: 16),
                  Text('Étoiles ($stars)', style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textMuted)),
                  Slider(
                    value: stars.toDouble(),
                    min: 1, max: 5, divisions: 4,
                    activeColor: Colors.amber,
                    onChanged: (v) => setStateSheet(() => stars = v.toInt()),
                  ),
                  const SizedBox(height: 16),
                  _buildSimpleTextField('Avis / Témoignage', textCtrl),
                  const SizedBox(height: 24),
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton(
                      onPressed: () async {
                        if (nameCtrl.text.isEmpty || textCtrl.text.isEmpty) return;
                        Navigator.pop(ctx);
                        setState(() => _loading = true);
                        final payload = {
                          'name': nameCtrl.text.trim(),
                          'text': textCtrl.text.trim(),
                          'role': roleCtrl.text.trim(),
                          'stars': stars,
                        };
                        final success = isEdit
                            ? await ApiService.updateTestimonial(t['_id'], payload)
                            : await ApiService.addTestimonial(payload);

                        if (success) {
                          await _loadSalonData();
                          if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Avis enregistré', style: TextStyle(color: Colors.white)), backgroundColor: AppTheme.success));
                        } else {
                          setState(() => _loading = false);
                          if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Erreur', style: TextStyle(color: Colors.white)), backgroundColor: AppTheme.error));
                        }
                      },
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppTheme.primary,
                        padding: const EdgeInsets.symmetric(vertical: 16),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      child: Text('Enregistrer', style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.bgDark)),
                    ),
                  ),
                  const SizedBox(height: 24),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  void _deleteTestimonial(String id) async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        title: const Text('Confirmer', style: TextStyle(color: AppTheme.textPrimary)),
        content: const Text('Supprimer cet avis ?', style: TextStyle(color: AppTheme.textMuted)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler', style: TextStyle(color: Colors.white70))),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.error),
            child: const Text('Supprimer', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
    if (confirm != true) return;

    setState(() => _loading = true);
    final success = await ApiService.deleteTestimonial(id);
    if (success) {
      await _loadSalonData();
    } else {
      setState(() => _loading = false);
    }
  }

  Widget _buildGalleryList() {
    final gallery = _salon?['gallery'] as List? ?? [];
    if (gallery.isEmpty) {
      return _buildEmptyCard('Aucune photo', 'Ajoutez des photos de vos réalisations');
    }
    return SizedBox(
      height: 140,
      child: ListView.builder(
        scrollDirection: Axis.horizontal,
        itemCount: gallery.length,
        itemBuilder: (ctx, i) => _buildGalleryTile(gallery[i]),
      ),
    );
  }

  Widget _buildGalleryTile(Map<String, dynamic> photo) {
    return Container(
      width: 140,
      margin: const EdgeInsets.only(right: 12),
      decoration: BoxDecoration(
        color: AppTheme.bgDark.withAlpha(50),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.white.withAlpha(10)),
        image: DecorationImage(
          image: NetworkImage(photo['url'] ?? ''),
          fit: BoxFit.cover,
        ),
      ),
      child: Stack(
        children: [
          Container(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(16),
              gradient: LinearGradient(
                colors: [Colors.transparent, Colors.black.withAlpha(180)],
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
              ),
            ),
          ),
          Positioned(
            top: 4, right: 4,
            child: IconButton(
              icon: const Icon(Icons.delete, color: Colors.white, size: 20),
              onPressed: () => _deleteGalleryPhoto(photo['_id']),
            ),
          ),
          if (photo['title'] != null && photo['title'].toString().isNotEmpty)
            Positioned(
              bottom: 12, left: 12, right: 12,
              child: Text(
                photo['title'],
                style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w600, color: Colors.white),
                maxLines: 1, overflow: TextOverflow.ellipsis,
              ),
            ),
        ],
      ),
    );
  }

  Future<void> _pickAndUploadPhoto() async {
    final sub = _salon?['subscription'];
    final plan = sub?['plan'] ?? 'pro';
    if (plan == 'starter' || plan == 'fidelite') {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Le Pack Pro est requis pour la galerie photo.')));
      return;
    }

    final picker = ImagePicker();
    final pickedFile = await picker.pickImage(source: ImageSource.gallery, maxWidth: 1080, maxHeight: 1080, imageQuality: 80);
    if (pickedFile == null) return;

    final titleCtrl = TextEditingController();
    if (!mounted) return;
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        title: const Text('Titre de la photo', style: TextStyle(color: AppTheme.textPrimary)),
        content: TextField(
          controller: titleCtrl,
          style: GoogleFonts.dmSans(color: AppTheme.textPrimary),
          decoration: InputDecoration(
            hintText: 'Ex: Taper Fade',
            hintStyle: TextStyle(color: AppTheme.textMuted),
            filled: true,
            fillColor: AppTheme.bgDark,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler', style: TextStyle(color: Colors.white70))),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary),
            child: const Text('Envoyer', style: TextStyle(color: AppTheme.bgDark)),
          ),
        ],
      ),
    );

    if (confirm != true) return;

    setState(() => _loading = true);
    final success = await ApiService.addGalleryPhoto(titleCtrl.text.trim(), File(pickedFile.path));
    if (success) {
      await _loadSalonData();
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Photo ajoutée', style: TextStyle(color: Colors.white)), backgroundColor: AppTheme.success));
    } else {
      setState(() => _loading = false);
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text("Erreur d'upload", style: TextStyle(color: Colors.white)), backgroundColor: AppTheme.error));
    }
  }

  void _deleteGalleryPhoto(String id) async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        title: const Text('Confirmer', style: TextStyle(color: AppTheme.textPrimary)),
        content: const Text('Supprimer cette photo ?', style: TextStyle(color: AppTheme.textMuted)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler', style: TextStyle(color: Colors.white70))),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.error),
            child: const Text('Supprimer', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
    if (confirm != true) return;

    setState(() => _loading = true);
    final success = await ApiService.deleteGalleryPhoto(id);
    if (success) {
      await _loadSalonData();
    } else {
      setState(() => _loading = false);
    }
  }
}
