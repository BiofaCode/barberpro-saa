import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../brand.dart';
import '../models.dart';
import '../widgets/common.dart' as ui;

/// L'affiche du comptoir s'ouvre dans le navigateur, d'où elle s'imprime ou s'envoie.
Future<void> openPoster(BuildContext context, CardSettings settings) async {
  final ok = await launchUrl(Uri.parse('${settings.joinUrl!}/affiche'), mode: LaunchMode.externalApplication).catchError((_) => false);
  if (!ok && context.mounted) ui.showMessage(context, 'Impossible d\'ouvrir l\'affiche.');
}

/// QR code du comptoir : le client le scanne et crée sa carte lui-même.
class JoinScreen extends StatelessWidget {
  const JoinScreen({super.key, required this.settings});
  final CardSettings settings;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(),
        body: SafeArea(
          child: ui.Page(
            child: ListView(padding: const EdgeInsets.fromLTRB(24, 0, 24, 24), children: [
              Text(settings.shopName, textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, color: Brand.muted)),
              const SizedBox(height: 6),
              const Text('Scannez pour créer votre carte de fidélité',
                  textAlign: TextAlign.center, style: TextStyle(fontSize: 27, fontWeight: FontWeight.w800, letterSpacing: -.5, height: 1.2)),
              const SizedBox(height: 24),
              Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 320),
                  child: QrImageView(
                    data: settings.joinUrl!,
                    semanticsLabel: 'QR code d\'inscription',
                    eyeStyle: const QrEyeStyle(eyeShape: QrEyeShape.square, color: Brand.ink),
                    dataModuleStyle: const QrDataModuleStyle(dataModuleShape: QrDataModuleShape.square, color: Brand.ink),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              const Text('Avec l\'appareil photo du téléphone. Aucune app à installer.', textAlign: TextAlign.center, style: TextStyle(fontSize: 16, color: Brand.muted, height: 1.4)),
              const SizedBox(height: 28),
              FilledButton(
                onPressed: () => openPoster(context, settings),
                child: const Text('Affiche à imprimer'),
              ),
              const SizedBox(height: 10),
              OutlinedButton(
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: settings.joinUrl!));
                  if (context.mounted) ui.showMessage(context, 'Lien copié.');
                },
                child: const Text('Copier le lien'),
              ),
            ]),
          ),
        ),
      );
}
