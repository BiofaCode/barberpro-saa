import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;

/// Un message déjà écrit pour un client qui accepte les offres.
class ComebackScreen extends StatefulWidget {
  const ComebackScreen({super.key, required this.api, required this.client, required this.settings});
  final Api api;
  final Client client;
  final CardSettings settings;

  @override
  State<ComebackScreen> createState() => _ComebackScreenState();
}

class _ComebackScreenState extends State<ComebackScreen> {
  Client get c => widget.client;
  late final _text = TextEditingController(text: c.comeback(widget.settings.shopName));
  bool _busy = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _send(Future<void> Function(String text) action) async {
    final text = _text.text.trim();
    if (_busy) return;
    if (text.isEmpty) return ui.showMessage(context, 'Écrivez un message.');
    setState(() => _busy = true);
    try {
      await action(text);
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      if (mounted) ui.showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _whatsapp() => _send((text) async {
        final url = await widget.api.whatsappLink(c.id, text: text);
        if (!await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication)) throw const ApiException('Impossible d\'ouvrir WhatsApp.');
      });

  void _email() => _send((text) async {
        await widget.api.emailCard(c.id, text: text);
        if (mounted) ui.showMessage(context, 'Message envoyé à ${c.email}.');
      });

  @override
  Widget build(BuildContext context) {
    final last = c.lastVisit, nudged = c.nudgedAt, now = DateTime.now();
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ui.Page(
          child: Column(children: [
            Expanded(
              child: ListView(padding: const EdgeInsets.fromLTRB(24, 0, 24, 16), children: [
                ui.PageTitle(c.name),
                const SizedBox(height: 6),
                if (last != null) Text('Dernier passage ${agoText(last, now)}', style: const TextStyle(fontSize: 17, color: Brand.muted)),
                if (nudged != null) Text('Dernier message ${agoText(nudged, now)}', style: const TextStyle(fontSize: 17, color: Brand.muted)),
                const SizedBox(height: 20),
                TextField(
                  controller: _text,
                  minLines: 4,
                  maxLines: 10,
                  maxLength: 500,
                  textCapitalization: TextCapitalization.sentences,
                  style: const TextStyle(fontSize: 18, height: 1.45),
                  decoration: const InputDecoration(labelText: 'Votre message', alignLabelWithHint: true, counterText: ''),
                ),
                const SizedBox(height: 10),
                const Text('Vous pouvez changer le texte. Le lien de sa carte est ajouté à la fin.', style: TextStyle(fontSize: 16, color: Brand.muted, height: 1.4)),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 8, 24, 12),
              child: Column(spacing: 10, children: [
                if (c.phone.isNotEmpty) FilledButton(onPressed: _busy ? null : _whatsapp, child: const Text('Envoyer par WhatsApp')),
                if (c.email.isNotEmpty) OutlinedButton(onPressed: _busy ? null : _email, child: const Text('Envoyer par e-mail')),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
