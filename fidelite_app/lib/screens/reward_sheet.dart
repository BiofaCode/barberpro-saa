import 'package:flutter/material.dart';

import '../models.dart';

/// Résultat de la feuille : la récompense enregistrée, ou null si elle est supprimée.
class RewardEdit {
  const RewardEdit(this.reward);
  final Reward? reward;
}

/// Ajouter ou modifier une récompense du système de points.
class RewardSheet extends StatefulWidget {
  const RewardSheet({super.key, this.reward, required this.perChf, required this.canDelete});
  final Reward? reward;
  final int perChf;
  final bool canDelete;

  @override
  State<RewardSheet> createState() => _RewardSheetState();
}

class _RewardSheetState extends State<RewardSheet> {
  late final _name = TextEditingController(text: widget.reward?.name);
  late final _points = TextEditingController(text: widget.reward == null ? '' : '${widget.reward!.points}');
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _points.dispose();
    super.dispose();
  }

  int? get _value => switch (int.tryParse(_points.text.trim())) { final n? when n >= 1 && n <= 100000 => n, _ => null };

  void _submit() {
    final name = _name.text.trim(), points = _value;
    if (name.isEmpty || points == null) {
      setState(() => _error = name.isEmpty ? 'Indiquez la récompense.' : 'Indiquez le nombre de points.');
      return;
    }
    Navigator.of(context).pop(RewardEdit(Reward(id: widget.reward?.id, name: name, points: points)));
  }

  @override
  Widget build(BuildContext context) {
    final points = _value;
    return Padding(
      padding: EdgeInsets.fromLTRB(24, 24, 24, 24 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(widget.reward == null ? 'Nouvelle récompense' : 'Modifier la récompense', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
        const SizedBox(height: 14),
        TextField(
          controller: _name,
          autofocus: widget.reward == null,
          maxLength: 80,
          textInputAction: TextInputAction.next,
          decoration: const InputDecoration(labelText: 'Récompense', hintText: 'Une boisson offerte', counterText: ''),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _points,
          keyboardType: TextInputType.number,
          onChanged: (_) => setState(() {}),
          onSubmitted: (_) => _submit(),
          decoration: InputDecoration(
            labelText: 'Points nécessaires',
            // Aide à fixer le bon nombre : ce que le client aura dépensé.
            helperText: points == null ? null : 'Le client aura dépensé environ ${(points / widget.perChf).ceil()} CHF.',
            errorText: _error,
          ),
        ),
        const SizedBox(height: 18),
        FilledButton(onPressed: _submit, child: const Text('Enregistrer')),
        if (widget.reward != null && widget.canDelete)
          TextButton(onPressed: () => Navigator.of(context).pop(const RewardEdit(null)), child: const Text('Supprimer cette récompense')),
      ]),
    );
  }
}
