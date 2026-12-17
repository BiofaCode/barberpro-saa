import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import '../models/booking_model.dart';
import '../theme/app_theme.dart';
import 'api_service.dart';

/// Heures libres d'un jour, pour la création manuelle et la reprogrammation.
///
/// Calculées par le serveur (`GET /free-slots`) avec EXACTEMENT les mêmes
/// règles que la réservation en ligne : horaires, pause, RDV, blocages,
/// pas du salon et « trou minimum » (Réglages → Réservation en ligne).
/// - [slots]  : les heures proposées aussi aux clients sur le site ;
/// - [others] : les autres heures libres (toutes les 15 min) qui laisseraient
///   un petit trou — affichées à part, pour les exceptions.
/// Si le serveur ne répond pas, calcul local de secours (sans trou minimum).
class FreeSlots {
  final List<TimeOfDay> slots;
  final List<TimeOfDay> others;
  final bool closed;
  const FreeSlots(this.slots, {this.closed = false, this.others = const []});

  static List<TimeOfDay> _parseTimes(Object? raw) => raw is List
      ? raw
          .map(_toMin)
          .where((m) => m >= 0)
          .map((m) => TimeOfDay(hour: m ~/ 60, minute: m % 60))
          .toList()
      : <TimeOfDay>[];

  static const _days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

  static int _toMin(Object? t) {
    final p = (t?.toString() ?? '').split(':');
    if (p.length < 2) return -1;
    return (int.tryParse(p[0]) ?? 0) * 60 + (int.tryParse(p[1]) ?? 0);
  }

  static Future<FreeSlots> load({
    required DateTime day,
    required int durationMin,
    String? employeeId,
    String? excludeBookingId,
  }) async {
    final dateStr = DateFormat('yyyy-MM-dd').format(day);
    final server = await ApiService.getFreeSlots(
      date: dateStr,
      duration: durationMin <= 0 ? 30 : durationMin,
      employeeId: employeeId,
      excludeBookingId: excludeBookingId,
    );
    if (server != null && server['slots'] is List) {
      return FreeSlots(
        _parseTimes(server['slots']),
        others: _parseTimes(server['others']),
        closed: server['closed'] == true,
      );
    }
    return _loadLocal(
        day: day, durationMin: durationMin, employeeId: employeeId, excludeBookingId: excludeBookingId);
  }

  /// Secours hors ligne / ancien serveur.
  static Future<FreeSlots> _loadLocal({
    required DateTime day,
    required int durationMin,
    String? employeeId,
    String? excludeBookingId,
  }) async {
    final dateStr = DateFormat('yyyy-MM-dd').format(day);
    // Le salon est déjà en mémoire depuis la connexion : pas d'appel réseau en plus.
    final results = await Future.wait([
      ApiService.currentSalon != null
          ? Future.value(ApiService.currentSalon)
          : ApiService.getMySalon(),
      ApiService.getMyBookings(date: dateStr),
      ApiService.getBlocks(from: dateStr, to: dateStr),
    ]);
    final salon = results[0] as Map<String, dynamic>?;
    final bookings = results[1] as List<BookingModel>;
    final blocks = results[2] as List<Map<String, dynamic>>;

    int open = 7 * 60, close = 21 * 60; // repli si horaires inconnus
    List<int>? pause; // pause de midi du jour (breakStart / breakEnd)
    // Ouverture exceptionnelle de cette date (Réglages → Jours spéciaux), sinon l'horaire de la semaine.
    final opens = salon?['openDates'];
    final special = opens is List
        ? opens.whereType<Map>().where((o) => o['date'] == dateStr).toList()
        : const <Map>[];
    if (salon != null && (special.isNotEmpty || salon['hours'] is Map)) {
      final h = special.isNotEmpty ? special.first : (salon['hours'] as Map)[_days[day.weekday - 1]];
      final isOpen = h is Map &&
          (h['open'] == true || (h['open'] is String && (h['open'] as String).isNotEmpty));
      if (!isOpen) return const FreeSlots([], closed: true);
      final o = _toMin(h['openTime'] ?? (h['open'] is String ? h['open'] : null));
      final c = _toMin(h['closeTime'] ?? h['close']);
      if (o >= 0 && c > o) {
        open = o;
        close = c;
      }
      final ps = _toMin(h['breakStart']), pe = _toMin(h['breakEnd']);
      if (ps >= 0 && pe > ps) pause = [ps, pe];
    }

    bool otherEmployee(String? other) =>
        employeeId != null && other != null && other.isNotEmpty && other != employeeId;

    final busy = <List<int>>[];
    for (final b in bookings) {
      if (b.id == excludeBookingId) continue;
      if (b.status == BookingStatus.cancelled || b.status == BookingStatus.noShow) continue;
      if (b.dateTime.year != day.year || b.dateTime.month != day.month || b.dateTime.day != day.day) continue;
      if (otherEmployee(b.employeeId)) continue;
      final s = b.dateTime.hour * 60 + b.dateTime.minute;
      busy.add([s, s + b.durationMinutes]);
    }
    for (final bl in blocks) {
      if (bl['date'] != dateStr) continue;
      if (otherEmployee(bl['employeeId']?.toString())) continue;
      final s = _toMin(bl['startTime']), e = _toMin(bl['endTime']);
      if (s >= 0 && e > s) busy.add([s, e]);
    }

    if (pause != null) busy.add(pause);

    final now = DateTime.now();
    final isToday = day.year == now.year && day.month == now.month && day.day == now.day;
    final nowMin = now.hour * 60 + now.minute;
    final dur = durationMin <= 0 ? 30 : durationMin;
    // Même pas que le site (Réglages → Réservation en ligne), sinon 30 min.
    final bs = salon?['bookingSettings'];
    final rawStep = bs is Map ? bs['slotInterval'] : null;
    final parsed = rawStep is num ? rawStep.toInt() : int.tryParse('${rawStep ?? ''}');
    final step = (parsed != null && parsed >= 5 && parsed <= 120) ? parsed : 30;
    final starts = <int>{};
    for (int t = open; t + dur <= close; t += step) {
      starts.add(t);
    }
    for (final b in busy) {
      starts.add(b[1]);
    }
    final out = starts
        .where((t) =>
            t >= open &&
            t + dur <= close &&
            !(isToday && t <= nowMin) &&
            !busy.any((b) => t < b[1] && t + dur > b[0]))
        .toList()
      ..sort();
    return FreeSlots(out.map((t) => TimeOfDay(hour: t ~/ 60, minute: t % 60)).toList());
  }
}

/// Encadré bien visible quand aucune heure n'est proposée.
class NoSlotsNotice extends StatelessWidget {
  final bool closed;
  const NoSlotsNotice({super.key, required this.closed});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.symmetric(vertical: 8),
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 28),
      decoration: BoxDecoration(
        color: AppTheme.error.withAlpha(18),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppTheme.error.withAlpha(60)),
      ),
      child: Column(children: [
        Icon(closed ? Icons.store_mall_directory_outlined : Icons.event_busy_rounded,
            size: 40, color: AppTheme.error),
        const SizedBox(height: 12),
        Text(closed ? 'Salon fermé ce jour-là' : 'Aucun créneau libre',
            textAlign: TextAlign.center,
            style: GoogleFonts.bricolageGrotesque(
                fontSize: 18, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
        const SizedBox(height: 6),
        Text('Choisis une autre date.',
            textAlign: TextAlign.center,
            style: GoogleFonts.dmSans(fontSize: 14, color: AppTheme.textSecondary)),
      ]),
    );
  }
}

/// Grille des heures libres : d'abord celles du site, puis (à part, en gris)
/// les autres heures libres qui laisseraient un petit trou dans le planning.
class FreeSlotsGrid extends StatelessWidget {
  final FreeSlots data;
  final TimeOfDay current;
  final DateTime selectedDate;
  final double maxHeight;
  const FreeSlotsGrid({
    super.key,
    required this.data,
    required this.current,
    required this.selectedDate,
    required this.maxHeight,
  });

  Widget _grid(BuildContext context, List<TimeOfDay> times, {required bool muted}) {
    final now = DateTime.now();
    final isToday = selectedDate.year == now.year &&
        selectedDate.month == now.month &&
        selectedDate.day == now.day;
    return GridView.builder(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 4,
        mainAxisSpacing: 8,
        crossAxisSpacing: 8,
        childAspectRatio: 2.2,
      ),
      itemCount: times.length,
      itemBuilder: (ctx, i) {
        final slot = times[i];
        final isSelected = slot.hour == current.hour && slot.minute == current.minute;
        final isPast = isToday &&
            DateTime(now.year, now.month, now.day, slot.hour, slot.minute).isBefore(now);
        return GestureDetector(
          onTap: isPast ? null : () => Navigator.pop(context, slot),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 150),
            decoration: BoxDecoration(
              color: isSelected
                  ? AppTheme.primary
                  : muted
                      ? Colors.transparent
                      : AppTheme.bgSurface,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: isSelected ? AppTheme.primary : AppTheme.border),
            ),
            child: Center(
              child: Text(
                '${slot.hour.toString().padLeft(2, '0')}:${slot.minute.toString().padLeft(2, '0')}',
                style: GoogleFonts.dmSans(
                  fontSize: 13,
                  fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                  color: isSelected
                      ? Colors.white
                      : (isPast || muted)
                          ? AppTheme.textMuted
                          : AppTheme.textPrimary,
                ),
              ),
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final hasMain = data.slots.isNotEmpty;
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: maxHeight),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (hasMain) _grid(context, data.slots, muted: false),
            if (!hasMain)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text('Aucune heure sans trou ce jour-là.',
                    style: GoogleFonts.dmSans(fontSize: 13, color: AppTheme.textSecondary)),
              ),
            if (data.others.isNotEmpty) ...[
              const SizedBox(height: 18),
              Text('Autres heures libres',
                  style: GoogleFonts.dmSans(
                      fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.textSecondary)),
              const SizedBox(height: 2),
              Text('Pas proposées aux clients : elles laisseraient un petit trou.',
                  style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted)),
              const SizedBox(height: 10),
              _grid(context, data.others, muted: true),
            ],
          ],
        ),
      ),
    );
  }
}
