import 'package:flutter/material.dart';

import '../api.dart';
import '../brand.dart';
import '../widgets/common.dart' as ui;

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api});
  final Api api;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController(), _password = TextEditingController();
  bool _busy = false, _hidden = true;
  String? _error, _info;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = _info = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _login() {
    if (_email.text.trim().isEmpty || _password.text.isEmpty) {
      setState(() => _error = 'Indiquez votre e-mail et votre mot de passe.');
      return;
    }
    _run(() => widget.api.login(_email.text, _password.text));
  }

  void _forgot() {
    if (!_email.text.contains('@')) {
      setState(() => _error = 'Indiquez d\'abord votre e-mail ci-dessus.');
      return;
    }
    _run(() async {
      await widget.api.forgotPassword(_email.text);
      if (mounted) setState(() => _info = 'Si un compte existe avec cette adresse, vous allez recevoir un e-mail pour choisir un nouveau mot de passe.');
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: ui.Page(
            maxWidth: 420,
            child: AutofillGroup(
              child: ListView(padding: const EdgeInsets.fromLTRB(24, 56, 24, 24), children: [
                const Align(alignment: Alignment.centerLeft, child: BrandLogo(size: 40)),
                const SizedBox(height: 36),
                const ui.PageTitle('Vos clients reviennent, vous scannez.'),
                const SizedBox(height: 28),
                TextField(
                  controller: _email,
                  keyboardType: TextInputType.emailAddress,
                  textInputAction: TextInputAction.next,
                  autofillHints: const [AutofillHints.username],
                  autocorrect: false,
                  decoration: const InputDecoration(labelText: 'E-mail'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _password,
                  obscureText: _hidden,
                  autofillHints: const [AutofillHints.password],
                  onSubmitted: (_) => _login(),
                  decoration: InputDecoration(
                    labelText: 'Mot de passe',
                    suffixIcon: IconButton(
                      tooltip: _hidden ? 'Afficher le mot de passe' : 'Masquer le mot de passe',
                      icon: Icon(_hidden ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                      onPressed: () => setState(() => _hidden = !_hidden),
                    ),
                  ),
                ),
                if (_error ?? _info case final message?)
                  Padding(
                    padding: const EdgeInsets.only(top: 14),
                    child: Semantics(
                        liveRegion: true,
                        child: Text(message, style: TextStyle(fontSize: 15, height: 1.4, color: _error != null ? const Color(0xFFB3101F) : Brand.ink))),
                  ),
                const SizedBox(height: 20),
                FilledButton(onPressed: _busy ? null : _login, child: Text(_busy ? 'Un instant…' : 'Se connecter')),
                const SizedBox(height: 6),
                TextButton(onPressed: _busy ? null : _forgot, child: const Text('Mot de passe oublié ?')),
              ]),
            ),
          ),
        ),
      );
}
