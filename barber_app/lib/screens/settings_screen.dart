import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_colorpicker/flutter_colorpicker.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';
import '../theme/app_text.dart';
import '../theme/app_theme.dart';
import '../services/api_service.dart';
import 'login_screen.dart';
import 'admin_salons_screen.dart';
import 'employees_screen.dart';
import 'services_screen.dart';
import 'blocks_screen.dart';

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
  }

  void _requestAccountDeletion() {
    showDialog(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
        title: Text('Supprimer votre compte ?', style: AppText.heading),
        content: Text(
          'Votre demande sera traitée sous 30 jours et vous recevrez une confirmation par e-mail. '
          'Pour un compte propriétaire, le salon, ses rendez-vous et ses clients seront supprimés '
          'et l\'abonnement résilié. Vous serez déconnecté.',
          style: AppText.body.copyWith(color: AppTheme.textSecondary),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogCtx),
            child: Text('Annuler', style: AppText.body.copyWith(color: AppTheme.textSecondary)),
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
            child: Text('Supprimer', style: AppText.body.copyWith(color: AppTheme.error, fontWeight: FontWeight.w600)),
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
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
        title: Text('Se déconnecter ?', style: AppText.heading),
        content: Text('Voulez-vous vraiment vous déconnecter ?', style: AppText.body.copyWith(color: AppTheme.textSecondary)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text('Annuler', style: AppText.body.copyWith(color: AppTheme.textSecondary)),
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
            child: Text('Déconnexion', style: AppText.body.copyWith(color: AppTheme.error, fontWeight: FontWeight.w600)),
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
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.rLg))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom, left: 20, right: 20, top: 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // drag handle
              Center(child: Container(width: 36, height: 4, decoration: BoxDecoration(color: AppTheme.borderDark, borderRadius: BorderRadius.circular(2)))),
              const SizedBox(height: 16),
              Text('Informations du salon', style: AppText.heading.copyWith(fontWeight: FontWeight.w700)),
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
                      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Informations mises à jour')));
                    } else {
                      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Erreur lors de la sauvegarde')));
                    }
                  },
                  style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary, foregroundColor: AppTheme.onPrimary, padding: const EdgeInsets.symmetric(vertical: 16)),
                  child: saving ? SizedBox(width: 20, height: 20, child: CircularProgressIndicator(color: AppTheme.onPrimary, strokeWidth: 2)) : const Text('Sauvegarder'),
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
      };
    }

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.rLg))),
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
                      Center(child: Container(width: 36, height: 4, decoration: BoxDecoration(color: AppTheme.borderDark, borderRadius: BorderRadius.circular(2)))),
                      const SizedBox(height: 16),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Flexible(
                            child: Text('Horaires d\'ouverture',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: AppText.heading),
                          ),
                          const SizedBox(width: 8),
                          ElevatedButton(
                            onPressed: saving ? null : () async {
                              setModalState(() => saving = true);
                              final ok = await ApiService.updateMySalon({'hours': hours});
                              if (ctx.mounted) Navigator.pop(ctx);
                              if (ok) {
                                _loadSalonData();
                                if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Horaires mis à jour')));
                              }
                            },
                            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary, foregroundColor: AppTheme.onPrimary, minimumSize: const Size(0, 40), padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8)),
                            child: saving ? SizedBox(width: 16, height: 16, child: CircularProgressIndicator(color: AppTheme.onPrimary, strokeWidth: 2)) : const Text('Sauvegarder'),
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
                        decoration: BoxDecoration(color: AppTheme.bgCard, border: Border.all(color: AppTheme.border), borderRadius: BorderRadius.circular(AppTheme.rMd)),
                        child: Column(
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(day[0].toUpperCase() + day.substring(1), style: AppText.body.copyWith(fontWeight: FontWeight.w600)),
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
                          Expanded(
                            child: Text(
                              'Mon Salon',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: AppText.display,
                            ),
                          ),
                          GestureDetector(
                            onTap: _logout,
                            child: Container(
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: AppTheme.bgCard,
                                borderRadius: BorderRadius.circular(AppTheme.rSm),
                                border: Border.all(color: AppTheme.border),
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
                          Flexible(child: Text('Informations du salon', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading)),
                          IconButton(
                            icon: const Icon(Icons.edit_outlined, color: AppTheme.textSecondary, size: 20),
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(),
                            onPressed: _editSalonInfo,
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      _buildInfoTile(Icons.storefront_outlined, 'Nom', _salon?['name'] ?? '—'),
                      _buildInfoTile(Icons.location_on_outlined, 'Adresse', _salon?['address'] ?? '—'),
                      _buildInfoTile(Icons.phone_outlined, 'Téléphone', _salon?['phone'] ?? '—'),
                      _buildInfoTile(Icons.mail_outline_rounded, 'Email', _salon?['email'] ?? '—'),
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

                      // Branding
                      _buildSectionTitle('Personnalisation'),
                      const SizedBox(height: 12),
                      _buildBrandingCard(),
                      const SizedBox(height: 24),

                      // Employees
                      _buildNavCard(
                        icon: Icons.people_outline_rounded,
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
                      _buildNavCard(
                        icon: Icons.spa_outlined,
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
                        icon: Icons.event_busy_outlined,
                        title: 'Créneaux bloqués',
                        subtitle: 'Gérez les indisponibilités',
                        onTap: () {
                          Navigator.push(context,
                              MaterialPageRoute(builder: (_) => const BlocksScreen()));
                        },
                      ),
                      const SizedBox(height: 24),

                      // Gallery
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Flexible(
                            child: Text(
                              'Galerie Photos',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: AppText.heading,
                            ),
                          ),
                          IconButton(
                            icon: const Icon(Icons.add_photo_alternate_outlined, color: AppTheme.textPrimary),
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
                          Flexible(
                            child: Text(
                              'Avis & Témoignages',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: AppText.heading,
                            ),
                          ),
                          IconButton(
                            icon: const Icon(Icons.add_rounded, color: AppTheme.textPrimary),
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
                          Flexible(child: Text('Horaires d\'ouverture', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading)),
                          IconButton(
                            icon: const Icon(Icons.edit_outlined, color: AppTheme.textSecondary, size: 20),
                            padding: EdgeInsets.zero,
                            constraints: const BoxConstraints(),
                            onPressed: _editHours,
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      _buildScheduleCard(),
                      const SizedBox(height: 24),

                      // Preferences
                      _buildSectionTitle('Préférences'),
                      const SizedBox(height: 12),
                      _buildSwitchTile(
                        Icons.notifications_none_rounded, 'Notifications',
                        'Recevoir les notifications de nouveaux RDV',
                        _notifications, (v) => setState(() => _notifications = v),
                      ),
                      _buildSwitchTile(
                        Icons.check_circle_outline_rounded, 'Confirmation auto',
                        'Confirmer automatiquement les réservations',
                        _autoConfirm, (v) => setState(() => _autoConfirm = v),
                      ),
                      const SizedBox(height: 24),

                      // Account deletion (App Store guideline 5.1.1(v)) — jamais en mode admin
                      if (!ApiService.isAdminSession) Center(
                        child: TextButton(
                          onPressed: _requestAccountDeletion,
                          child: Text('Supprimer mon compte',
                              style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.error)),
                        ),
                      ),
                      const SizedBox(height: 8),

                      // Version
                      Center(
                        child: Text(
                          'Kreno v1.0.0\nPlateforme SaaS pour professionnels',
                          textAlign: TextAlign.center,
                          style: AppText.caption.copyWith(height: 1.6),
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
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: Row(
        children: [
          Container(
            width: 56, height: 56,
            decoration: BoxDecoration(
              color: AppTheme.bgSurface,
              borderRadius: BorderRadius.circular(AppTheme.rMd),
            ),
            child: Center(
              child: Text(
                ownerName.isNotEmpty ? ownerName[0].toUpperCase() : '?',
                style: AppText.title.copyWith(color: AppTheme.textSecondary),
              ),
            ),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(ownerName, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading),
                const SizedBox(height: 4),
                Text(salonName, style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textSecondary)),
                const SizedBox(height: 4),
                Row(
                  children: [
                    const Icon(Icons.star_rounded, color: AppTheme.warning, size: 16),
                    const SizedBox(width: 4),
                    Text('$rating ($reviews avis)', style: AppText.num(AppText.caption).copyWith(fontWeight: FontWeight.w500, color: AppTheme.textSecondary)),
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
          borderRadius: BorderRadius.circular(AppTheme.rMd),
          border: Border.all(color: AppTheme.border),
        ),
        child: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: AppTheme.bgSurface,
                borderRadius: BorderRadius.circular(AppTheme.rSm),
              ),
              child: const Icon(Icons.language_rounded, color: AppTheme.textSecondary, size: 22),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '/s/$slug',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppText.body.copyWith(fontWeight: FontWeight.w600, decoration: TextDecoration.underline, decorationColor: AppTheme.textSecondary),
                  ),
                  const SizedBox(height: 2),
                  Text('Site de réservation de vos clients', style: AppText.caption),
                ],
              ),
            ),
            const Icon(Icons.open_in_new_rounded, color: AppTheme.textMuted, size: 18),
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
        borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: Column(
        children: [
          Text(title, style: AppText.body.copyWith(color: AppTheme.textSecondary)),
          const SizedBox(height: 4),
          Text(subtitle, style: AppText.caption),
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
          borderRadius: BorderRadius.circular(AppTheme.rMd),
          border: Border.all(color: AppTheme.border),
        ),
        child: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: AppTheme.bgSurface,
                borderRadius: BorderRadius.circular(AppTheme.rSm),
              ),
              child: Icon(icon, color: AppTheme.textSecondary, size: 22),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: AppText.body.copyWith(fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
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
    return Text(title, style: AppText.heading);
  }

  Widget _buildInfoTile(IconData icon, String label, String value) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTheme.bgCard, borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: Row(
        children: [
          Icon(icon, color: AppTheme.textMuted, size: 20),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: AppText.caption),
                const SizedBox(height: 2),
                Text(value, style: AppText.body.copyWith(fontWeight: FontWeight.w500)),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildScheduleCard() {
    final hours = _salon?['hours'] as Map<String, dynamic>? ?? {};
    final days = {'lundi': 'Lundi', 'mardi': 'Mardi', 'mercredi': 'Mercredi', 'jeudi': 'Jeudi', 'vendredi': 'Vendredi', 'samedi': 'Samedi', 'dimanche': 'Dimanche'};

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard, borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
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
            timeStr = '$openTime - $closeTime';
          }
          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Flexible(child: Text(entry.value, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.body.copyWith(color: isClosed ? AppTheme.textMuted : AppTheme.textPrimary))),
                const SizedBox(width: 8),
                Text(timeStr, maxLines: 1, style: AppText.num(AppText.body).copyWith(fontWeight: FontWeight.w500, color: isClosed ? AppTheme.textMuted : AppTheme.textPrimary)),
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
        color: AppTheme.bgCard, borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: Row(
        children: [
          Icon(icon, color: AppTheme.textMuted, size: 20),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: AppText.body.copyWith(fontWeight: FontWeight.w500)),
                Text(subtitle, style: AppText.caption),
              ],
            ),
          ),
          Switch(
            value: value, onChanged: onChanged,
            activeThumbColor: AppTheme.onPrimary,
            activeTrackColor: AppTheme.primary,
          ),
        ],
      ),
    );
  }

  Widget _buildSubscriptionCard() {
    final sub = _salon?['subscription'];
    final plan = sub?['plan'] ?? 'pro';
    final status = sub?['status'] ?? 'active';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Flexible(child: Text('Plan professionnel', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.body.copyWith(color: AppTheme.textMuted))),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  color: AppTheme.success.withAlpha(14),
                  borderRadius: BorderRadius.circular(AppTheme.rSm),
                ),
                child: Text(status.toString().toUpperCase(), maxLines: 1, style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: AppTheme.success)),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            'Pack ${plan.toString().toUpperCase()}',
            style: AppText.title,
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
        borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!configured) ...[
            Text('Envoi SMS bientôt disponible',
                style: AppText.body.copyWith(color: AppTheme.textMuted)),
          ] else ...[
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Flexible(
                  child: Text('Crédits disponibles',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppText.body.copyWith(color: AppTheme.textMuted)),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: creditColor.withAlpha(14),
                    borderRadius: BorderRadius.circular(AppTheme.rSm),
                  ),
                  child: Text('$credits SMS',
                      maxLines: 1,
                      style: AppText.num(AppText.body).copyWith(fontWeight: FontWeight.w700, color: creditColor)),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              plan == 'starter'
                  ? 'Plan Essentiel — aucun SMS inclus, rechargez à la demande.'
                  : plan == 'premium'
                      ? 'Inclus dans votre plan : 400 SMS par mois.'
                      : 'Inclus dans votre plan : 200 SMS par mois.',
              style: AppText.caption,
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
              style: AppText.label.copyWith(fontWeight: FontWeight.w400)),
        ),
        Switch(
          value: value,
          onChanged: onChanged,
          activeThumbColor: AppTheme.onPrimary,
          activeTrackColor: AppTheme.primary,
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

  Widget _buildBrandingCard() {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: AppTheme.bgSurface, borderRadius: BorderRadius.circular(AppTheme.rSm)),
                child: const Icon(Icons.palette_outlined, color: AppTheme.textSecondary, size: 22),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Couleurs et Textes', style: AppText.body.copyWith(fontWeight: FontWeight.w600)),
                    Text('Personnalisez votre site public', style: AppText.caption),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          ElevatedButton(
            onPressed: _showBrandingBottomSheet,
            style: ElevatedButton.styleFrom(
              backgroundColor: AppTheme.bgCard,
              foregroundColor: AppTheme.textPrimary,
              elevation: 0,
              side: const BorderSide(color: AppTheme.border),
              padding: const EdgeInsets.symmetric(vertical: 12),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
            ),
            child: const Text('Modifier le design'),
          ),
        ],
      ),
    );
  }

  void _showBrandingBottomSheet() {
    final branding = _salon?['branding'] as Map<String, dynamic>? ?? {};
    final titleCtrl = TextEditingController(text: branding['heroTitle'] ?? '');
    final subtitleCtrl = TextEditingController(text: branding['heroSubtitle'] ?? '');
    final primaryColorCtrl = TextEditingController(text: branding['primaryColor'] ?? '#6366F1');
    final accentColorCtrl = TextEditingController(text: branding['accentColor'] ?? '#818CF8');
    final backgroundColorCtrl = TextEditingController(text: branding['backgroundColor'] ?? '#0A0A0F');
    final textColorCtrl = TextEditingController(text: branding['textColor'] ?? '#F5F0E8');
    String? heroImageUrl = branding['heroImage'] as String?;

    final heroStats = branding['heroStats'] as Map<String, dynamic>? ?? {};
    final stat1ValCtrl = TextEditingController(text: heroStats['stat1Value']?.toString() ?? '2500+');
    final stat1LabCtrl = TextEditingController(text: heroStats['stat1Label']?.toString() ?? 'Clients satisfaits');
    final stat2ValCtrl = TextEditingController(text: heroStats['stat2Value']?.toString() ?? '8+');
    final stat2LabCtrl = TextEditingController(text: heroStats['stat2Label']?.toString() ?? "Années d'expérience");
    final stat3ValCtrl = TextEditingController(text: heroStats['stat3Value']?.toString() ?? '15+');
    final stat3LabCtrl = TextEditingController(text: heroStats['stat3Label']?.toString() ?? 'Services uniques');
    bool hideStats = heroStats['hide'] == true;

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

          const colorThemes = [
            // Sombres
            {'name': 'Ardoise',  'primary': '#6366F1', 'accent': '#818CF8', 'bg': '#0A0A0F', 'text': '#F5F0E8'},
            {'name': 'Or & Noir','primary': '#C9A227', 'accent': '#E6C757', 'bg': '#121212', 'text': '#F5F0E8'},
            {'name': 'Océan',    'primary': '#2563EB', 'accent': '#38BDF8', 'bg': '#0B1220', 'text': '#E8EEF7'},
            {'name': 'Émeraude', 'primary': '#10B981', 'accent': '#34D399', 'bg': '#0C1512', 'text': '#E8F2EC'},
            {'name': 'Bordeaux', 'primary': '#9B1C31', 'accent': '#C84B5A', 'bg': '#1A0F12', 'text': '#F3E9E0'},
            // Clairs
            {'name': 'Rosé',     'primary': '#E11D6B', 'accent': '#F472B6', 'bg': '#FFF7FA', 'text': '#2B2B2B'},
            {'name': 'Sable',    'primary': '#C2680C', 'accent': '#F59E0B', 'bg': '#FFFAF3', 'text': '#3A2A18'},
            {'name': 'Menthe',   'primary': '#0E9F6E', 'accent': '#34D399', 'bg': '#F1FBF6', 'text': '#14342A'},
            {'name': 'Lavande',  'primary': '#7C3AED', 'accent': '#A78BFA', 'bg': '#F8F5FF', 'text': '#2E1A47'},
            {'name': 'Ciel',     'primary': '#2563EB', 'accent': '#60A5FA', 'bg': '#F1F7FF', 'text': '#16314F'},
          ];

          Widget buildThemeSelector() {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Thèmes prédéfinis',
                    style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: colorThemes.map((t) {
                    final isActive =
                        primaryColorCtrl.text.trim().toLowerCase() == t['primary']!.toLowerCase() &&
                        accentColorCtrl.text.trim().toLowerCase() == t['accent']!.toLowerCase() &&
                        backgroundColorCtrl.text.trim().toLowerCase() == t['bg']!.toLowerCase() &&
                        textColorCtrl.text.trim().toLowerCase() == t['text']!.toLowerCase();
                    return GestureDetector(
                      onTap: () => setSheetState(() {
                        primaryColorCtrl.text = t['primary']!;
                        accentColorCtrl.text = t['accent']!;
                        backgroundColorCtrl.text = t['bg']!;
                        textColorCtrl.text = t['text']!;
                      }),
                      child: Container(
                        width: 76,
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        decoration: BoxDecoration(
                          color: AppTheme.bgCard,
                          borderRadius: BorderRadius.circular(AppTheme.rMd),
                          border: Border.all(
                            color: isActive ? AppTheme.textPrimary : AppTheme.border,
                            width: isActive ? 2 : 1,
                          ),
                        ),
                        child: Column(
                          children: [
                            // Two flat swatches (primary | accent) — preview of
                            // the public site colours, not app decoration.
                            ClipRRect(
                              borderRadius: BorderRadius.circular(AppTheme.rSm),
                              child: SizedBox(
                                width: 40, height: 24,
                                child: Row(children: [
                                  Expanded(child: ColoredBox(color: hexToColor(t['primary']!))),
                                  Expanded(child: ColoredBox(color: hexToColor(t['accent']!))),
                                ]),
                              ),
                            ),
                            const SizedBox(height: 6),
                            Text(t['name']!,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: AppText.caption.copyWith(color: AppTheme.textPrimary)),
                          ],
                        ),
                      ),
                    );
                  }).toList(),
                ),
              ],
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
                    Text(label, style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
                    const SizedBox(width: 8),
                    Container(
                      width: 16, height: 16,
                      decoration: BoxDecoration(
                        color: hexToColor(ctrl.text),
                        shape: BoxShape.circle,
                        border: Border.all(color: AppTheme.border),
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
                            color: isSelected ? AppTheme.textPrimary : AppTheme.border,
                            width: isSelected ? 2.5 : 1,
                          ),
                        ),
                        child: isSelected
                            ? Icon(Icons.check_rounded, color: AppTheme.onColor(color), size: 16)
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
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
                            title: Text(
                              'Couleur personnalisée',
                              style: AppText.heading.copyWith(fontWeight: FontWeight.w700),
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
                                  style: AppText.body.copyWith(color: AppTheme.accentText, fontWeight: FontWeight.w600),
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                    icon: const Icon(Icons.colorize_rounded, size: 16),
                    label: Text('Couleur personnalisée', style: AppText.label),
                    style: TextButton.styleFrom(
                      foregroundColor: AppTheme.textPrimary,
                      padding: EdgeInsets.zero,
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: ctrl,
                  onChanged: (_) => setSheetState(() {}),
                  style: AppText.body,
                  decoration: InputDecoration(
                    hintText: '#6366F1',
                    hintStyle: AppText.body.copyWith(color: AppTheme.textSecondary),
                    filled: true,
                    fillColor: AppTheme.bgCard,
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
                    enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
                    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                    prefixIcon: Padding(
                      padding: const EdgeInsets.all(11),
                      child: Container(
                        width: 18, height: 18,
                        decoration: BoxDecoration(
                          color: hexToColor(ctrl.text),
                          shape: BoxShape.circle,
                          border: Border.all(color: AppTheme.border),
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
                Text(label, style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
                const SizedBox(height: 6),
                TextField(
                  controller: controller,
                  onChanged: (_) => setSheetState(() {}),
                  style: AppText.body,
                  decoration: InputDecoration(
                    filled: true,
                    fillColor: AppTheme.bgCard,
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
                    enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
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
          final previewTitle = titleCtrl.text.trim().isEmpty ? 'Mon salon' : titleCtrl.text.trim();
          final previewSubtitle = subtitleCtrl.text.trim().isEmpty ? 'Votre salon premium' : subtitleCtrl.text.trim();
          final previewCard = Container(
            width: double.infinity,
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: bgColor,
              borderRadius: BorderRadius.circular(AppTheme.rMd),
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
                        borderRadius: BorderRadius.circular(AppTheme.rSm),
                        border: Border.all(color: accentColor.withAlpha(120)),
                      ),
                      child: Text(
                        'Aperçu live',
                        style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: accentColor),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Text(
                  previewTitle,
                  style: AppText.heading.copyWith(fontWeight: FontWeight.w700, color: textColor),
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 4),
                Text(
                  previewSubtitle,
                  style: AppText.caption.copyWith(color: textColor.withAlpha(180)),
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                      decoration: BoxDecoration(
                        color: primaryColor,
                        borderRadius: BorderRadius.circular(AppTheme.rSm),
                      ),
                      child: Text(
                        'Réserver',
                        style: AppText.label.copyWith(fontWeight: FontWeight.w600, color: AppTheme.onColor(primaryColor)),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Icon(Icons.star_rounded, color: accentColor, size: 16),
                    const SizedBox(width: 2),
                    Text(
                      '4.9',
                      style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: accentColor),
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
              borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.rLg)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Flexible(
                      child: Text('Personnalisation',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppText.title),
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(ctx),
                      icon: const Icon(Icons.close_rounded, color: AppTheme.textSecondary),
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
                  previewField('Titre principal', titleCtrl),
                  const SizedBox(height: 16),
                  previewField('Sous-titre', subtitleCtrl),
                  const SizedBox(height: 20),

                  // ---- Hero image ----
                  Text('Photo du hero', style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
                  const SizedBox(height: 10),
                  if (heroImageUrl != null && heroImageUrl!.isNotEmpty) ...[
                    ClipRRect(
                      borderRadius: BorderRadius.circular(AppTheme.rMd),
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
                          label: const Text('Changer'),
                          style: OutlinedButton.styleFrom(foregroundColor: AppTheme.textPrimary, side: const BorderSide(color: AppTheme.border)),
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
                          label: const Text('Supprimer'),
                          style: OutlinedButton.styleFrom(foregroundColor: AppTheme.error, side: const BorderSide(color: AppTheme.border)),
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
                        label: const Text('Ajouter une photo du hero'),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: AppTheme.textPrimary,
                          side: const BorderSide(color: AppTheme.border),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
                        ),
                      ),
                    ),
                  const SizedBox(height: 20),

                  buildThemeSelector(),
                  const SizedBox(height: 16),
                  buildColorPicker('Couleur Primaire', primaryColorCtrl),
                  const SizedBox(height: 16),
                  buildColorPicker('Couleur Accent', accentColorCtrl),
                  const SizedBox(height: 16),
                  buildColorPicker('Couleur de fond', backgroundColorCtrl),
                  const SizedBox(height: 16),
                  buildColorPicker('Couleur de texte', textColorCtrl),
                  const SizedBox(height: 24),
                  Text("Statistiques d'accroche (Hero)", style: AppText.heading),
                  const SizedBox(height: 12),
                  SwitchListTile(
                    title: Text('Masquer ces statistiques', style: AppText.body),
                    value: hideStats,
                    activeThumbColor: AppTheme.onPrimary,
                    activeTrackColor: AppTheme.primary,
                    onChanged: (val) => setSheetState(() => hideStats = val),
                    contentPadding: EdgeInsets.zero,
                  ),
                  const SizedBox(height: 12),
                  Row(children: [ Expanded(child: _buildSimpleTextField('Valeur 1', stat1ValCtrl)), const SizedBox(width: 12), Expanded(child: _buildSimpleTextField('Texte 1', stat1LabCtrl)) ]),
                  const SizedBox(height: 12),
                  Row(children: [ Expanded(child: _buildSimpleTextField('Valeur 2', stat2ValCtrl)), const SizedBox(width: 12), Expanded(child: _buildSimpleTextField('Texte 2', stat2LabCtrl)) ]),
                  const SizedBox(height: 12),
                  Row(children: [ Expanded(child: _buildSimpleTextField('Valeur 3', stat3ValCtrl)), const SizedBox(width: 12), Expanded(child: _buildSimpleTextField('Texte 3', stat3LabCtrl)) ]),
                  const SizedBox(height: 24),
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
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
                            title: Text('Enregistrer les modifications ?',
                                style: AppText.heading.copyWith(fontWeight: FontWeight.w700)),
                            content: Text(
                                'Les nouvelles couleurs, textes et statistiques seront appliqués à votre page publique.',
                                style: AppText.body.copyWith(color: AppTheme.textSecondary)),
                            actions: [
                              TextButton(
                                onPressed: () => Navigator.pop(dCtx, false),
                                child: Text('Annuler', style: AppText.body.copyWith(color: AppTheme.textSecondary)),
                              ),
                              TextButton(
                                onPressed: () => Navigator.pop(dCtx, true),
                                child: Text('Enregistrer',
                                    style: AppText.body.copyWith(color: AppTheme.accentText, fontWeight: FontWeight.w600)),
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
                            'stat1Value': stat1ValCtrl.text.trim().isNotEmpty ? stat1ValCtrl.text.trim() : '2500+',
                            'stat1Label': stat1LabCtrl.text.trim().isNotEmpty ? stat1LabCtrl.text.trim() : 'Clients satisfaits',
                            'stat2Value': stat2ValCtrl.text.trim().isNotEmpty ? stat2ValCtrl.text.trim() : '8+',
                            'stat2Label': stat2LabCtrl.text.trim().isNotEmpty ? stat2LabCtrl.text.trim() : "Années d'expérience",
                            'stat3Value': stat3ValCtrl.text.trim().isNotEmpty ? stat3ValCtrl.text.trim() : '15+',
                            'stat3Label': stat3LabCtrl.text.trim().isNotEmpty ? stat3LabCtrl.text.trim() : 'Services uniques',
                            'hide': hideStats,
                          }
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
                        foregroundColor: AppTheme.onPrimary,
                        padding: const EdgeInsets.symmetric(vertical: 16),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
                      ),
                      child: const Text('Enregistrer'),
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
      style: AppText.body,
      decoration: InputDecoration(
        labelText: label,
        labelStyle: AppText.body.copyWith(color: AppTheme.textSecondary),
        prefixIcon: Icon(icon, color: AppTheme.textMuted, size: 20),
        filled: true,
        fillColor: AppTheme.bgCard,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: BorderSide(color: AppTheme.primary)),
      ),
    );
  }

  /// Label-above text field used for branding and testimonial sheets.
  Widget _buildSimpleTextField(String label, TextEditingController controller) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
        const SizedBox(height: 6),
        TextField(
          controller: controller,
          style: AppText.body,
          decoration: InputDecoration(
            filled: true,
            fillColor: AppTheme.bgCard,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
            enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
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
        decoration: BoxDecoration(color: AppTheme.bgCard, borderRadius: BorderRadius.circular(AppTheme.rSm), border: Border.all(color: AppTheme.border)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: AppText.caption),
            const SizedBox(height: 2),
            Text(time, maxLines: 1, style: AppText.num(AppText.body).copyWith(fontWeight: FontWeight.w600)),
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
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Flexible(child: Text(t['name'] ?? '', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading)),
              Row(
                children: [
                  IconButton(
                    icon: const Icon(Icons.edit_outlined, size: 18, color: AppTheme.textSecondary),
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
          Text(t['role'] ?? 'Client', style: AppText.caption),
          const SizedBox(height: 8),
          Text(t['text'] ?? '', style: AppText.body),
          const SizedBox(height: 8),
          Row(
            children: List.generate(5, (i) => Icon(
              i < (t['stars'] ?? 5) ? Icons.star_rounded : Icons.star_outline_rounded,
              color: AppTheme.warning, size: 16,
            )),
          ),
        ],
      ),
    );
  }

  void _showTestimonialSheet(Map<String, dynamic>? t) {
    final sub = _salon?['subscription'];
    final plan = sub?['plan'] ?? 'pro';
    if (plan == 'starter') {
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
              borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.rLg)),
            ),
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(isEdit ? 'Modifier l\'avis' : 'Ajouter un avis', style: AppText.title),
                  const SizedBox(height: 20),
                  _buildSimpleTextField('Nom du client', nameCtrl),
                  const SizedBox(height: 16),
                  _buildSimpleTextField('Rôle / Description', roleCtrl),
                  const SizedBox(height: 16),
                  Text('Étoiles ($stars)', style: AppText.label.copyWith(fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
                  Slider(
                    value: stars.toDouble(),
                    min: 1, max: 5, divisions: 4,
                    activeColor: AppTheme.primary,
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
                        foregroundColor: AppTheme.onPrimary,
                        padding: const EdgeInsets.symmetric(vertical: 16),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
                      ),
                      child: const Text('Enregistrer'),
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
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
        title: Text('Confirmer', style: AppText.heading),
        content: Text('Supprimer cet avis ?', style: AppText.body.copyWith(color: AppTheme.textSecondary)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text('Annuler', style: AppText.body.copyWith(color: AppTheme.textSecondary))),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.error, foregroundColor: Colors.white),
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
        color: AppTheme.bgSurface,
        borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
        image: DecorationImage(
          image: NetworkImage(photo['url'] ?? ''),
          fit: BoxFit.cover,
        ),
      ),
      child: Stack(
        children: [
          // Flat dark veil so the white delete icon and title stay readable
          // on any photo (replaces the former gradient).
          Container(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(AppTheme.rMd),
              color: Colors.black.withAlpha(70),
            ),
          ),
          Positioned(
            top: 4, right: 4,
            child: IconButton(
              icon: const Icon(Icons.delete_outline_rounded, color: Colors.white, size: 20),
              onPressed: () => _deleteGalleryPhoto(photo['_id']),
            ),
          ),
          if (photo['title'] != null && photo['title'].toString().isNotEmpty)
            Positioned(
              bottom: 12, left: 12, right: 12,
              child: Text(
                photo['title'],
                style: AppText.label.copyWith(fontWeight: FontWeight.w600, color: Colors.white),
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
    if (plan == 'starter') {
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
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
        title: Text('Titre de la photo', style: AppText.heading),
        content: TextField(
          controller: titleCtrl,
          style: AppText.body,
          decoration: InputDecoration(
            hintText: 'Ex: Taper Fade',
            hintStyle: AppText.body.copyWith(color: AppTheme.textMuted),
            filled: true,
            fillColor: AppTheme.bgCard,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
            enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppTheme.rMd), borderSide: const BorderSide(color: AppTheme.border)),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text('Annuler', style: AppText.body.copyWith(color: AppTheme.textSecondary))),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.primary, foregroundColor: AppTheme.onPrimary),
            child: const Text('Envoyer'),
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
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rMd)),
        title: Text('Confirmer', style: AppText.heading),
        content: Text('Supprimer cette photo ?', style: AppText.body.copyWith(color: AppTheme.textSecondary)),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text('Annuler', style: AppText.body.copyWith(color: AppTheme.textSecondary))),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.error, foregroundColor: Colors.white),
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
