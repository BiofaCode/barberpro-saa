import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../brand.dart';
import '../models.dart';
import 'common.dart' as ui;

String hexOf(Color c) => '#${(c.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0').toUpperCase()}';

Future<T?> showSheet<T>(BuildContext context, Widget sheet) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Brand.surface,
      constraints: const BoxConstraints(maxWidth: 480),
      builder: (_) => sheet,
    );

/// Image choisie dans les photos du téléphone, ou null.
Future<XFile?> pickLogo(BuildContext context) async {
  try {
    return await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 1200, maxHeight: 1200);
  } catch (_) {
    if (context.mounted) ui.showMessage(context, 'Impossible d\'ouvrir vos photos. Vérifiez l\'autorisation dans les réglages du téléphone.');
    return null;
  }
}

/// Un réglage et sa valeur, à toucher pour changer.
class SettingRow extends StatelessWidget {
  const SettingRow(this.label, this.value, {super.key, required this.onTap, this.arrow = true});
  final String label, value;
  final VoidCallback? onTap;
  final bool arrow;

  @override
  Widget build(BuildContext context) => InkWell(
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 58),
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Brand.line))),
          child: Row(children: [
            Text(label, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            const SizedBox(width: 16),
            Expanded(child: Text(value, textAlign: TextAlign.right, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 17))),
            if (arrow) const Icon(Icons.chevron_right, color: Brand.muted),
          ]),
        ),
      );
}

/// Un choix parmi plusieurs, avec une icône et une explication.
class ChoiceTile extends StatelessWidget {
  const ChoiceTile({super.key, required this.icon, required this.title, required this.text, required this.selected, required this.onTap});
  final IconData icon;
  final String title, text;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        selected: selected,
        child: Material(
          color: selected ? Brand.pale : Brand.surface,
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(18), side: BorderSide(color: selected ? Brand.ink : Brand.line, width: selected ? 2.5 : 1.5)),
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(18),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(children: [
                Icon(icon),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                    const SizedBox(height: 2),
                    Text(text, style: const TextStyle(fontSize: 15, height: 1.35)),
                  ]),
                ),
                if (selected) const Icon(Icons.check_rounded),
              ]),
            ),
          ),
        ),
      );
}

/// Les couleurs proposées pour la carte, et un code couleur libre.
class ColorChoice extends StatelessWidget {
  const ColorChoice({super.key, required this.color, required this.onPick});
  final Color color;
  final ValueChanged<String>? onPick;

  Future<void> _other(BuildContext context) async {
    final v = await showSheet<String>(
        context,
        AskSheet(
            title: 'Autre couleur',
            hint: '#1F7A5A',
            help: 'Le code couleur de votre marque.',
            initial: hexOf(color),
            check: (t) => parseHex(t) == null ? 'Exemple : #1F7A5A' : null));
    if (v != null) onPick?.call(v);
  }

  @override
  Widget build(BuildContext context) {
    final current = hexOf(color);
    return Wrap(spacing: 10, runSpacing: 10, children: [
      for (final hex in {...Brand.cardColors, current}) _swatch(hex, hex == current),
      Semantics(
        button: true,
        label: 'Autre couleur',
        child: InkResponse(
          onTap: onPick == null ? null : () => _other(context),
          child: Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Brand.line, width: 1.5)),
              child: const Icon(Icons.add, color: Brand.ink)),
        ),
      ),
    ]);
  }

  Widget _swatch(String hex, bool selected) => Semantics(
        button: true,
        selected: selected,
        label: 'Couleur $hex',
        child: InkResponse(
          onTap: onPick == null || selected ? null : () => onPick!(hex),
          child: Container(
            width: 48,
            height: 48,
            padding: const EdgeInsets.all(4),
            decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: selected ? Brand.ink : Colors.transparent, width: 2.5)),
            child: DecoratedBox(decoration: BoxDecoration(shape: BoxShape.circle, color: parseHex(hex), border: Border.all(color: Brand.ink.withValues(alpha: .1)))),
          ),
        ),
      );
}

/// Une valeur à saisir, vérifiée avant de fermer.
class AskSheet extends StatefulWidget {
  const AskSheet({super.key, required this.title, required this.hint, required this.initial, required this.check, this.help, this.number = false, this.max});
  final String title, hint, initial;
  final String? help;
  final String? Function(String) check;
  final bool number;
  final int? max;

  @override
  State<AskSheet> createState() => _AskSheetState();
}

class _AskSheetState extends State<AskSheet> {
  late final _text = TextEditingController(text: widget.initial);
  String? _error;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _submit() {
    final v = _text.text.trim();
    final error = widget.check(v);
    error == null ? Navigator.of(context).pop(v) : setState(() => _error = error);
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: EdgeInsets.fromLTRB(24, 24, 24, 24 + MediaQuery.viewInsetsOf(context).bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(widget.title, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
          const SizedBox(height: 14),
          TextField(
            controller: _text,
            autofocus: true,
            maxLength: widget.max,
            keyboardType: widget.number ? TextInputType.number : TextInputType.text,
            onSubmitted: (_) => _submit(),
            decoration: InputDecoration(hintText: widget.hint, helperText: widget.help, helperMaxLines: 2, errorText: _error, counterText: ''),
          ),
          const SizedBox(height: 18),
          FilledButton(onPressed: _submit, child: const Text('Enregistrer')),
        ]),
      );
}
