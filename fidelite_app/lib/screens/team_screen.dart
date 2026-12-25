import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import '../widgets/settings.dart';

/// Sans les caractères qu'on confond en les recopiant (0 et O, 1 et l).
String newPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  final r = Random.secure();
  return List.generate(10, (_) => letters[r.nextInt(letters.length)]).join();
}

/// Les comptes du commerce. Un employé scanne et offre, le serveur lui refuse les réglages.
class TeamScreen extends StatefulWidget {
  const TeamScreen({super.key, required this.api});
  final Api api;

  @override
  State<TeamScreen> createState() => _TeamScreenState();
}

class _TeamScreenState extends State<TeamScreen> {
  List<Member>? _team;
  Object? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_error != null) setState(() => _error = null);
    try {
      final t = await widget.api.team();
      if (mounted) setState(() => _team = t);
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<bool> _run(Future<void> Function() action) async {
    if (_busy) return false;
    setState(() => _busy = true);
    try {
      await action();
      return true;
    } catch (e) {
      // 403 : nombre d'employés de la formule atteint.
      if (mounted) ui.showMessage(context, e is ApiException && e.status == 403 ? 'Votre formule ne permet pas d\'ajouter un autre employé.' : e);
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _invite() async {
    final who = await showSheet<(String, String)>(context, const _InviteSheet());
    if (who == null) return;
    final (name, email) = who;
    final password = newPassword();
    if (!await _run(() => widget.api.addEmployee(name: name, email: email, password: password))) return;
    _load();
    if (mounted) await _showAccess(name, email, password);
  }

  Future<void> _showAccess(String name, String email, String password) => showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (c) => AlertDialog(
          title: Text('Les accès de $name'),
          content: SelectableText('App : ${Brand.name}\nE-mail : $email\nMot de passe : $password\n\nNotez-le maintenant, il ne sera plus affiché.', style: const TextStyle(fontSize: 17, height: 1.5)),
          actions: [
            TextButton(
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: 'Vos accès ${Brand.name}\nE-mail : $email\nMot de passe : $password'));
                  if (mounted) ui.showMessage(context, 'Accès copiés.');
                },
                child: const Text('Copier')),
            TextButton(onPressed: () => Navigator.pop(c), child: const Text('Terminé')),
          ],
        ),
      );

  Future<void> _edit(Member m) async {
    final action = await showSheet<String>(
      context,
      Padding(
        padding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 10, children: [
          Text(m.name, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
          Text(m.email, style: const TextStyle(fontSize: 16, color: Brand.muted)),
          const SizedBox(height: 4),
          Builder(builder: (c) => OutlinedButton(onPressed: () => Navigator.pop(c, 'password'), child: const Text('Nouveau mot de passe'))),
          Builder(builder: (c) => TextButton(onPressed: () => Navigator.pop(c, 'remove'), child: const Text('Retirer de l\'équipe'))),
        ]),
      ),
    );
    if (action == null || !mounted) return;
    if (action == 'password') {
      final password = newPassword();
      if (await _run(() => widget.api.resetEmployeePassword(m.id, password)) && mounted) await _showAccess(m.name, m.email, password);
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('Retirer ${m.name} ?'),
        content: const Text('Son compte est supprimé et l\'app se ferme sur son téléphone. Les cartes des clients ne changent pas.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Annuler')),
          TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('Retirer')),
        ],
      ),
    );
    if (ok == true && await _run(() => widget.api.removeEmployee(m.id))) _load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(),
        body: SafeArea(
          child: ui.Page(
            child: _error != null
                ? ui.Notice(title: 'Impossible de charger votre équipe.', text: '$_error', action: 'Réessayer', onAction: _load)
                : _team == null
                    ? const ui.Spinner()
                    : Column(children: [
                        Expanded(
                          child: ListView(padding: const EdgeInsets.fromLTRB(24, 0, 24, 16), children: [
                            const ui.PageTitle('Équipe'),
                            const SizedBox(height: 8),
                            const Text('Vos employés peuvent scanner et offrir les récompenses. Ils ne peuvent pas changer les réglages.',
                                style: TextStyle(fontSize: 17, color: Brand.muted, height: 1.4)),
                            const SizedBox(height: 16),
                            for (final m in _team!)
                              SettingRow(m.name, m.owner ? 'Propriétaire' : 'Employé', onTap: m.owner || _busy ? null : () => _edit(m), arrow: !m.owner),
                          ]),
                        ),
                        Padding(
                          padding: const EdgeInsets.fromLTRB(24, 8, 24, 12),
                          child: FilledButton(onPressed: _busy ? null : _invite, child: Text(_busy ? 'Un instant…' : 'Inviter un employé')),
                        ),
                      ]),
          ),
        ),
      );
}

class _InviteSheet extends StatefulWidget {
  const _InviteSheet();

  @override
  State<_InviteSheet> createState() => _InviteSheetState();
}

class _InviteSheetState extends State<_InviteSheet> {
  final _name = TextEditingController(), _email = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    super.dispose();
  }

  void _submit() {
    final name = _name.text.trim(), email = _email.text.trim();
    if (name.isEmpty || !RegExp(r'^\S+@\S+\.\S+$').hasMatch(email)) {
      setState(() => _error = name.isEmpty ? 'Indiquez son prénom.' : 'Indiquez une adresse e-mail valable.');
      return;
    }
    Navigator.of(context).pop((name, email));
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(24, 24, 24, 24 + MediaQuery.viewInsetsOf(context).bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Text('Inviter un employé', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
          const SizedBox(height: 14),
          TextField(
              controller: _name,
              autofocus: true,
              maxLength: 80,
              textInputAction: TextInputAction.next,
              textCapitalization: TextCapitalization.words,
              decoration: const InputDecoration(labelText: 'Prénom', counterText: '')),
          const SizedBox(height: 12),
          TextField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              autocorrect: false,
              onSubmitted: (_) => _submit(),
              decoration: InputDecoration(labelText: 'E-mail', helperText: 'Pour se connecter à l\'app.', errorText: _error)),
          const SizedBox(height: 18),
          FilledButton(onPressed: _submit, child: const Text('Créer son accès')),
        ]),
      );
}
