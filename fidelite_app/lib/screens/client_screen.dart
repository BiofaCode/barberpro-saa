import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import '../widgets/stamps.dart';
import 'comeback_screen.dart';
import 'points_screen.dart';

/// Fiche d'un client, pour quand il n'a pas sa carte sur lui ou l'a perdue.
class ClientScreen extends StatefulWidget {
  const ClientScreen({super.key, required this.api, required this.client, required this.settings});
  final Api api;
  final Client client;
  final CardSettings settings;

  @override
  State<ClientScreen> createState() => _ClientScreenState();
}

class _ClientScreenState extends State<ClientScreen> {
  bool _busy = false;
  late bool _offers = widget.client.offers;
  Client get c => widget.client;

  // Un historique qui ne charge pas (réseau) ne bloque pas le reste de la fiche.
  late final Future<History?> _history = widget.api.history(c.id).then<History?>((h) => h).catchError((_) => null);

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      if (mounted) ui.showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _stamp() => _run(() async {
        final r = await widget.api.scan(c.id);
        if (!mounted) return;
        await Navigator.of(context).pushReplacement(MaterialPageRoute<void>(builder: (_) => resultFor(widget.api, r, doneLabel: 'Terminé')));
      });

  void _whatsapp() => _run(() async {
        final url = await widget.api.whatsappLink(c.id);
        if (!await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication)) throw const ApiException('Impossible d\'ouvrir WhatsApp.');
      });

  void _email() => _run(() async {
        await widget.api.emailCard(c.id);
        if (mounted) ui.showMessage(context, 'Carte envoyée à ${c.email}.');
      });

  Future<void> _stop() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Ne plus écrire à ${c.firstName} ?'),
        content: const Text('Seul le client pourra accepter de nouveau vos offres, en cochant la case sur sa carte.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Annuler')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Ne plus écrire')),
        ],
      ),
    );
    if (ok != true) return;
    _run(() async {
      await widget.api.stopOffers(c.id);
      if (mounted) setState(() => _offers = false);
    });
  }

  List<Widget> _offersPart() => [
        const SizedBox(height: 32),
        const Text('Vos offres', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        Text(_offers ? '${c.firstName} accepte de recevoir vos messages.' : '${c.firstName} n\'a pas accepté vos messages. La case à cocher est en bas de sa carte.',
            style: const TextStyle(fontSize: 16, height: 1.4, color: Brand.muted)),
        if (_offers) ...[
          const SizedBox(height: 12),
          OutlinedButton(
              onPressed: _busy
                  ? null
                  : () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ComebackScreen(api: widget.api, client: c, settings: widget.settings))),
              child: const Text('Écrire un message')),
          TextButton(onPressed: _busy ? null : _stop, child: const Text('Ne plus lui écrire')),
        ],
      ];

  Widget _historyList(History h) {
    if (h.events.isEmpty) return const SizedBox.shrink();
    final now = DateTime.now();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 32),
      const Text('Historique', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
      if (h.booking)
        const Padding(padding: EdgeInsets.only(top: 4), child: Text('Les rendez-vous de l\'agenda ne sont pas dans cette liste.', style: TextStyle(fontSize: 15, color: Brand.muted))),
      const SizedBox(height: 6),
      for (final e in h.events)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 9),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(e.label, style: TextStyle(fontSize: 16, height: 1.3, fontWeight: e.kind == 'reward' ? FontWeight.w700 : FontWeight.w400)),
                if (e.who.isNotEmpty) Text(e.who, style: const TextStyle(fontSize: 15, height: 1.4, color: Brand.muted)),
              ]),
            ),
            const SizedBox(width: 16),
            Text(e.day(now), style: const TextStyle(fontSize: 15, height: 1.4, color: Brand.muted)),
          ]),
        ),
    ]);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(),
        body: SafeArea(
          child: ui.Page(
            child: ListView(padding: const EdgeInsets.fromLTRB(24, 0, 24, 24), children: [
              ui.PageTitle(c.name),
              for (final t in [c.phone, c.email])
                if (t.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(t, style: const TextStyle(fontSize: 16, color: Brand.muted))),
              const SizedBox(height: 26),
              Text(c.card.usesPoints || !c.card.isFull ? c.card.progress : 'Carte pleine : ${c.card.reward}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
              const SizedBox(height: 14),
              c.card.usesPoints ? PointsBar(card: c.card) : Align(alignment: Alignment.centerLeft, child: StampGrid(stamps: c.card.stamps, required: c.card.required)),
              const SizedBox(height: 28),
              FilledButton(onPressed: _busy ? null : _stamp, child: Text(c.card.usesPoints ? 'Ajouter ou échanger des points' : (c.card.isFull ? 'Offrir la récompense' : 'Ajouter un tampon'))),
              if (c.phone.isNotEmpty || c.email.isNotEmpty) ...[
                const SizedBox(height: 32),
                const Text('Le client a perdu sa carte ?', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                const SizedBox(height: 12),
                if (c.phone.isNotEmpty) OutlinedButton(onPressed: _busy ? null : _whatsapp, child: const Text('Envoyer par WhatsApp')),
                const SizedBox(height: 10),
                if (c.email.isNotEmpty) OutlinedButton(onPressed: _busy ? null : _email, child: const Text('Envoyer par e-mail')),
              ],
              if (widget.settings.comeback) ..._offersPart(),
              FutureBuilder(future: _history, builder: (_, s) => s.data == null ? const SizedBox.shrink() : _historyList(s.data!)),
            ]),
          ),
        ),
      );
}
