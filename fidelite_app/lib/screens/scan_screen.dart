import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../api.dart';
import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;
import 'points_screen.dart';

class ScanScreen extends StatefulWidget {
  const ScanScreen({super.key, required this.api, required this.settings, required this.onSearch, this.camera});
  final Api api;
  final CardSettings settings;
  final VoidCallback onSearch;

  /// Remplace la caméra dans les tests.
  final Widget Function(void Function(String code) onCode)? camera;

  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen> {
  String? _sending; // carte en cours : la caméra est coupée
  Object? _error;
  String? _hint;
  Timer? _hintTimer;

  @override
  void dispose() {
    _hintTimer?.cancel();
    super.dispose();
  }

  void _onCode(String raw) {
    if (_sending != null) return;
    final id = cardIdFromCode(raw);
    if (id != null) {
      _send(id);
      return;
    }
    _hintTimer?.cancel();
    _hintTimer = Timer(const Duration(seconds: 3), () => mounted ? setState(() => _hint = null) : null);
    final hint = isJoinCode(raw) ? 'C\'est le code d\'inscription. Visez le code sur la carte du client.' : 'Ce code n\'est pas une carte de fidélité.';
    if (hint != _hint) setState(() => _hint = hint);
  }

  Future<void> _send(String id) async {
    setState(() {
      _sending = id;
      _error = _hint = null;
    });
    unawaited(HapticFeedback.mediumImpact());
    try {
      final result = await widget.api.scan(id);
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => resultFor(widget.api, result)));
      if (mounted) setState(() => _sending = null);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.status == 404 ? 'Cette carte vient d\'un autre commerce, ou elle n\'existe plus.' : e);
    }
  }

  Widget _camera() {
    if (widget.camera != null) return widget.camera!(_onCode);
    return MobileScanner(
      onDetect: (capture) {
        for (final b in capture.barcodes) {
          if (b.rawValue case final raw?) return _onCode(raw);
        }
      },
      placeholderBuilder: (_) => const ui.Spinner(),
      errorBuilder: (_, e) => e.errorCode == MobileScannerErrorCode.permissionDenied
          ? const ui.Notice(
              title: 'L\'appareil photo est bloqué.',
              text: 'Autorisez-le pour cette app dans les réglages du téléphone, puis revenez ici.')
          : const ui.Notice(title: 'L\'appareil photo ne répond pas.', text: 'Fermez l\'app et rouvrez-la, ou cherchez le client par son nom.'),
    );
  }

  @override
  Widget build(BuildContext context) => SafeArea(
        child: ui.Page(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(24, 16, 24, 8),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const BrandLogo(),
                const SizedBox(width: 16),
                Expanded(
                    child: Text(widget.settings.shopName,
                        textAlign: TextAlign.right, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.muted, fontSize: 16))),
              ]),
              const SizedBox(height: 22),
              const ui.PageTitle('Scanner un client'),
              const SizedBox(height: 18),
              Expanded(
                child: Center(
                  child: AspectRatio(
                    aspectRatio: .86,
                    child: Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(color: Brand.pale, borderRadius: BorderRadius.circular(32)),
                      child: Container(
                        clipBehavior: Clip.antiAlias,
                        decoration: BoxDecoration(color: Brand.surface, borderRadius: BorderRadius.circular(22)),
                        foregroundDecoration: BoxDecoration(borderRadius: BorderRadius.circular(22), border: Border.all(color: Brand.ink, width: 4)),
                        child: _error != null
                            ? ui.Notice(
                                title: '$_error',
                                action: _error is ApiException ? 'Réessayer' : 'Scanner une autre carte',
                                onAction: _error is ApiException ? () => _send(_sending!) : _reset)
                            : _sending != null
                                ? const ui.Spinner()
                                : _camera(),
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 18),
              Semantics(
                liveRegion: true,
                child: Text(_hint ?? 'Placez la carte du client dans le cadre.',
                    style: TextStyle(fontSize: 19, fontWeight: _hint == null ? FontWeight.w400 : FontWeight.w700, height: 1.3)),
              ),
              if (widget.settings.booking) ...[
                const SizedBox(height: 8),
                const Text('Les rendez-vous Kreno ajoutent déjà leur tampon. Scannez seulement les clients venus sans rendez-vous.',
                    style: TextStyle(color: Brand.muted, fontSize: 15, height: 1.4)),
              ],
              const SizedBox(height: 14),
              _error is ApiException
                  ? OutlinedButton(onPressed: _reset, child: const Text('Scanner une autre carte'))
                  : OutlinedButton(onPressed: widget.onSearch, child: const Text('Chercher par nom')),
            ]),
          ),
        ),
      );

  void _reset() => setState(() => _sending = _error = null);
}
