import 'package:flutter/material.dart';

import '../brand.dart';

/// Contenu centré et pas trop large sur tablette.
class Page extends StatelessWidget {
  const Page({super.key, required this.child, this.maxWidth = 480});
  final Widget child;
  final double maxWidth;

  @override
  Widget build(BuildContext context) =>
      Align(alignment: Alignment.topCenter, child: ConstrainedBox(constraints: BoxConstraints(maxWidth: maxWidth), child: child));
}

class PageTitle extends StatelessWidget {
  const PageTitle(this.text, {super.key});
  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
      header: true,
      // Le point d'interrogation ne passe jamais seul à la ligne.
      child: Text(text.replaceAll(' ?', '\u00A0?'), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -.6, height: 1.15)));
}

/// Message plein écran avec une action (erreur réseau, liste vide…).
class Notice extends StatelessWidget {
  const Notice({super.key, required this.title, this.text, this.action, this.onAction});
  final String title;
  final String? text, action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) => Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(28),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w700, height: 1.25)),
            if (text != null) ...[
              const SizedBox(height: 10),
              Text(text!, textAlign: TextAlign.center, style: const TextStyle(color: Brand.muted, fontSize: 16, height: 1.45)),
            ],
            if (action != null) ...[
              const SizedBox(height: 22),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 280),
                child: FilledButton(onPressed: onAction, child: Text(action!)),
              ),
            ],
          ]),
        ),
      );
}

class Spinner extends StatelessWidget {
  const Spinner({super.key, this.color = Brand.ink});
  final Color color;
  @override
  Widget build(BuildContext context) => Center(child: CircularProgressIndicator(color: color, strokeWidth: 3));
}

void showMessage(BuildContext context, Object message) => ScaffoldMessenger.of(context)
  ..hideCurrentSnackBar()
  ..showSnackBar(SnackBar(content: Text('$message', style: const TextStyle(fontFamily: 'Brand', fontSize: 15))));
