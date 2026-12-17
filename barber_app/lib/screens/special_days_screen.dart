import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import '../services/api_service.dart';
import '../theme/app_theme.dart';

/// Jours spéciaux et réservation en ligne (Réglages).
///
/// - Ouvertures exceptionnelles (`salon.openDates`) : une date ouverte avec ses
///   propres horaires alors que ce jour est fermé d'habitude (ex. un lundi).
///   L'horaire de la semaine ne change pas.
/// - Congés & fermetures (`salon.closedDates`) : mêmes données que le portail.
/// - Limite de réservation (`bookingSettings.maxAdvanceDays`, 0 = sans limite) :
///   jusqu'à quand les clients peuvent réserver en ligne. Le salon peut
///   toujours placer un rendez-vous plus loin depuis l'app.
/// - Délai d'annulation (`bookingSettings.minCancelHours`, 0 = aucun) : les
///   clients ne peuvent plus annuler en ligne moins de N heures avant le RDV.
///   Le salon peut toujours annuler lui-même.
class SpecialDaysScreen extends StatefulWidget {
  const SpecialDaysScreen({super.key});

  @override
  State<SpecialDaysScreen> createState() => _SpecialDaysScreenState();
}

/// Choix proposés pour la limite (mêmes valeurs que le portail et le serveur).
const List<MapEntry<int, String>> kMaxAdvanceOptions = [
  MapEntry(0, 'Sans limite'),
  MapEntry(7, '1 semaine à l\'avance'),
  MapEntry(14, '2 semaines à l\'avance'),
  MapEntry(21, '3 semaines à l\'avance'),
  MapEntry(30, '1 mois à l\'avance'),
  MapEntry(45, '6 semaines à l\'avance'),
  MapEntry(60, '2 mois à l\'avance'),
  MapEntry(90, '3 mois à l\'avance'),
  MapEntry(120, '4 mois à l\'avance'),
  MapEntry(180, '6 mois à l\'avance'),
  MapEntry(365, '1 an à l\'avance'),
];

/// Délai minimum d'annulation en ligne (mêmes valeurs que le portail et le serveur).
const List<MapEntry<int, String>> kMinCancelOptions = [
  MapEntry(0, 'Jusqu\'à l\'heure du RDV'),
  MapEntry(2, 'Jusqu\'à 2 h avant'),
  MapEntry(4, 'Jusqu\'à 4 h avant'),
  MapEntry(12, 'Jusqu\'à 12 h avant'),
  MapEntry(24, 'Jusqu\'à 24 h avant'),
  MapEntry(48, 'Jusqu\'à 48 h avant'),
];

String _ymd(DateTime d) => DateFormat('yyyy-MM-dd').format(d);
String _hm(TimeOfDay t) =>
    '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
TimeOfDay _parseHm(String s, TimeOfDay fallback) {
  final p = s.split(':');
  if (p.length < 2) return fallback;
  final h = int.tryParse(p[0]), m = int.tryParse(p[1]);
  return (h == null || m == null) ? fallback : TimeOfDay(hour: h, minute: m);
}

String _prettyDate(String ymd, {bool weekday = true}) {
  final d = DateTime.tryParse(ymd);
  if (d == null) return ymd;
  return DateFormat(weekday ? 'EEEE d MMM yyyy' : 'd MMM yyyy', 'fr_FR').format(d);
}

class _SpecialDaysScreenState extends State<SpecialDaysScreen> {
  List<Map<String, dynamic>> _openDates = [];
  List<Map<String, dynamic>> _closedDates = [];
  int _maxAdvance = 0;
  int _minCancel = 0;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _readSalon(ApiService.currentSalon);
    ApiService.getMySalon().then((s) {
      if (mounted && s != null) setState(() => _readSalon(s));
    });
  }

  void _readSalon(Map<String, dynamic>? salon) {
    if (salon == null) return;
    List<Map<String, dynamic>> list(Object? raw) => raw is List
        ? raw.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
    _openDates = list(salon['openDates'])
      ..sort((a, b) => '${a['date']}'.compareTo('${b['date']}'));
    _closedDates = list(salon['closedDates'])
      ..sort((a, b) => '${a['start']}'.compareTo('${b['start']}'));
    final bs = salon['bookingSettings'];
    final raw = bs is Map ? bs['maxAdvanceDays'] : null;
    final v = raw is num ? raw.toInt() : int.tryParse('${raw ?? ''}') ?? 0;
    _maxAdvance = kMaxAdvanceOptions.any((o) => o.key == v) ? v : 0;
    final rawC = bs is Map ? bs['minCancelHours'] : null;
    final c = rawC is num ? rawC.toInt() : int.tryParse('${rawC ?? ''}') ?? 0;
    _minCancel = kMinCancelOptions.any((o) => o.key == c) ? c : 0;
  }

  Future<bool> _save(Map<String, dynamic> updates, String okMsg) async {
    setState(() => _saving = true);
    final ok = await ApiService.updateMySalon(updates);
    if (!mounted) return ok;
    setState(() {
      _saving = false;
      if (ok) _readSalon(ApiService.currentSalon);
    });
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(ok ? okMsg : 'Erreur lors de la sauvegarde')),
    );
    return ok;
  }

  bool _isClosedOn(String ymd) => _closedDates.any((c) =>
      ymd.compareTo('${c['start']}') >= 0 && ymd.compareTo('${c['end'] ?? c['start']}') <= 0);

  // ---------- Ouverture exceptionnelle ----------
  Future<void> _addOpenDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: now,
      firstDate: DateTime(now.year, now.month, now.day),
      lastDate: DateTime(now.year + 2, 12, 31),
      helpText: 'Jour à ouvrir',
    );
    if (picked == null || !mounted) return;
    final date = _ymd(picked);
    final existing = _openDates.where((o) => o['date'] == date).toList();
    final e = existing.isNotEmpty ? existing.first : <String, dynamic>{};
    var open = _parseHm('${e['openTime'] ?? '09:00'}', const TimeOfDay(hour: 9, minute: 0));
    var close = _parseHm('${e['closeTime'] ?? '18:00'}', const TimeOfDay(hour: 18, minute: 0));
    var hasBreak = e['breakStart'] is String && e['breakEnd'] is String;
    var brStart = _parseHm('${e['breakStart'] ?? '12:00'}', const TimeOfDay(hour: 12, minute: 0));
    var brEnd = _parseHm('${e['breakEnd'] ?? '13:00'}', const TimeOfDay(hour: 13, minute: 0));
    final reasonCtrl = TextEditingController(text: '${e['reason'] ?? ''}');

    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: AppTheme.bgCard,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (ctx) => StatefulBuilder(builder: (ctx, setSheet) {
        int m(TimeOfDay t) => t.hour * 60 + t.minute;
        final valid = m(close) > m(open) &&
            (!hasBreak || (m(brEnd) > m(brStart) && m(brStart) >= m(open) && m(brEnd) <= m(close)));
        Widget timeBtn(String label, TimeOfDay t, ValueChanged<TimeOfDay> onPick) => Expanded(
              child: GestureDetector(
                onTap: () async {
                  final p = await showTimePicker(context: ctx, initialTime: t);
                  if (p != null) setSheet(() => onPick(p));
                },
                child: Container(
                  padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 12),
                  decoration: BoxDecoration(
                    color: AppTheme.bgSurface,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: AppTheme.primary.withAlpha(40)),
                  ),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(label, style: GoogleFonts.dmSans(fontSize: 11, color: AppTheme.textMuted)),
                    const SizedBox(height: 2),
                    Text(_hm(t),
                        style: GoogleFonts.outfit(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.primary)),
                  ]),
                ),
              ),
            );
        return Padding(
          padding: EdgeInsets.fromLTRB(20, 20, 20, MediaQuery.of(ctx).viewInsets.bottom + 24),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Ouvrir le ${_prettyDate(date)}',
                style: GoogleFonts.bricolageGrotesque(fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
            const SizedBox(height: 4),
            Text('Seule cette date est ouverte. Vos horaires de la semaine ne changent pas.',
                style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary)),
            if (_isClosedOn(date)) ...[
              const SizedBox(height: 8),
              Text('Attention : cette date est dans vos congés. Le salon reste fermé tant que le congé existe.',
                  style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.error)),
            ],
            const SizedBox(height: 16),
            Row(children: [
              timeBtn('Ouverture', open, (t) => open = t),
              const SizedBox(width: 12),
              timeBtn('Fermeture', close, (t) => close = t),
            ]),
            const SizedBox(height: 8),
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              Text('Pause', style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textPrimary)),
              Switch(
                value: hasBreak,
                onChanged: (v) => setSheet(() => hasBreak = v),
                activeThumbColor: Colors.white,
                activeTrackColor: AppTheme.primary,
              ),
            ]),
            if (hasBreak)
              Row(children: [
                timeBtn('Début pause', brStart, (t) => brStart = t),
                const SizedBox(width: 12),
                timeBtn('Fin pause', brEnd, (t) => brEnd = t),
              ]),
            const SizedBox(height: 12),
            TextField(
              controller: reasonCtrl,
              decoration: const InputDecoration(labelText: 'Motif (optionnel)', hintText: 'Avant Noël…'),
            ),
            if (!valid) ...[
              const SizedBox(height: 8),
              Text('La fermeture doit être après l\'ouverture, et la pause comprise dans les horaires.',
                  style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.error)),
            ],
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: valid ? () => Navigator.pop(ctx, true) : null,
                style: ElevatedButton.styleFrom(
                    backgroundColor: AppTheme.primary, padding: const EdgeInsets.symmetric(vertical: 14)),
                child: Text('Ouvrir ce jour', style: GoogleFonts.dmSans(fontWeight: FontWeight.w600)),
              ),
            ),
          ]),
        );
      }),
    );
    final reason = reasonCtrl.text.trim();
    reasonCtrl.dispose();
    if (ok != true || !mounted) return;
    final entry = <String, dynamic>{
      'date': date,
      'openTime': _hm(open),
      'closeTime': _hm(close),
      'reason': reason,
      if (hasBreak) 'breakStart': _hm(brStart),
      if (hasBreak) 'breakEnd': _hm(brEnd),
    };
    final list = [..._openDates.where((o) => o['date'] != date), entry];
    await _save({'openDates': list}, '✓ ${_prettyDate(date)} ouvert exceptionnellement');
  }

  Future<void> _removeOpenDate(Map<String, dynamic> od) async {
    final list = _openDates.where((o) => o['date'] != od['date']).toList();
    await _save({'openDates': list}, 'Ouverture supprimée');
  }

  // ---------- Congés ----------
  Future<void> _addClosedDates() async {
    final now = DateTime.now();
    final range = await showDateRangePicker(
      context: context,
      firstDate: DateTime(now.year, now.month, now.day),
      lastDate: DateTime(now.year + 2, 12, 31),
      helpText: 'Dates de fermeture',
    );
    if (range == null || !mounted) return;
    final reasonCtrl = TextEditingController();
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Motif (optionnel)'),
        content: TextField(controller: reasonCtrl, decoration: const InputDecoration(hintText: 'Vacances…')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Annuler')),
          TextButton(onPressed: () => Navigator.pop(ctx, reasonCtrl.text.trim()), child: const Text('Ajouter')),
        ],
      ),
    );
    reasonCtrl.dispose();
    if (reason == null || !mounted) return;
    final list = [
      ..._closedDates,
      {'start': _ymd(range.start), 'end': _ymd(range.end), 'reason': reason},
    ]..sort((a, b) => '${a['start']}'.compareTo('${b['start']}'));
    await _save({'closedDates': list}, '✓ Fermeture ajoutée');
  }

  Future<void> _removeClosed(int idx) async {
    final list = [..._closedDates]..removeAt(idx);
    await _save({'closedDates': list}, 'Fermeture supprimée');
  }

  // ---------- UI ----------
  Widget _card({required Widget child}) => Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppTheme.bgCard,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppTheme.border),
        ),
        child: child,
      );

  Widget _sectionHeader(String title, String subtitle, VoidCallback onAdd) => Padding(
        padding: const EdgeInsets.only(top: 20, bottom: 8),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title,
                  style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
              Text(subtitle, style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
            ]),
          ),
          IconButton(
            icon: Icon(Icons.add_circle_outline, color: AppTheme.primary),
            onPressed: _saving ? null : onAdd,
          ),
        ]),
      );

  Widget _empty(String text) => _card(
        child: Text(text, style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textMuted)),
      );

  @override
  Widget build(BuildContext context) {
    final today = _ymd(DateTime.now());
    final upcomingOpen = _openDates.where((o) => '${o['date']}'.compareTo(today) >= 0).toList();
    return Scaffold(
      appBar: AppBar(title: const Text('Jours spéciaux & réservation')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
        children: [
          // Limite de réservation
          Padding(
            padding: const EdgeInsets.only(top: 12, bottom: 8),
            child: Text('Réservation en ligne',
                style: GoogleFonts.dmSans(fontSize: 16, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
          ),
          _card(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Les clients peuvent réserver jusqu\'à',
                  style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary)),
              DropdownButton<int>(
                value: _maxAdvance,
                isExpanded: true,
                underline: const SizedBox.shrink(),
                items: kMaxAdvanceOptions
                    .map((o) => DropdownMenuItem<int>(
                          value: o.key,
                          child: Text(o.value,
                              style: GoogleFonts.dmSans(fontSize: 15, color: AppTheme.textPrimary)),
                        ))
                    .toList(),
                onChanged: _saving
                    ? null
                    : (v) {
                        if (v == null || v == _maxAdvance) return;
                        final label = kMaxAdvanceOptions.firstWhere((o) => o.key == v).value;
                        _save({'bookingSettings': {'maxAdvanceDays': v}}, '✓ Réservation : ${label.toLowerCase()}');
                      },
              ),
              Text(
                  'Ex. 2 mois : personne ne peut réserver dans 3 mois. Vous pouvez toujours ajouter un rendez-vous plus loin vous-même.',
                  style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
            ]),
          ),
          _card(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Les clients peuvent annuler en ligne',
                  style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary)),
              DropdownButton<int>(
                value: _minCancel,
                isExpanded: true,
                underline: const SizedBox.shrink(),
                items: kMinCancelOptions
                    .map((o) => DropdownMenuItem<int>(
                          value: o.key,
                          child: Text(o.value,
                              style: GoogleFonts.dmSans(fontSize: 15, color: AppTheme.textPrimary)),
                        ))
                    .toList(),
                onChanged: _saving
                    ? null
                    : (v) {
                        if (v == null || v == _minCancel) return;
                        final label = kMinCancelOptions.firstWhere((o) => o.key == v).value;
                        _save({'bookingSettings': {'minCancelHours': v}}, '✓ Annulation : ${label.toLowerCase()}');
                      },
              ),
              Text(
                  'Ex. 24 h : un client ne peut plus annuler la veille pour le lendemain, le site lui demande de vous appeler ou de vous écrire sur WhatsApp. Vous pouvez toujours annuler vous-même.',
                  style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
            ]),
          ),

          // Ouvertures exceptionnelles
          _sectionHeader('Ouvertures exceptionnelles', 'Ouvrir une date où vous êtes fermé d\'habitude', _addOpenDate),
          if (upcomingOpen.isEmpty) _empty('Aucune ouverture exceptionnelle à venir'),
          for (final od in upcomingOpen)
            _card(
              child: Row(children: [
                Icon(Icons.event_available_rounded, color: AppTheme.success, size: 22),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(_prettyDate('${od['date']}'),
                        style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                    Text(
                      '${od['openTime']} - ${od['closeTime']}'
                      '${od['breakStart'] is String ? ' · pause ${od['breakStart']}-${od['breakEnd']}' : ''}'
                      '${'${od['reason'] ?? ''}'.isNotEmpty ? ' · ${od['reason']}' : ''}',
                      style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textSecondary),
                    ),
                  ]),
                ),
                IconButton(
                  icon: Icon(Icons.delete_outline_rounded, color: AppTheme.error),
                  onPressed: _saving ? null : () => _removeOpenDate(od),
                ),
              ]),
            ),

          // Congés
          _sectionHeader('Congés & fermetures', 'Vacances, jours fériés…', _addClosedDates),
          if (_closedDates.where((c) => '${c['end'] ?? c['start']}'.compareTo(today) >= 0).isEmpty)
            _empty('Aucune fermeture à venir'),
          for (var i = 0; i < _closedDates.length; i++)
            if ('${_closedDates[i]['end'] ?? _closedDates[i]['start']}'.compareTo(today) >= 0)
              _card(
                child: Row(children: [
                  Icon(Icons.beach_access_rounded, color: AppTheme.warning, size: 22),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(
                        _closedDates[i]['start'] == (_closedDates[i]['end'] ?? _closedDates[i]['start'])
                            ? _prettyDate('${_closedDates[i]['start']}')
                            : '${_prettyDate('${_closedDates[i]['start']}', weekday: false)} → ${_prettyDate('${_closedDates[i]['end']}', weekday: false)}',
                        style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.textPrimary),
                      ),
                      Text(
                        '${_closedDates[i]['reason'] ?? ''}'.isNotEmpty
                            ? '${_closedDates[i]['reason']}'
                            : 'Fermeture exceptionnelle',
                        style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textSecondary),
                      ),
                    ]),
                  ),
                  IconButton(
                    icon: Icon(Icons.delete_outline_rounded, color: AppTheme.error),
                    onPressed: _saving ? null : () => _removeClosed(i),
                  ),
                ]),
              ),
        ],
      ),
    );
  }
}
