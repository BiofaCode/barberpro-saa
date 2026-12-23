import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../theme/app_theme.dart';
import '../widgets/booking_card.dart';
import '../widgets/initials_avatar.dart';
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
  late bool _late;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _currentStatus = widget.booking.status;
    _late = widget.booking.late;
  }

  Future<void> _toggleLate() async {
    HapticFeedback.mediumImpact();
    setState(() => _saving = true);
    final ok = await ApiService.setBookingLate(widget.booking.id, !_late);
    if (!mounted) return;
    setState(() { if (ok) _late = !_late; _saving = false; });
    if (!ok) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Erreur, réessayez', style: AppTheme.body()), backgroundColor: AppTheme.error),
      );
    }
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
              style: AppTheme.body()),
          backgroundColor: AppTheme.success,
          behavior: SnackBarBehavior.floating,
        ),
      );
      Navigator.of(context).pop();
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Erreur lors du reprogrammation',
              style: AppTheme.body()),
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
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.radiusSmall)),
        title: Text('Annuler le rendez-vous ?',
            style: AppTheme.display(
                fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
        content: Text(
          'Le client sera notifié de l\'annulation.',
          style: AppTheme.body(color: AppTheme.textSecondary),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: Text('Garder', style: AppTheme.body(color: AppTheme.textSecondary)),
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

  Color get _statusColor => bookingStatusColor(_currentStatus);

  @override
  Widget build(BuildContext context) {
    final b = widget.booking;
    final timeStr    = DateFormat('HH:mm').format(b.dateTime);
    final endTimeStr = DateFormat('HH:mm').format(b.endTime);
    final dateStr    = _capitalize(DateFormat('EEEE d MMMM yyyy', 'fr_FR').format(b.dateTime));

    final isPast = b.endTime.isBefore(DateTime.now());
    final canStart     = (_currentStatus == BookingStatus.confirmed || _currentStatus == BookingStatus.pending) && !isPast;
    final canComplete  = _currentStatus == BookingStatus.inProgress || (_currentStatus == BookingStatus.confirmed && !isPast);
    final isGone = _currentStatus == BookingStatus.cancelled || _currentStatus == BookingStatus.noShow;
    final canCancel    = !isGone && _currentStatus != BookingStatus.completed;
    final canReschedule = !isGone && _currentStatus != BookingStatus.completed;
    // Absent / en retard : possible dès l'heure du RDV (même s'il est déjà passé en « Terminé »).
    final hasStarted = !b.dateTime.isAfter(DateTime.now());
    final canNoShow = hasStarted && !isGone;
    final canLate = hasStarted && !isGone;

    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.85,
      minChildSize: 0.5,
      maxChildSize: 0.95,
      builder: (_, scrollController) => Container(
        decoration: const BoxDecoration(
          color: AppTheme.bgMain,
          borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.radiusSheet)),
        ),
        child: Column(
          children: [
            // Drag handle
            Container(
              margin: const EdgeInsets.only(top: 12, bottom: 4),
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: AppTheme.border,
                borderRadius: BorderRadius.circular(2),
              ),
            ),

            // Header bar
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 12, 4),
              child: Row(
                children: [
                  Text(
                    'Détails du rendez-vous',
                    style: AppTheme.display(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      color: AppTheme.textPrimary,
                    ),
                  ),
                  const Spacer(),
                  if (_saving)
                    SizedBox(
                      width: 20, height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2, color: AppTheme.primary),
                    )
                  else
                    // More actions popup
                    PopupMenuButton<String>(
                      icon: Icon(Icons.more_horiz_rounded, color: AppTheme.textSecondary),
                      color: AppTheme.bgCard,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppTheme.radius)),
                      onSelected: (val) {
                        if (val == 'start')    _changeStatus(BookingStatus.inProgress);
                        if (val == 'complete') _changeStatus(BookingStatus.completed);
                        if (val == 'confirm')  _changeStatus(BookingStatus.confirmed);
                        if (val == 'cancel')   _showCancelDialog();
                        if (val == 'reschedule') _reschedule();
                        if (val == 'no_show')  _changeStatus(BookingStatus.noShow);
                        if (val == 'present')  _changeStatus(BookingStatus.completed);
                        if (val == 'late')     _toggleLate();
                      },
                      itemBuilder: (_) => [
                        if (_currentStatus == BookingStatus.pending)
                          _menuItem('confirm',   Icons.check_circle_outline_rounded, 'Confirmer', AppTheme.textPrimary),
                        if (canStart)
                          _menuItem('start',     Icons.play_circle_outline_rounded, 'Commencer', AppTheme.textPrimary),
                        if (_currentStatus == BookingStatus.inProgress)
                          _menuItem('complete',  Icons.task_alt_rounded, 'Terminer', AppTheme.textPrimary),
                        if (canReschedule)
                          _menuItem('reschedule', Icons.edit_calendar_rounded, 'Reprogrammer', AppTheme.textPrimary),
                        if (canLate)
                          _menuItem('late', Icons.schedule_rounded, _late ? 'Pas en retard finalement' : 'Arrivé en retard', AppTheme.textPrimary),
                        if (canNoShow)
                          _menuItem('no_show', Icons.person_off_rounded, 'Client absent', AppTheme.error),
                        if (_currentStatus == BookingStatus.noShow)
                          _menuItem('present', Icons.undo_rounded, 'Finalement venu', AppTheme.textPrimary),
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
                        borderRadius: BorderRadius.circular(AppTheme.radius),
                      ),
                      child: Icon(Icons.close_rounded, size: 18, color: AppTheme.textSecondary),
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
                    decoration: AppTheme.panel,
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '$timeStr – $endTimeStr',
                                style: AppTheme.display(fontSize: 26, color: AppTheme.textPrimary),
                              ),
                              const SizedBox(height: 6),
                              Text(
                                b.serviceName,
                                style: AppTheme.body(
                                  fontSize: 16, fontWeight: FontWeight.w600,
                                  color: AppTheme.textPrimary,
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                '$dateStr · ${b.durationMinutes} min',
                                style: AppTheme.body(fontSize: 13, color: AppTheme.textSecondary),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(
                              '${b.price.toInt()} CHF',
                              style: AppTheme.display(fontSize: 20, color: AppTheme.textPrimary),
                            ),
                            const SizedBox(height: 8),
                            Text(
                              '${_currentStatus.label}${_late ? ' · En retard' : ''}',
                              style: AppTheme.body(
                                fontSize: 13, fontWeight: FontWeight.w600,
                                color: _statusColor,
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
                            InitialsAvatar(b.clientName),
                            const SizedBox(width: 14),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(b.clientName,
                                      style: AppTheme.body(
                                          fontSize: 15, fontWeight: FontWeight.w600,
                                          color: AppTheme.textPrimary)),
                                  if (b.clientEmail.isNotEmpty)
                                    Text(b.clientEmail,
                                        style: AppTheme.body(
                                            fontSize: 12, color: AppTheme.textMuted)),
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
                              _contactBtn(Icons.phone_rounded, 'Appeler',
                                  () => _launch('tel:${b.clientPhone}', b.clientPhone)),
                              const SizedBox(width: 8),
                              _contactBtn(Icons.message_rounded, 'SMS',
                                  () => _launch('sms:${b.clientPhone}', b.clientPhone)),
                              const SizedBox(width: 8),
                              if (b.clientEmail.isNotEmpty)
                                _contactBtn(Icons.email_rounded, 'Email',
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
                              icon: Icons.edit_calendar_rounded,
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
      decoration: AppTheme.panel,
      child: child,
    );
  }

  Widget _sectionLabel(String text) {
    return Text(
      text,
      style: AppTheme.body(
        fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.textPrimary,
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
              style: AppTheme.body(fontSize: 13, color: AppTheme.textMuted)),
        ),
        Expanded(
          child: Text(value,
              style: AppTheme.body(
                  fontSize: 13, fontWeight: FontWeight.w500, color: AppTheme.textPrimary)),
        ),
      ],
    );
  }

  Widget _contactBtn(IconData icon, String label, VoidCallback onTap) {
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(AppTheme.radius),
            border: Border.all(color: AppTheme.borderDark),
          ),
          child: Column(
            children: [
              Icon(icon, color: AppTheme.textPrimary, size: 20),
              const SizedBox(height: 5),
              Text(label,
                  style: AppTheme.body(
                      fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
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
    return GestureDetector(
      onTap: _saving ? null : onTap,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
        decoration: BoxDecoration(
          color: outlined ? Colors.transparent : color,
          borderRadius: BorderRadius.circular(AppTheme.radius),
          border: Border.all(color: outlined ? AppTheme.borderDark : color),
        ),
        child: Row(
          children: [
            Icon(icon, color: outlined ? color : AppTheme.onColor(color), size: 20),
            const SizedBox(width: 12),
            Text(
              label,
              style: AppTheme.body(
                fontSize: 14, fontWeight: FontWeight.w600,
                color: outlined ? color : AppTheme.onColor(color),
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
        Text(label, style: AppTheme.body(color: AppTheme.textPrimary, fontSize: 14)),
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
    return Container(
      decoration: const BoxDecoration(
        color: AppTheme.bgCard,
        borderRadius: BorderRadius.vertical(top: Radius.circular(AppTheme.radiusSheet)),
      ),
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 36, height: 4,
            decoration: BoxDecoration(
              color: AppTheme.textMuted.withAlpha(80),
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(height: 16),
          Text('Choisir un créneau',
              style: AppTheme.display(
                  fontSize: 17, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
          const SizedBox(height: 4),
          Text(DateFormat('EEEE d MMMM', 'fr_FR').format(selectedDate),
              style: AppTheme.body(fontSize: 13, color: AppTheme.textMuted)),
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
              final data = snap.data!;
              if (data.slots.isEmpty && data.others.isEmpty) {
                return NoSlotsNotice(closed: data.closed);
              }
              return FreeSlotsGrid(
                data: data,
                current: current,
                selectedDate: selectedDate,
                maxHeight: MediaQuery.of(context).size.height * 0.55,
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
