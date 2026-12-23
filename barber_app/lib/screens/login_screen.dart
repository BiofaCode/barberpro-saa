import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../theme/app_theme.dart';
import '../services/api_service.dart';
import 'home_screen.dart';
import 'admin_salons_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> with SingleTickerProviderStateMixin {
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  bool _loading = false;
  bool _obscurePassword = true;
  String? _error;
  late AnimationController _animController;
  late Animation<double> _fadeAnim;

  @override
  void initState() {
    super.initState();
    _animController = AnimationController(vsync: this, duration: const Duration(milliseconds: 800));
    _fadeAnim = CurvedAnimation(parent: _animController, curve: Curves.easeOut);
    _animController.forward();
  }

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    _animController.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    final email = _emailController.text.trim();
    final password = _passwordController.text.trim();

    if (email.isEmpty || password.isEmpty) {
      setState(() { _error = 'Veuillez remplir tous les champs'; });
      return;
    }

    setState(() { _loading = true; _error = null; });

    final success = await ApiService.login(email, password);

    if (mounted) {
      setState(() => _loading = false);
      if (success) {
        Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const HomeScreen()));
      } else {
        setState(() => _error = 'Email ou mot de passe incorrect');
      }
    }
  }

  void _showForgotPassword() {
    final ctrl = TextEditingController();
    bool sending = false;
    String? msg;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.radiusSheet)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Padding(
          padding: EdgeInsets.only(
            left: 24, right: 24, top: 24,
            bottom: MediaQuery.of(ctx).viewInsets.bottom + 32,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 40, height: 4,
                  decoration: BoxDecoration(
                    color: AppTheme.borderDark,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 20),
              Text('Mot de passe oublié',
                style: AppTheme.display(
                  fontSize: 22, fontWeight: FontWeight.w700,
                  color: AppTheme.textPrimary,
                )),
              const SizedBox(height: 8),
              Text(
                'Entrez votre email. Si un compte existe, vous recevrez un lien de réinitialisation valable 1 heure.',
                style: AppTheme.body(fontSize: 13, color: AppTheme.textMuted, height: 1.5),
              ),
              const SizedBox(height: 20),
              if (msg != null)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(bottom: 16),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: AppTheme.bgSurface,
                    borderRadius: BorderRadius.circular(AppTheme.radius),
                    border: Border.all(color: AppTheme.borderDark),
                  ),
                  child: Text(msg!, style: AppTheme.body(fontSize: 13, color: AppTheme.primaryText)),
                ),
              TextField(
                controller: ctrl,
                keyboardType: TextInputType.emailAddress,
                autofocus: true,
                style: AppTheme.body(color: AppTheme.textPrimary),
                decoration: InputDecoration(
                  hintText: 'votre@email.com',
                  hintStyle: AppTheme.body(color: AppTheme.textMuted),
                  prefixIcon: const Icon(Icons.email_outlined, color: AppTheme.textMuted, size: 20),
                ),
              ),
              const SizedBox(height: 16),
              SizedBox(
                width: double.infinity,
                height: 50,
                child: ElevatedButton(
                  onPressed: sending ? null : () async {
                    final email = ctrl.text.trim();
                    if (email.isEmpty) return;
                    setModalState(() => sending = true);
                    await ApiService.forgotPassword(email);
                    setModalState(() {
                      sending = false;
                      msg = 'Si un compte existe pour cet email, un lien vous a été envoyé.';
                    });
                  },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.primary,
                    foregroundColor: AppTheme.onPrimary,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.radius)),
                    elevation: 0,
                  ),
                  child: sending
                    ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                    : Text('Envoyer le lien', style: AppTheme.body(fontSize: 15, fontWeight: FontWeight.w600)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _showServerConfig() {
    final ctrl = TextEditingController(text: ApiService.currentServerUrl);
    showDialog(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.radius)),
        title: Text('URL du serveur', style: AppTheme.body(color: AppTheme.textPrimary, fontWeight: FontWeight.w600)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Entrez l\'URL de votre instance Kreno :', style: AppTheme.body(fontSize: 13, color: AppTheme.textMuted)),
            const SizedBox(height: 12),
            TextField(
              controller: ctrl,
              style: AppTheme.body(color: AppTheme.textPrimary, fontSize: 13),
              decoration: InputDecoration(
                hintText: 'https://votre-app.onrender.com',
                hintStyle: AppTheme.body(color: AppTheme.textMuted, fontSize: 12),
                contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogCtx), child: Text('Annuler', style: AppTheme.body(color: AppTheme.textMuted))),
          TextButton(
            onPressed: () async {
              await ApiService.saveServerUrl(ctrl.text);
              if (dialogCtx.mounted) Navigator.pop(dialogCtx);
            },
            child: Text('Enregistrer', style: AppTheme.body(color: AppTheme.primaryText, fontWeight: FontWeight.w600)),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: FadeTransition(
          opacity: _fadeAnim,
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 32),
            child: Column(
              children: [
                const SizedBox(height: 60),

                // Logo
                GestureDetector(
                  onLongPress: _showServerConfig,
                  child: Image.asset('assets/images/logo.png', width: 90, height: 90),
                ),

                const SizedBox(height: 24),

                Text('Kreno',
                  style: AppTheme.display(fontSize: 32, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
                const SizedBox(height: 6),
                Text('Connectez-vous à votre salon',
                  style: AppTheme.body(fontSize: 15, color: AppTheme.textMuted)),

                const SizedBox(height: 48),

                // Error
                if (_error != null)
                  Container(
                    width: double.infinity,
                    margin: const EdgeInsets.only(bottom: 16),
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: AppTheme.error.withAlpha(20),
                      borderRadius: BorderRadius.circular(AppTheme.radius),
                      border: Border.all(color: AppTheme.error.withAlpha(51)),
                    ),
                    child: Row(children: [
                      const Icon(Icons.error_outline_rounded, color: AppTheme.error, size: 18),
                      const SizedBox(width: 10),
                      Expanded(child: Text(_error!, style: AppTheme.body(fontSize: 13, color: AppTheme.error))),
                    ]),
                  ),

                // Email field
                _buildField(controller: _emailController, label: 'Email', icon: Icons.email_outlined, keyboardType: TextInputType.emailAddress),
                const SizedBox(height: 16),

                // Password field
                _buildField(controller: _passwordController, label: 'Mot de passe', icon: Icons.lock_outline_rounded, obscure: _obscurePassword,
                  suffix: IconButton(
                    icon: Icon(_obscurePassword ? Icons.visibility_outlined : Icons.visibility_off_outlined, color: AppTheme.textMuted, size: 20),
                    onPressed: () => setState(() => _obscurePassword = !_obscurePassword),
                  )),

                const SizedBox(height: 12),

                // Forgot password link
                Align(
                  alignment: Alignment.centerRight,
                  child: GestureDetector(
                    onTap: _showForgotPassword,
                    child: Text('Mot de passe oublié ?',
                      style: AppTheme.body(fontSize: 13, color: AppTheme.primaryText, decoration: TextDecoration.underline, decorationColor: AppTheme.primaryText)),
                  ),
                ),

                const SizedBox(height: 28),

                // Login button
                SizedBox(
                  width: double.infinity, height: 54,
                  child: ElevatedButton(
                    onPressed: _loading ? null : _login,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppTheme.primary,
                      foregroundColor: AppTheme.onPrimary,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.radius)),
                      elevation: 0,
                    ),
                    child: _loading
                      ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5))
                      : Text('Se connecter', style: AppTheme.body(fontSize: 16, fontWeight: FontWeight.w700)),
                  ),
                ),

                const SizedBox(height: 40),

                // Privacy policy link
                GestureDetector(
                  onTap: () => launchUrl(
                    Uri.parse('https://kreno.ch/privacy'),
                    mode: LaunchMode.externalApplication,
                  ),
                  child: Text(
                    'Politique de confidentialité',
                    style: AppTheme.body(
                      fontSize: 12,
                      color: AppTheme.textMuted,
                      decoration: TextDecoration.underline,
                      decorationColor: AppTheme.textMuted,
                    ),
                  ),
                ),

                const SizedBox(height: 18),

                // Console admin Kreno (gestion de tous les salons)
                GestureDetector(
                  onTap: _showAdminLogin,
                  child: Text('Accès admin',
                      style: AppTheme.body(fontSize: 12, color: AppTheme.textMuted)),
                ),

                const SizedBox(height: 8),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _showAdminLogin() {
    final ctrl = TextEditingController();
    String? err;
    bool busy = false;
    showDialog(
      context: context,
      builder: (dialogCtx) => StatefulBuilder(
        builder: (dialogCtx, setD) {
          Future<void> submit() async {
            if (ctrl.text.isEmpty || busy) return;
            setD(() { busy = true; err = null; });
            final e = await ApiService.adminLogin(ctrl.text);
            if (!dialogCtx.mounted) return;
            if (e != null) {
              setD(() { busy = false; err = e; });
              return;
            }
            Navigator.pop(dialogCtx);
            if (!mounted) return;
            Navigator.of(context).pushAndRemoveUntil(
                MaterialPageRoute(builder: (_) => const AdminSalonsScreen()), (_) => false);
          }

          return AlertDialog(
            backgroundColor: AppTheme.bgCard,
            title: Text('Console admin',
                style: AppTheme.display(fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
            content: Column(mainAxisSize: MainAxisSize.min, children: [
              TextField(
                controller: ctrl,
                obscureText: true,
                autofocus: true,
                onSubmitted: (_) => submit(),
                style: AppTheme.body(color: AppTheme.textPrimary),
                decoration: const InputDecoration(labelText: 'Mot de passe admin'),
              ),
              if (err != null) ...[
                const SizedBox(height: 10),
                Text(err!, style: AppTheme.body(color: AppTheme.error, fontSize: 13)),
              ],
            ]),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogCtx),
                child: Text('Annuler', style: AppTheme.body(color: AppTheme.textMuted)),
              ),
              TextButton(
                onPressed: busy ? null : submit,
                child: busy
                    ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                    : Text('Entrer', style: AppTheme.body(color: AppTheme.primaryText, fontWeight: FontWeight.w700)),
              ),
            ],
          );
        },
      ),
    );
  }

  Widget _buildField({
    required TextEditingController controller,
    required String label,
    required IconData icon,
    TextInputType keyboardType = TextInputType.text,
    bool obscure = false,
    Widget? suffix,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: AppTheme.body(fontSize: 13, fontWeight: FontWeight.w500, color: AppTheme.textSecondary)),
        const SizedBox(height: 8),
        TextField(
          controller: controller,
          keyboardType: keyboardType,
          obscureText: obscure,
          style: AppTheme.body(color: AppTheme.textPrimary),
          onSubmitted: (_) => _login(),
          decoration: InputDecoration(
            prefixIcon: Icon(icon, color: AppTheme.textMuted, size: 20),
            suffixIcon: suffix,
          ),
        ),
      ],
    );
  }
}
