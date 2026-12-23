import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../theme/app_theme.dart';
import '../services/api_service.dart';

class ServicesScreen extends StatefulWidget {
  const ServicesScreen({super.key});

  @override
  State<ServicesScreen> createState() => _ServicesScreenState();
}

class _ServicesScreenState extends State<ServicesScreen> {
  List<Map<String, dynamic>> _services = [];
  List<Map<String, dynamic>> _employees = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final results = await Future.wait([
      ApiService.getMyServices(),
      ApiService.getMyEmployees(),
    ]);
    if (mounted) {
      setState(() {
        _services = results[0];
        _employees = results[1];
        _loading = false;
      });
    }
  }

  Future<void> _deleteService(String id, String name) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.radius)),
        title: Text('Supprimer "$name" ?',
            style: AppTheme.display(color: AppTheme.textPrimary, fontWeight: FontWeight.w600)),
        content: Text('Cette prestation sera retirée de vos réservations.',
            style: AppTheme.body(color: AppTheme.textSecondary)),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text('Annuler', style: AppTheme.body(color: AppTheme.textMuted)),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text('Supprimer', style: AppTheme.body(color: AppTheme.error, fontWeight: FontWeight.w600)),
          ),
        ],
      ),
    );
    if (confirmed == true) {
      final ok = await ApiService.deleteService(id);
      if (ok) _load();
    }
  }

  static const List<String> _emojiPalette = [
    '✂️','💇','💅','🧖','💆','🪒','🧴','💋','👗','👠',
    '💄','🌸','🧘','🪮','🧼','🌿','⭐','✨','💎','🔥',
  ];

  void _showServiceSheet(Map<String, dynamic>? existing) {
    final isEdit = existing != null;
    final nameCtrl = TextEditingController(text: existing?['name'] as String? ?? '');
    final priceCtrl = TextEditingController(
        text: existing?['price'] != null ? existing!['price'].toString() : '');
    final durationCtrl = TextEditingController(
        text: existing?['duration'] != null ? existing!['duration'].toString() : '');
    final descCtrl = TextEditingController(text: existing?['description'] as String? ?? '');
    String selectedIcon = (existing?['icon'] as String?)?.trim().isNotEmpty == true
        ? existing!['icon'] as String
        : '✂️';
    // Pre-select employees already assigned to this service.
    final assignedIds = ((existing?['assignedEmployees'] as List?) ?? [])
        .map((e) => e.toString())
        .toSet();

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.radiusSheet))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) => Padding(
        padding: EdgeInsets.only(
          left: 24, right: 24, top: 24,
          bottom: MediaQuery.of(ctx).viewInsets.bottom + 24,
        ),
        child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                width: 40, height: 4,
                decoration: BoxDecoration(
                  color: AppTheme.textMuted.withAlpha(80),
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            const SizedBox(height: 20),
            Text(isEdit ? 'Modifier la prestation' : 'Ajouter une prestation',
                style: AppTheme.display(
                    fontSize: 20, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
            const SizedBox(height: 20),
            TextField(
              controller: nameCtrl,
              style: AppTheme.body(color: AppTheme.textPrimary),
              decoration: InputDecoration(
                labelText: 'Nom de la prestation *',
                prefixIcon: Icon(Icons.spa_rounded, color: AppTheme.textMuted, size: 20),
              ),
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: priceCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[\d.]'))],
                    style: AppTheme.body(color: AppTheme.textPrimary),
                    decoration: InputDecoration(
                      labelText: 'Prix (CHF)',
                      prefixIcon: Icon(Icons.attach_money_rounded, color: AppTheme.textMuted, size: 20),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextField(
                    controller: durationCtrl,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    style: AppTheme.body(color: AppTheme.textPrimary),
                    decoration: InputDecoration(
                      labelText: 'Durée (min)',
                      prefixIcon: Icon(Icons.timer_rounded, color: AppTheme.textMuted, size: 20),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            TextField(
              controller: descCtrl,
              style: AppTheme.body(color: AppTheme.textPrimary),
              maxLines: 2,
              decoration: InputDecoration(
                labelText: 'Description (optionnel)',
                prefixIcon: Icon(Icons.notes_rounded, color: AppTheme.textMuted, size: 20),
              ),
            ),
            const SizedBox(height: 18),
            Row(
              children: [
                Text('Icône',
                    style: AppTheme.body(
                        fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
                const SizedBox(width: 10),
                Container(
                  width: 36, height: 36,
                  decoration: BoxDecoration(
                    color: AppTheme.bgSurface,
                    borderRadius: BorderRadius.circular(AppTheme.radius),
                  ),
                  alignment: Alignment.center,
                  child: Text(selectedIcon, style: const TextStyle(fontSize: 20)),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8, runSpacing: 8,
              children: _emojiPalette.map((e) {
                final isSelected = e == selectedIcon;
                return GestureDetector(
                  onTap: () => setSheetState(() => selectedIcon = e),
                  child: Container(
                    width: 40, height: 40,
                    decoration: BoxDecoration(
                      color: isSelected ? AppTheme.bgSurface : AppTheme.bgCard,
                      borderRadius: BorderRadius.circular(AppTheme.radius),
                      border: Border.all(
                        color: isSelected ? AppTheme.textPrimary : AppTheme.border,
                        width: isSelected ? 2 : 1,
                      ),
                    ),
                    alignment: Alignment.center,
                    child: Text(e, style: const TextStyle(fontSize: 20)),
                  ),
                );
              }).toList(),
            ),
            if (_employees.isNotEmpty) ...[
              const SizedBox(height: 20),
              Text('Réalisée par',
                  style: AppTheme.body(
                      fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
              const SizedBox(height: 2),
              Text('Aucune sélection = tous les membres',
                  style: AppTheme.body(fontSize: 12, color: AppTheme.textMuted)),
              const SizedBox(height: 10),
              ..._employees.map((emp) {
                final empId = (emp['_id'] ?? emp['id'] ?? '').toString();
                final empName = emp['name'] as String? ?? 'Membre';
                final isAssigned = assignedIds.contains(empId);
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: GestureDetector(
                    onTap: () => setSheetState(() {
                      if (isAssigned) {
                        assignedIds.remove(empId);
                      } else {
                        assignedIds.add(empId);
                      }
                    }),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                      decoration: BoxDecoration(
                        color: isAssigned ? AppTheme.bgSurface : AppTheme.bgCard,
                        borderRadius: BorderRadius.circular(AppTheme.radius),
                        border: Border.all(
                          color: isAssigned ? AppTheme.textPrimary : AppTheme.borderDark,
                          width: isAssigned ? 2 : 1,
                        ),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            isAssigned ? Icons.check_circle_rounded : Icons.circle_outlined,
                            size: 20,
                            color: isAssigned ? AppTheme.primaryText : AppTheme.textMuted,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(empName,
                                style: AppTheme.body(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w500,
                                    color: AppTheme.textPrimary)),
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              }),
            ],
            const SizedBox(height: 24),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: () async {
                  final name = nameCtrl.text.trim();
                  if (name.isEmpty) return;
                  final payload = {
                    'name': name,
                    'icon': selectedIcon,
                    'assignedEmployees': assignedIds.toList(),
                    if (priceCtrl.text.isNotEmpty) 'price': double.tryParse(priceCtrl.text) ?? 0,
                    if (durationCtrl.text.isNotEmpty) 'duration': int.tryParse(durationCtrl.text) ?? 30,
                    if (descCtrl.text.isNotEmpty) 'description': descCtrl.text.trim(),
                  };
                  Navigator.pop(ctx);
                  bool ok;
                  if (isEdit) {
                    final id = existing['_id'] as String? ?? existing['id'] as String? ?? '';
                    ok = await ApiService.updateService(id, payload);
                  } else {
                    ok = await ApiService.addService(payload);
                  }
                  if (ok) _load();
                },
                child: Text(isEdit ? 'Enregistrer' : 'Ajouter',
                    style: AppTheme.body(fontWeight: FontWeight.w600, fontSize: 15)),
              ),
            ),
          ],
        ),
        ),
      ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Mes prestations'),
        actions: [
          IconButton(
            icon: Icon(Icons.add_rounded, color: AppTheme.primaryText),
            onPressed: () => _showServiceSheet(null),
          ),
        ],
      ),
      body: _loading
          ? Center(child: CircularProgressIndicator(color: AppTheme.primary))
          : RefreshIndicator(
              color: AppTheme.primary,
              onRefresh: _load,
              child: _services.isEmpty
                  ? Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(Icons.spa_outlined,
                              size: 64, color: AppTheme.textMuted.withAlpha(100)),
                          const SizedBox(height: 16),
                          Text('Aucune prestation',
                              style: AppTheme.display(
                                  fontSize: 18, fontWeight: FontWeight.w600, color: AppTheme.textMuted)),
                          const SizedBox(height: 8),
                          Text('Ajoutez les services que vous proposez',
                              style: AppTheme.body(fontSize: 14, color: AppTheme.textMuted)),
                          const SizedBox(height: 24),
                          ElevatedButton.icon(
                            onPressed: () => _showServiceSheet(null),
                            icon: Icon(Icons.add_rounded),
                            label: Text('Ajouter une prestation',
                                style: AppTheme.body(fontWeight: FontWeight.w600)),
                          ),
                        ],
                      ),
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.all(20),
                      itemCount: _services.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 10),
                      itemBuilder: (_, i) => _buildServiceCard(_services[i]),
                    ),
            ),
      floatingActionButton: _services.isNotEmpty
          ? FloatingActionButton(
              onPressed: () => _showServiceSheet(null),
              child: Icon(Icons.add_rounded),
            )
          : null,
    );
  }

  Widget _buildServiceCard(Map<String, dynamic> svc) {
    final id = svc['_id'] as String? ?? svc['id'] as String? ?? '';
    final name = svc['name'] as String? ?? 'Prestation';
    final price = svc['price'];
    final duration = svc['duration'];
    final description = svc['description'] as String?;
    final iconStr = (svc['icon'] as String?)?.trim();
    final hasIcon = iconStr != null && iconStr.isNotEmpty;

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: AppTheme.panel,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 48, height: 48,
            decoration: BoxDecoration(
              color: AppTheme.bgSurface,
              borderRadius: BorderRadius.circular(AppTheme.radius),
            ),
            child: Center(
              child: hasIcon
                  ? Text(iconStr, style: const TextStyle(fontSize: 24))
                  : const Icon(Icons.spa_rounded, color: AppTheme.textMuted, size: 22),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name,
                    style: AppTheme.display(
                        fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                if (description != null && description.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(description,
                      style: AppTheme.body(fontSize: 12, color: AppTheme.textMuted),
                      maxLines: 2, overflow: TextOverflow.ellipsis),
                ],
                const SizedBox(height: 4),
                Text(
                  [
                    if (price != null) '${price is double ? price.toStringAsFixed(0) : price} CHF',
                    if (duration != null) '$duration min',
                  ].join(' · '),
                  style: AppTheme.body(fontSize: 14, color: AppTheme.textSecondary),
                ),
              ],
            ),
          ),
          Column(
            children: [
              GestureDetector(
                onTap: () => _showServiceSheet(svc),
                child: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: AppTheme.bgSurface,
                    borderRadius: BorderRadius.circular(AppTheme.radiusSmall),
                  ),
                  child: const Icon(Icons.edit_rounded, color: AppTheme.textSecondary, size: 16),
                ),
              ),
              const SizedBox(height: 6),
              GestureDetector(
                onTap: () => _deleteService(id, name),
                child: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: AppTheme.bgSurface,
                    borderRadius: BorderRadius.circular(AppTheme.radiusSmall),
                  ),
                  child: Icon(Icons.delete_outline_rounded, color: AppTheme.error, size: 16),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
