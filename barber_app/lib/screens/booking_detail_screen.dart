import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../theme/app_text.dart';
import '../theme/app_theme.dart';
import '../models/booking_model.dart';
import '../services/api_service.dart';
import '../services/free_slots.dart';

/// Affiche les détails d'un RDV dans un bottom sheet.
/// Usage: await BookingDetailSheet.show(context, booking);
class BookingDetailSheet extends StatefulWidget {
  final BookingModel booking;

  const BookingDetailSheet({super.key, required this.booking});

  static Future<void> show(BuildContext context, BookingModel booking) {
    return showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      useSafeArea: true,
      builder: (_) => BookingDetailSheet(booking: booking),
    );
  }

  @override
  State<BookingDetailSheet> createState() => _BookingDetailSheetState();
}

class _BookingDetailSheetState extends State<BookingDetailSheet> {
  late BookingStatus _currentStatus;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _currentStatus = widget.booking.status;
  }

  Future<void> _changeStatus(BookingStatus newStatus) async {
    HapticFeedback.mediumImpact();
    setState(() => _saving = true);
    final statusStr = widget.booking.copyWith(status: newStatus).statusString;
    await ApiService.updateBookingStatus(widget.booking.id, statusStr);
    if (mounted) setState(() { _currentStatus = newStatus; _saving = false; });
  }

  Future<void> _reschedule() async {
    final now = DateTime.now();
    final currentDt = widget.booking.dateTime;

    final pickedDate = await showDatePicker(
      context: context,
      initialDate: currentDt.isAfter(now) ? currentDt : now,
      firstDate: now,
      lastDate: now.add(const Duration(days: 365)),
      builder: (ctx, child) => Theme(
        data: Theme.of(ctx).copyWith(
          colorScheme: ColorScheme.light(
            primary: AppTheme.primary,
            onPrimary: AppTheme.onPrimary,
            surface: AppTheme.bgCard,
            onSurface: AppTheme.textPrimary,
          ),
        ),
        child: child!,
      ),
    );
    if (pickedDate == null || !mounted) return;

    // La fenêtre s'ouvre tout de suite ; les heures libres se chargent dedans.
    final slotsFuture = FreeSlots.load(
      day: pickedDate,
      durationMin: widget.booking.durationMinutes,
      employeeId: widget.booking.employeeId,
      excludeBookingId: widget.booking.id,
    );
    final pickedTime = await showModalBottomSheet<TimeOfDay>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _RescheduleTimeSheet(
        slotsFuture: slotsFuture,
        current: TimeOfDay(hour: currentDt.hour, minute: currentDt.minute),
        selectedDate: pickedDate,
      ),
    );
    if (pickedTime == null || !mounted) return;

    setState(() => _saving = true);
    final dateStr = DateFormat('yyyy-MM-dd').format(pickedDate);
    final timeStr =
        '${pickedTime.hour.toString().padLeft(2, '0')}:${pickedTime.minute.toString().padLeft(2, '0')}';

    final ok = await ApiService.rescheduleBooking(widget.booking.id, dateStr, timeStr);
    if (!mounted) return;
    setState(() => _saving = false);
    if (ok) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('RDV reprogrammé au $dateStr à $timeStr',
              style: AppText.label.copyWith(color: Colors.white)),
          backgroundColor: AppTheme.success,
          behavior: SnackBarBehavior.floating,
        ),
      );
      Navigator.of(context).pop();
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Erreur lors du reprogrammation',
              style: AppText.label.copyWith(color: Colors.white)),
          backgroundColor: AppTheme.error,
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  void _showCancelDialog() {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppTheme.bgCard,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.rLg)),
        title: Text('Annuler le rendez-vous ?', style: AppText.heading),
        content: Text(
          'Le client sera notifié de l\'annulation.',
          style: AppText.body.copyWith(color: AppTheme.textSecondary),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: Text('Garder', style: AppText.label.copyWith(
                fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
          ),
          ElevatedButton(
            onPressed: () {
              Navigator.of(ctx).pop();
              _changeStatus(BookingStatus.cancelled);
            },
            style: ElevatedButton.styleFrom(
                backgroundColor: AppTheme.error, foregroundColor: Colors.white),
            child: const Text('Annuler le RDV'),
          ),
        ],
      ),
    );
  }

  Future<void> _launch(String url, String fallback) async {
    try {
      final uri = Uri.parse(url);
      if (await canLaunchUrl(uri)) {
        await launchUrl(uri);
      } else if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(fallback)));
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(fallback)));
      }
    }
  }

  /// Status colour used as text (chip label): status tokens only, never the
  /// salon colour, which may be too light to read on white.
  Color get _statusColor {
    switch (_currentStatus) {
      case BookingStatus.pending:    return AppTheme.warning;
      case BookingStatus.confirmed:  return AppTheme.success;
      case BookingStatus.inProgress: return AppTheme.textPrimary;
      case BookingStatus.completed:  return AppTheme.textMuted;
      case BookingStatus.cancelled:  return AppTheme.error;
    }
  }

  @override
  Widget build(BuildContext context) {
    final b = widget.booking;
    final timeStr    = DateFormat('HH:mm').format(b.dateTime);
    final endTimeStr = DateFormat('HH:mm').format(b.endTime);
    final dateStr    = _capitalize(DateFormat('EEEE d MMMM yyyy', 'fr_FR').format(b.dateTime));

    final isPast = b.endTime.isBefore(DateTime.now());
    final canStart     = (_currentStatus == BookingStatus.confirmed || _currentStatus == BookingStatus.pending) && !isPast;
    final canComplete  = _currentStatus == BookingStatus.inProgress || (_currentStatus == BookingStatus.confirmed && !isPast);
    final canCancel    = _currentStatus != BookingStatus.cancelled && _currentStatus != BookingStatus.completed;
    final canReschedule = _currentStatus != BookingStatus.cancelled && _currentStatus != BookingStatus.completed;

    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.85,
      minChildSize: 0.5,
      maxChildSize: 0.95,
      builder: (_, scrollController) => Container(
        decoration: const BoxDecoration(
          color: AppTheme.bgMain,
          borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.rLg)),
        ),
        child: Column(
          children: [
            // Drag handle
            Container(
              margin: const EdgeInsets.only(top: 12, bottom: 4),
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: AppTheme.borderDark,
                borderRadius: BorderRadius.circular(2),
              ),
            ),

            // Header bar
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 12, 4),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'Détails du rendez-vous',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppText.heading,
                    ),
                  ),
                  if (_saving)
                    SizedBox(
                      width: 20, height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2, color: AppTheme.primary),
                    )
                  else
                    // More actions popup
                    PopupMenuButton<String>(
                      icon: const Icon(Icons.more_horiz_rounded, color: AppTheme.textSecondary),
                      color: AppTheme.bgCard,
                      elevation: 2,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(AppTheme.rMd),
                        side: const BorderSide(color: AppTheme.border),
                      ),
                      onSelected: (val) {
                        if (val == 'start')    _changeStatus(BookingStatus.inProgress);
                        if (val == 'complete') _changeStatus(BookingStatus.completed);
                        if (val == 'confirm')  _changeStatus(BookingStatus.confirmed);
                        if (val == 'cancel')   _showCancelDialog();
                        if (val == 'reschedule') _reschedule();
                      },
                      itemBuilder: (_) => [
                        if (_currentStatus == BookingStatus.pending)
                          _menuItem('confirm',   Icons.check_circle_outline_rounded, 'Confirmer', AppTheme.textSecondary),
                        if (canStart)
                          _menuItem('start',     Icons.play_circle_outline_rounded, 'Commencer', AppTheme.textSecondary),
                        if (_currentStatus == BookingStatus.inProgress)
                          _menuItem('complete',  Icons.task_alt_rounded, 'Terminer', AppTheme.textSecondary),
                        if (canReschedule)
                          _menuItem('reschedule', Icons.edit_calendar_outlined, 'Reprogrammer', AppTheme.textSecondary),
                        if (canCancel)
                          _menuItem('cancel',    Icons.cancel_outlined, 'Annuler le RDV', AppTheme.error),
                      ],
                    ),
                  const SizedBox(width: 4),
                  GestureDetector(
                    onTap: () => Navigator.of(context).pop(),
                    child: Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(
                        color: AppTheme.bgSurface,
                        borderRadius: BorderRadius.circular(AppTheme.rSm),
                      ),
                      child: const Icon(Icons.close_rounded, size: 18, color: AppTheme.textSecondary),
                    ),
                  ),
                ],
              ),
            ),

            // Scrollable content
            Expanded(
              child: ListView(
                controller: scrollController,
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
                children: [
                  // ── Service card ──────────────────────────────
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: AppTheme.bgCard,
                      borderRadius: BorderRadius.circular(AppTheme.rMd),
                      border: Border.all(color: AppTheme.border),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 48, height: 48,
                          decoration: BoxDecoration(
                            color: AppTheme.bgSurface,
                            borderRadius: BorderRadius.circular(AppTheme.rSm),
                          ),
                          child: Center(
                            child: Text(b.serviceIcon, style: const TextStyle(fontSize: 22)),
                          ),
                        ),
                        const SizedBox(width: 16),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                b.serviceName,
                                style: AppText.heading,
                              ),
                              const SizedBox(height: 4),
                              Text(
                                '$timeStr — $endTimeStr · ${b.durationMinutes} min',
                                style: AppText.num(AppText.label).copyWith(
                                    fontWeight: FontWeight.w400, color: AppTheme.textSecondary),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                dateStr,
                                style: AppText.caption,
                              ),
                            ],
                          ),
                        ),
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(
                              '${b.price.toInt()} CHF',
                              maxLines: 1,
                              style: AppText.num(AppText.heading).copyWith(fontWeight: FontWeight.w700),
                            ),
                            const SizedBox(height: 6),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                              decoration: BoxDecoration(
                                color: _statusColor.withAlpha(14),
                                borderRadius: BorderRadius.circular(AppTheme.rSm),
                              ),
                              child: Text(
                                _currentStatus.label,
                                maxLines: 1,
                                style: AppText.caption.copyWith(
                                  fontWeight: FontWeight.w600,
                                  color: _statusColor,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),

                  const SizedBox(height: 12),

                  // ── Client card ───────────────────────────────
                  _buildCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _sectionLabel('Client'),
                        const SizedBox(height: 12),
                        Row(
                          children: [
                            Container(
                              width: 44, height: 44,
                              decoration: BoxDecoration(
                                color: AppTheme.bgSurface,
                                borderRadius: BorderRadius.circular(AppTheme.rMd),
                              ),
                              child: Center(
                                child: Text(
                                  b.clientName.isNotEmpty ? b.clientName[0].toUpperCase() : '?',
                                  style: AppText.heading.copyWith(color: AppTheme.textSecondary),
                                ),
                              ),
                            ),
                            const SizedBox(width: 14),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(b.clientName,
                                      style: AppText.body.copyWith(fontWeight: FontWeight.w600)),
                                  if (b.clientEmail.isNotEmpty)
                                    Text(b.clientEmail,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: AppText.caption),
                                ],
                              ),
                            ),
                          ],
                        ),
                        if (b.clientPhone.isNotEmpty) ...[
                          const SizedBox(height: 14),
                          const Divider(height: 1),
                          const SizedBox(height: 14),
                          // Contact buttons
                          Row(
                            children: [
                              _contactBtn(Icons.phone_outlined, 'Appeler', AppTheme.textPrimary,
                                  () => _launch('tel:${b.clientPhone}', b.clientPhone)),
                              const SizedBox(width: 8),
                              _contactBtn(Icons.sms_outlined, 'SMS', AppTheme.textPrimary,
                                  () => _launch('sms:${b.clientPhone}', b.clientPhone)),
                              const SizedBox(width: 8),
                              if (b.clientEmail.isNotEmpty)
                                _contactBtn(Icons.mail_outline_rounded, 'Email', AppTheme.textPrimary,
                                    () => _launch('mailto:${b.clientEmail}', b.clientEmail)),
                            ],
                          ),
                        ],
                        if (b.notes != null && b.notes!.isNotEmpty) ...[
                          const SizedBox(height: 14),
                          const Divider(height: 1),
                          const SizedBox(height: 12),
                          _infoRow(Icons.notes_rounded, 'Notes', b.notes!),
                        ],
                      ],
                    ),
                  ),

                  const SizedBox(height: 12),

                  // ── Action buttons ────────────────────────────
                  if (canStart || canComplete || canCancel || canReschedule)
                    _buildCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _sectionLabel('Actions'),
                          const SizedBox(height: 12),
                          if (canStart)
                            _actionBtn(
                              icon: Icons.play_arrow_rounded,
                              label: 'Commencer le RDV',
                              color: AppTheme.primary,
                              onTap: () => _changeStatus(BookingStatus.inProgress),
                            ),
                          if (_currentStatus == BookingStatus.inProgress) ...[
                            _actionBtn(
                              icon: Icons.task_alt_rounded,
                              label: 'Terminer le RDV',
                              color: AppTheme.primary,
                              onTap: () => _changeStatus(BookingStatus.completed),
                            ),
                          ],
                          if (_currentStatus == BookingStatus.pending)
                            _actionBtn(
                              icon: Icons.check_circle_outline_rounded,
                              label: 'Confirmer le RDV',
                              color: AppTheme.primary,
                              onTap: () => _changeStatus(BookingStatus.confirmed),
                            ),
                          if (canReschedule) ...[
                            if (canStart || _currentStatus == BookingStatus.inProgress || _currentStatus == BookingStatus.pending)
                              const SizedBox(height: 8),
                            _actionBtn(
                              icon: Icons.edit_calendar_outlined,
                              label: 'Reprogrammer',
                              color: AppTheme.textPrimary,
                              onTap: _reschedule,
                              outlined: true,
                            ),
                          ],
                          if (canCancel) ...[
                            const SizedBox(height: 8),
                            _actionBtn(
                              icon: Icons.cancel_outlined,
                              label: 'Annuler le rendez-vous',
                              color: AppTheme.error,
                              onTap: _showCancelDialog,
                              outlined: true,
                            ),
                          ],
                        ],
                      ),
                    ),

                  const SizedBox(height: 12),

                  // ── Info details ──────────────────────────────
                  _buildCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _sectionLabel('Informations'),
                        const SizedBox(height: 12),
                        _infoRow(Icons.calendar_today_rounded, 'Date', dateStr),
                        const SizedBox(height: 10),
                        _infoRow(Icons.access_time_rounded, 'Horaire', '$timeStr → $endTimeStr · ${b.durationMinutes} min'),
                        const SizedBox(height: 10),
                        _infoRow(Icons.tag_rounded, 'ID réservation',
                            b.id.length > 12 ? '…${b.id.substring(b.id.length - 12)}' : b.id),
                        const SizedBox(height: 10),
                        _infoRow(Icons.schedule_rounded, 'Créé le',
                            DateFormat('dd/MM/yyyy HH:mm').format(b.createdAt)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildCard({required Widget child}) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.circular(AppTheme.rMd),
        border: Border.all(color: AppTheme.border),
      ),
      child: child,
    );
  }

  Widget _sectionLabel(String text) {
    return Text(
      text,
      style: AppText.label.copyWith(
        fontWeight: FontWeight.w600,
        color: AppTheme.textSecondary,
      ),
    );
  }

  Widget _infoRow(IconData icon, String label, String value) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 16, color: AppTheme.textMuted),
        const SizedBox(width: 10),
        SizedBox(
          width: 100,
          child: Text(label,
              style: AppText.label.copyWith(
                  fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
        ),
        Expanded(
          child: Text(value,
              style: AppText.label),
        ),
      ],
    );
  }

  Widget _contactBtn(IconData icon, String label, Color color, VoidCallback onTap) {
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: BoxDecoration(
            color: AppTheme.bgCard,
            borderRadius: BorderRadius.circular(AppTheme.rMd),
            border: Border.all(color: AppTheme.border),
          ),
          child: Column(
            children: [
              Icon(icon, color: color, size: 20),
              const SizedBox(height: 5),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(label,
                    maxLines: 1,
                    style: AppText.caption.copyWith(
                        fontWeight: FontWeight.w600, color: color)),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _actionBtn({
    required IconData icon,
    required String label,
    required Color color,
    required VoidCallback onTap,
    bool outlined = false,
  }) {
    // Filled = primary action (salon colour, text by luminance);
    // outlined = secondary action (neutral border, coloured label).
    final fg = outlined ? color : AppTheme.onColor(color);
    return GestureDetector(
      onTap: _saving ? null : onTap,
      child: Container(
        width: double.infinity,
        constraints: const BoxConstraints(minHeight: 48),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
        decoration: BoxDecoration(
          color: outlined ? AppTheme.bgCard : color,
          borderRadius: BorderRadius.circular(AppTheme.rMd),
          border: Border.all(color: outlined ? AppTheme.border : color),
        ),
        child: Row(
          children: [
            Icon(icon, color: fg, size: 20),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                label,
                style: AppText.body.copyWith(
                  fontWeight: FontWeight.w600,
                  color: fg,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  PopupMenuItem<String> _menuItem(String value, IconData icon, String label, Color color) {
    return PopupMenuItem(
      value: value,
      child: Row(children: [
        Icon(icon, size: 18, color: color),
        const SizedBox(width: 10),
        Text(label, style: AppText.body),
      ]),
    );
  }

  String _capitalize(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);
}

// ── Reschedule time picker ────────────────────────────────────────────────────

class _RescheduleTimeSheet extends StatelessWidget {
  final Future<FreeSlots> slotsFuture;
  final TimeOfDay current;
  final DateTime selectedDate;

  const _RescheduleTimeSheet({
    required this.slotsFuture,
    required this.current,
    required this.selectedDate,
  });

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final isToday = selectedDate.year == now.year &&
        selectedDate.month == now.month &&
        selectedDate.day == now.day;

    return Container(
      decoration: const BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.rLg)),
      ),
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 36, height: 4,
            decoration: BoxDecoration(
              color: AppTheme.borderDark,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(height: 16),
          Text('Choisir un créneau', style: AppText.heading),
          const SizedBox(height: 4),
          Text(DateFormat('EEEE d MMMM', 'fr_FR').format(selectedDate),
              style: AppText.label.copyWith(
                  fontWeight: FontWeight.w400, color: AppTheme.textMuted)),
          const SizedBox(height: 16),
          FutureBuilder<FreeSlots>(
            future: slotsFuture,
            builder: (context, snap) {
              if (!snap.hasData) {
                return const Padding(
                  padding: EdgeInsets.symmetric(vertical: 40),
                  child: Center(child: CircularProgressIndicator()),
                );
              }
              final slots = snap.data!.slots;
              if (slots.isEmpty) return NoSlotsNotice(closed: snap.data!.closed);
              return ConstrainedBox(
            constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.55),
            child: GridView.builder(
            shrinkWrap: true,
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 4,
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              childAspectRatio: 2.2,
            ),
            itemCount: slots.length,
            itemBuilder: (ctx, i) {
              final slot = slots[i];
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
                        : isPast
                            ? AppTheme.bgSurface
                            : AppTheme.bgCard,
                    borderRadius: BorderRadius.circular(AppTheme.rSm),
                    border: Border.all(
                      color: isSelected ? AppTheme.primary : AppTheme.border,
                    ),
                  ),
                  child: Center(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        '${slot.hour.toString().padLeft(2, '0')}:${slot.minute.toString().padLeft(2, '0')}',
                        maxLines: 1,
                        style: AppText.num(AppText.label).copyWith(
                          fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                          color: isSelected
                              ? AppTheme.onPrimary
                              : isPast
                                  ? AppTheme.textMuted
                                  : AppTheme.textPrimary,
                        ),
                      ),
                    ),
                  ),
                ),
              );
            },
          ),
          );
            },
          ),
        ],
      ),
    );
  }
}

// Backward-compat alias so existing Navigator.push calls still compile
// until they're migrated to BookingDetailSheet.show()
class BookingDetailScreen extends StatelessWidget {
  final BookingModel booking;
  final Function(BookingStatus)? onStatusChanged;

  const BookingDetailScreen({
    super.key,
    required this.booking,
    this.onStatusChanged,
  });

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.bgMain,
      body: SafeArea(
        child: BookingDetailSheet(booking: booking),
      ),
    );
  }
}
