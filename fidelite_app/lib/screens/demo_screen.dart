import 'package:flutter/material.dart';

import '../brand.dart';
import '../demo.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import '../widgets/stamps.dart';
import 'points_screen.dart';

/// Essayer un passage complet avec un seul téléphone : la carte de la fausse cliente
/// est à l'écran, un bouton remplace la caméra.
class DemoScreen extends StatefulWidget {
  const DemoScreen({super.key, required this.settings, this.logoUrl});
  final CardSettings settings;
  final String? logoUrl;

  @override
  State<DemoScreen> createState() => _DemoScreenState();
}

class _DemoScreenState extends State<DemoScreen> {
  late var _demo = DemoApi(widget.settings);
  bool _started = false;

  Future<void> _scan() async {
    final result = await _demo.scan('test');
    if (!mounted) return;
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => resultFor(_demo, result, doneLabel: 'Revoir la carte')));
    if (mounted) setState(() => _started = true);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(),
        body: SafeArea(
          child: ui.Page(
            child: Column(children: [
              Expanded(
                child: ListView(padding: const EdgeInsets.fromLTRB(24, 0, 24, 16), children: [
                  const ui.PageTitle('Carte de test'),
                  const SizedBox(height: 8),
                  const Text('Voici la carte dans le téléphone de Léa, une cliente inventée. Rien n\'est enregistré.',
                      style: TextStyle(fontSize: 17, color: Brand.muted, height: 1.4)),
                  const SizedBox(height: 24),
                  CardPreview(settings: widget.settings, logoUrl: widget.logoUrl, card: _demo.card),
                ]),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(24, 8, 24, 12),
                child: Column(spacing: 8, children: [
                  FilledButton.icon(onPressed: _scan, icon: const Icon(Icons.qr_code_scanner), label: const Text('Scanner cette carte')),
                  _started
                      ? TextButton(
                          onPressed: () => setState(() {
                                _demo = DemoApi(widget.settings);
                                _started = false;
                              }),
                          child: const Text('Recommencer l\'essai'))
                      : const SizedBox(height: 48),
                ]),
              ),
            ]),
          ),
        ),
      );
}
