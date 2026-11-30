import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../theme/app_text.dart';
import '../theme/app_theme.dart';
import '../models/booking_model.dart';
import '../services/api_service.dart';
import '../widgets/booking_card.dart';
import 'booking_detail_screen.dart';

enum _ViewMode { list, day }

/// Layout slot for a booking in the day calendar (column + total columns),
/// used to lay overlapping bookings side by side.
class _BookingLayout {
  final BookingModel booking;
  final int column;
  final int columnCount;
  _BookingLayout(this.booking, this.column, this.columnCount);
}

class AppointmentsScreen extends StatefulWidget {
  const AppointmentsScreen({super.key});

  @override
  State<AppointmentsScreen> createState() => AppointmentsScreenState();
}

class AppointmentsScreenState extends State<AppointmentsScreen>
    with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  late TabController _tabController;
  List<BookingModel> _allBookings = [];
  bool _loading = true;
  _ViewMode _viewMode = _ViewMode.list; // Vue liste par défaut

  DateTime _selectedDate = DateTime.now();       // pour la vue liste
  DateTime _calendarDayDate = DateTime.now();    // pour la vue jour
  // The list-view date strip starts 7 days back: open it scrolled so today is
  // the first visible day (item = 52 px + 8 px margin). Past days stay one swipe away.
  static const double _todayOffset = 7 * 60.0;
  final ScrollController _dateStripController = ScrollController(initialScrollOffset: _todayOffset);
  DateTime _openedOn = DateTime.now();
  static DateTime _getMondayOf(DateTime date) {
    final monday = date.subtract(Duration(days: date.weekday - 1));
    return DateTime(monday.year, monday.month, monday.day);
  }

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    WidgetsBinding.instance.addObserver(this);
    _loadBookings();
  }

  /// Back on today: selected list day, day view and the date strip.
  void goToToday() {
    final now = DateTime.now();
    setState(() {
      _selectedDate = now;
      _calendarDayDate = now;
      _openedOn = now;
    });
    _tabController.animateTo(0);
    if (_dateStripController.hasClients) {
      _dateStripController.animateTo(_todayOffset,
          duration: const Duration(milliseconds: 300), curve: Curves.easeOut);
    }
  }

  // The app can stay in memory for days: when it comes back on a new day,
  // don't leave the list on an old date.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !_isSameDay(_openedOn, DateTime.now())) {
      goToToday();
      _loadBookings();
    }
  }

  void reload() => _loadBookings();

  /// The day currently being viewed, used to pre-fill the "+" booking sheet.
  /// In list mode that's the selected list date; in day mode the calendar date.
  DateTime get activeDate =>
      _viewMode == _ViewMode.day ? _calendarDayDate : _selectedDate;

  Future<void> _loadBookings() async {
    // Show cached bookings immediately so the UI is never empty on cold-start.
    // The network fetch runs right after and replaces them.
    if (_allBookings.isEmpty) {
      final cached = await ApiService.getCachedBookings();
      if (mounted && cached != null && cached.isNotEmpty) {
        setState(() {
          _allBookings = cached;
          _loading = false;
        });
      } else if (mounted) {
        setState(() => _loading = true);
      }
    }

    final bookings = await ApiService.getMyBookings();

    // Auto-complétion : marquer localement les RDV passés comme terminés
    // Délai de 2 min pour éviter les faux positifs sur les RDV venant d'être créés
    final now = DateTime.now();
    final graceCutoff = now.subtract(const Duration(minutes: 2));
    final autoCompletedIds = <String>{};
    for (final b in bookings) {
      if (b.status != BookingStatus.completed && b.status != BookingStatus.cancelled) {
        final endTime = b.dateTime.add(Duration(minutes: b.durationMinutes));
        if (endTime.isBefore(graceCutoff)) {
          ApiService.updateBookingStatus(b.id, 'completed'); // fire & forget
          autoCompletedIds.add(b.id);
        }
      }
    }

    // If the network returned nothing but we already had cached results,
    // keep the cache rather than blanking out the UI.
    if (!mounted) return;
    if (bookings.isEmpty && _allBookings.isNotEmpty) {
      setState(() => _loading = false);
      return;
    }

    setState(() {
      _allBookings = bookings.map((b) => autoCompletedIds.contains(b.id)
          ? b.copyWith(status: BookingStatus.completed)
          : b).toList();
      _loading = false;
    });
  }

  // ── Filtres ──────────────────────────────────────────────────────────────

  List<BookingModel> _bookingsForDate(DateTime date) {
    return _allBookings.where((b) =>
        b.dateTime.year == date.year &&
        b.dateTime.month == date.month &&
        b.dateTime.day == date.day).toList();
  }

  List<BookingModel> get _upcomingBookings =>
      _bookingsForDate(_selectedDate)
          .where((b) => b.status != BookingStatus.completed && b.status != BookingStatus.cancelled)
          .toList()
        ..sort((a, b) => a.dateTime.compareTo(b.dateTime));

  List<BookingModel> get _completedBookings =>
      _bookingsForDate(_selectedDate)
          .where((b) => b.status == BookingStatus.completed)
          .toList()
        ..sort((a, b) => b.dateTime.compareTo(a.dateTime));

  List<BookingModel> get _cancelledBookings =>
      _bookingsForDate(_selectedDate)
          .where((b) => b.status == BookingStatus.cancelled)
          .toList()
        ..sort((a, b) => b.dateTime.compareTo(a.dateTime));

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tabController.dispose();
    _dateStripController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            // ── Header ──────────────────────────────────────────
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 20, 16, 0),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'Rendez-vous',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppText.display,
                    ),
                  ),
                  if (!_isSameDay(activeDate, DateTime.now()))
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: GestureDetector(
                        onTap: goToToday,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                          decoration: BoxDecoration(
                            color: AppTheme.bgCard,
                            borderRadius: BorderRadius.circular(AppTheme.rSm),
                            border: Border.all(color: AppTheme.border),
                          ),
                          child: Text("Aujourd'hui",
                              maxLines: 1,
                              style: AppText.label.copyWith(fontWeight: FontWeight.w600)),
                        ),
                      ),
                    ),
                  // Toggle views (icônes uniquement pour éviter l'overflow)
                  Container(
                    padding: const EdgeInsets.all(3),
                    decoration: BoxDecoration(
                      color: AppTheme.bgSurface,
                      borderRadius: BorderRadius.circular(AppTheme.rMd),
                    ),
                    child: Row(children: [
                      _ViewBtn(
                        icon: Icons.view_day_rounded,
                        tooltip: 'Jour',
                        active: _viewMode == _ViewMode.day,
                        onTap: () => setState(() {
                          _viewMode = _ViewMode.day;
                          _calendarDayDate = DateTime.now();
                        }),
                      ),
                      _ViewBtn(
                        icon: Icons.view_list_rounded,
                        tooltip: 'Liste',
                        active: _viewMode == _ViewMode.list,
                        onTap: () => setState(() => _viewMode = _ViewMode.list),
                      ),
                    ]),
                  ),
                  const SizedBox(width: 8),
                  GestureDetector(
                    onTap: _loadBookings,
                    child: Container(
                      padding: const EdgeInsets.all(9),
                      decoration: BoxDecoration(
                        color: AppTheme.bgCard,
                        borderRadius: BorderRadius.circular(AppTheme.rSm),
                        border: Border.all(color: AppTheme.border),
                      ),
                      child: const Icon(Icons.refresh_rounded, color: AppTheme.textPrimary, size: 18),
                    ),
                  ),
                ],
              ),
            ),

            // ── Date strip (liste) ───────────────────────────────
            if (_viewMode == _ViewMode.list)
              _buildListDateStrip(),

            // ── Tabs (liste) ─────────────────────────────────────
            if (_viewMode == _ViewMode.list)
              TabBar(
                controller: _tabController,
                indicatorColor: AppTheme.primary,
                indicatorWeight: 2,
                dividerColor: AppTheme.border,
                labelColor: AppTheme.textPrimary,
                unselectedLabelColor: AppTheme.textMuted,
                labelStyle: AppText.label.copyWith(fontWeight: FontWeight.w600),
                unselectedLabelStyle: AppText.label,
                tabs: [
                  Tab(text: 'À venir (${_upcomingBookings.length})'),
                  Tab(text: 'Terminés (${_completedBookings.length})'),
                  Tab(text: 'Annulés (${_cancelledBookings.length})'),
                ],
              ),

            // ── Content ──────────────────────────────────────────
            Expanded(
              child: _loading
                  ? Center(child: CircularProgressIndicator(color: AppTheme.primary))
                  : _viewMode == _ViewMode.day
                          ? _buildDayCalendarView()
                          : TabBarView(
                              controller: _tabController,
                              children: [
                                _buildBookingList(_upcomingBookings, 'Aucun rendez-vous à venir'),
                                _buildBookingList(_completedBookings, 'Aucun rendez-vous terminé'),
                                _buildBookingList(_cancelledBookings, 'Aucune annulation'),
                              ],
                            ),
            ),
          ],
        ),
      ),
    );
  }

  // ═══════════════════════════════════════════════════════════════════════
  // LISTE : date strip horizontal
  // ═══════════════════════════════════════════════════════════════════════

  Future<void> _pickListDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: _selectedDate,
      firstDate: now.subtract(const Duration(days: 365)),
      lastDate: now.add(const Duration(days: 365)),
      locale: const Locale('fr', 'FR'),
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
    if (picked != null) setState(() => _selectedDate = picked);
  }

  Widget _buildListDateStrip() {
    return SizedBox(
      height: 88,
      child: ListView.builder(
        controller: _dateStripController,
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
        // ~3 months ahead (and 7 days back) so future bookings are reachable;
        // a calendar button at the end jumps to any date beyond that.
        itemCount: 98,
        itemBuilder: (context, i) {
          // Last item = "jump to any date" calendar button.
          if (i == 97) {
            return GestureDetector(
              onTap: _pickListDate,
              child: Container(
                width: 52,
                margin: const EdgeInsets.only(right: 8),
                decoration: BoxDecoration(
                  color: AppTheme.bgCard,
                  borderRadius: BorderRadius.circular(AppTheme.rMd),
                  border: Border.all(color: AppTheme.border),
                ),
                child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                  const Icon(Icons.calendar_month_outlined, color: AppTheme.textPrimary, size: 20),
                  const SizedBox(height: 4),
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text('Date',
                        maxLines: 1,
                        style: AppText.caption.copyWith(
                            fontWeight: FontWeight.w600, color: AppTheme.textSecondary)),
                  ),
                ]),
              ),
            );
          }
          final date = DateTime.now().add(Duration(days: i - 7));
          final isSelected = _isSameDay(date, _selectedDate);
          final isToday = _isSameDay(date, DateTime.now());
          return GestureDetector(
            onTap: () => setState(() => _selectedDate = date),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 180),
              width: 52,
              margin: const EdgeInsets.only(right: 8),
              decoration: BoxDecoration(
                color: isSelected ? AppTheme.primary : AppTheme.bgCard,
                borderRadius: BorderRadius.circular(AppTheme.rMd),
                border: isSelected
                    ? Border.all(color: AppTheme.primary)
                    : isToday
                        ? Border.all(color: AppTheme.textPrimary)
                        : Border.all(color: AppTheme.border),
              ),
              child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    DateFormat('E', 'fr_FR').format(date).toUpperCase(),
                    maxLines: 1,
                    style: AppText.caption.copyWith(
                      fontWeight: FontWeight.w600,
                      color: isSelected ? AppTheme.onPrimary : AppTheme.textMuted,
                    ),
                  ),
                ),
                const SizedBox(height: 4),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    '${date.day}',
                    maxLines: 1,
                    style: AppText.num(AppText.heading).copyWith(
                      fontWeight: FontWeight.w700,
                      color: isSelected ? AppTheme.onPrimary : AppTheme.textPrimary,
                    ),
                  ),
                ),
              ]),
            ),
          );
        },
      ),
    );
  }

  // ═══════════════════════════════════════════════════════════════════════
  // VUE JOUR : week header Google Calendar style + grille verticale
  // ═══════════════════════════════════════════════════════════════════════

  Widget _buildDayCalendarView() {
    return Column(
      children: [
        _buildDayWeekHeader(),
        Expanded(
          child: GestureDetector(
            onHorizontalDragEnd: (details) {
              if (details.primaryVelocity == null) return;
              if (details.primaryVelocity! < -300) {
                setState(() => _calendarDayDate = _calendarDayDate.add(const Duration(days: 1)));
              } else if (details.primaryVelocity! > 300) {
                setState(() => _calendarDayDate = _calendarDayDate.subtract(const Duration(days: 1)));
              }
            },
            child: RefreshIndicator(
              color: AppTheme.primary,
              onRefresh: _loadBookings,
              child: SingleChildScrollView(
                physics: const AlwaysScrollableScrollPhysics(),
                child: SizedBox(
                  height: _hourHeight * (_endHour - _startHour),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SizedBox(width: _timeAxisWidth, child: _buildTimeAxis()),
                      Expanded(
                        child: Stack(children: [
                          _buildDayGridLines(),
                          _buildDayColumnHighlight(),
                          _buildDayBookingBlocks(),
                          _buildDayCurrentTimeIndicator(),
                        ]),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }

  /// Week header : Lun–Dim avec navigation, style Google Calendar
  Widget _buildDayWeekHeader() {
    final weekStart = _getMondayOf(_calendarDayDate);
    const letters = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
    final now = DateTime.now();

    return Container(
      padding: const EdgeInsets.fromLTRB(8, 10, 8, 10),
      decoration: BoxDecoration(
        color: AppTheme.bgCard,
        border: Border(bottom: BorderSide(color: AppTheme.border)),
      ),
      child: Row(
        children: [
          // Bouton semaine précédente
          _calNavBtn(Icons.chevron_left_rounded, () => setState(() {
            _calendarDayDate = _calendarDayDate.subtract(const Duration(days: 7));
          })),

          // Jours
          ...List.generate(7, (i) {
            final day = weekStart.add(Duration(days: i));
            final isSelected = _isSameDay(day, _calendarDayDate);
            final isToday = _isSameDay(day, now);
            final count = _bookingsForDate(day).length;

            return Expanded(
              child: GestureDetector(
                onTap: () => setState(() => _calendarDayDate = day),
                behavior: HitTestBehavior.opaque,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      letters[i],
                      maxLines: 1,
                      style: AppText.caption.copyWith(
                        fontWeight: FontWeight.w600,
                        color: isSelected || isToday
                            ? AppTheme.textPrimary
                            : AppTheme.textMuted,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Container(
                      width: 32, height: 32,
                      decoration: BoxDecoration(
                        color: isSelected
                            ? AppTheme.primary
                            : (isToday ? AppTheme.bgSurface : Colors.transparent),
                        borderRadius: BorderRadius.circular(AppTheme.rSm),
                      ),
                      child: Center(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            '${day.day}',
                            maxLines: 1,
                            style: AppText.num(AppText.body).copyWith(
                              fontWeight: FontWeight.w600,
                              color: isSelected
                                  ? AppTheme.onPrimary
                                  : AppTheme.textPrimary,
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 3),
                    if (count > 0)
                      Container(
                        width: 5, height: 5,
                        decoration: BoxDecoration(
                          color: AppTheme.textMuted,
                          shape: BoxShape.circle,
                        ),
                      )
                    else
                      const SizedBox(height: 5),
                  ],
                ),
              ),
            );
          }),

          // Bouton semaine suivante
          _calNavBtn(Icons.chevron_right_rounded, () => setState(() {
            _calendarDayDate = _calendarDayDate.add(const Duration(days: 7));
          })),
        ],
      ),
    );
  }

  Widget _buildTimeAxis() {
    return Stack(
      children: List.generate(_endHour - _startHour + 1, (i) {
        final hour = _startHour + i;
        return Positioned(
          top: i * _hourHeight - 8, left: 0, right: 0,
          child: Padding(
            padding: const EdgeInsets.only(right: 6),
            child: FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerRight,
              child: Text(
                '${hour.toString().padLeft(2, '0')}:00',
                textAlign: TextAlign.right,
                maxLines: 1,
                style: AppText.num(AppText.caption),
              ),
            ),
          ),
        );
      }),
    );
  }

  Widget _buildDayGridLines() {
    final total = _endHour - _startHour;
    return Stack(children: [
      ...List.generate(total + 1, (i) => Positioned(
        top: i * _hourHeight, left: 0, right: 0,
        child: Container(height: 1, color: AppTheme.border),
      )),
      ...List.generate(total, (i) => Positioned(
        top: i * _hourHeight + _hourHeight / 2, left: 0, right: 0,
        child: Container(height: 1, color: AppTheme.border.withAlpha(110)),
      )),
    ]);
  }

  Widget _buildDayColumnHighlight() {
    if (!_isSameDay(_calendarDayDate, DateTime.now())) return const SizedBox.shrink();
    return Positioned.fill(child: Container(color: AppTheme.bgSurface.withAlpha(140)));
  }

  Widget _buildDayCurrentTimeIndicator() {
    final now = DateTime.now();
    if (!_isSameDay(_calendarDayDate, now) || now.hour < _startHour || now.hour >= _endHour) {
      return const SizedBox.shrink();
    }
    final top = (now.hour - _startHour + now.minute / 60.0) * _hourHeight;
    return Positioned(
      top: top, left: 0, right: 0,
      child: Row(children: [
        Container(width: 8, height: 8, decoration: const BoxDecoration(color: AppTheme.error, shape: BoxShape.circle)),
        Expanded(child: Container(height: 2, color: AppTheme.error)),
      ]),
    );
  }

  Widget _buildDayBookingBlocks() {
    final dayBookings = _bookingsForDate(_calendarDayDate)
      ..sort((a, b) => a.dateTime.compareTo(b.dateTime));

    if (dayBookings.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.only(top: 80),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.event_available_outlined, size: 32, color: AppTheme.textMuted),
              const SizedBox(height: 12),
              Text(
                _isSameDay(_calendarDayDate, DateTime.now())
                    ? 'Aucun RDV aujourd\'hui'
                    : 'Aucun RDV ce jour',
                style: AppText.body.copyWith(color: AppTheme.textSecondary),
              ),
            ],
          ),
        ),
      );
    }

    // Lay overlapping bookings out in side-by-side columns so each one stays
    // tappable (otherwise same-time bookings stack and only the top is clickable).
    final visible = dayBookings
        .where((b) => b.dateTime.hour >= _startHour && b.dateTime.hour < _endHour)
        .toList();
    final layout = _assignColumns(visible);

    return LayoutBuilder(
      builder: (context, constraints) {
        final totalWidth = constraints.maxWidth;
        return Stack(
          children: layout.map((entry) {
            final booking = entry.booking;
            final top = (booking.dateTime.hour - _startHour + booking.dateTime.minute / 60.0) * _hourHeight;
            final height = (booking.durationMinutes / 60.0) * _hourHeight;
            final color = _bookingColor(booking.status);
            final blockHeight = height < 40 ? 40.0 : height;

            const gap = 4.0;
            final colWidth = (totalWidth - gap) / entry.columnCount;
            final left = entry.column * colWidth + gap / 2;
            final width = colWidth - gap;

            return Positioned(
              top: top,
              left: left,
              width: width,
              height: blockHeight,
              child: GestureDetector(
                onTap: () => _openBookingDetail(booking),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(AppTheme.rSm),
                  child: Container(
                    decoration: BoxDecoration(
                      color: Color.alphaBlend(color.withAlpha(22), AppTheme.bgCard),
                      borderRadius: BorderRadius.circular(AppTheme.rSm),
                      border: Border(left: BorderSide(color: color, width: 3)),
                    ),
                    padding: const EdgeInsets.fromLTRB(8, 4, 4, 4),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Row(children: [
                          Text(booking.serviceIcon, style: const TextStyle(fontSize: 11)),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Text(booking.serviceName,
                                style: AppText.caption.copyWith(
                                  fontWeight: FontWeight.w600, color: AppTheme.textPrimary),
                                maxLines: 1, overflow: TextOverflow.ellipsis),
                          ),
                        ]),
                        if (blockHeight >= 52) ...[
                          Text(booking.clientName,
                              style: AppText.caption.copyWith(fontSize: 11, color: AppTheme.textSecondary),
                              maxLines: 1, overflow: TextOverflow.ellipsis),
                          if (entry.columnCount == 1)
                            Text(
                              '${DateFormat('HH:mm').format(booking.dateTime)} → ${DateFormat('HH:mm').format(booking.endTime)}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: AppText.num(AppText.caption).copyWith(fontSize: 11),
                            ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            );
          }).toList(),
        );
      },
    );
  }

  /// Greedy column assignment for overlapping bookings. Bookings that overlap
  /// in time share a cluster and are split into N side-by-side columns.
  List<_BookingLayout> _assignColumns(List<BookingModel> bookings) {
    final sorted = [...bookings]..sort((a, b) => a.dateTime.compareTo(b.dateTime));
    final result = <_BookingLayout>[];
    var i = 0;
    while (i < sorted.length) {
      // Build a cluster of transitively-overlapping bookings.
      final cluster = <BookingModel>[sorted[i]];
      var clusterEnd = sorted[i].endTime;
      var j = i + 1;
      while (j < sorted.length && sorted[j].dateTime.isBefore(clusterEnd)) {
        cluster.add(sorted[j]);
        if (sorted[j].endTime.isAfter(clusterEnd)) clusterEnd = sorted[j].endTime;
        j++;
      }
      // Assign each booking the first column whose last end <= its start.
      final colEnds = <DateTime>[];
      final cols = <int>[];
      for (final b in cluster) {
        var placed = false;
        for (var c = 0; c < colEnds.length; c++) {
          if (!b.dateTime.isBefore(colEnds[c])) {
            colEnds[c] = b.endTime;
            cols.add(c);
            placed = true;
            break;
          }
        }
        if (!placed) {
          cols.add(colEnds.length);
          colEnds.add(b.endTime);
        }
      }
      final count = colEnds.length;
      for (var k = 0; k < cluster.length; k++) {
        result.add(_BookingLayout(cluster[k], cols[k], count));
      }
      i = j;
    }
    return result;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // VUE SEMAINE
  // ═══════════════════════════════════════════════════════════════════════

  static const double _hourHeight      = 72.0;
  static const double _timeAxisWidth   = 48.0;
  static const int    _startHour       = 8;
  static const int    _endHour         = 20;

  // ═══════════════════════════════════════════════════════════════════════
  // LISTE : booking list
  // ═══════════════════════════════════════════════════════════════════════

  Widget _buildBookingList(List<BookingModel> bookings, String emptyMsg) {
    if (bookings.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.event_available_outlined, size: 32, color: AppTheme.textMuted),
            const SizedBox(height: 12),
            Text(emptyMsg,
                textAlign: TextAlign.center,
                style: AppText.body.copyWith(color: AppTheme.textSecondary)),
          ],
        ),
      );
    }
    return RefreshIndicator(
      color: AppTheme.primary,
      onRefresh: _loadBookings,
      child: ListView.builder(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
        itemCount: bookings.length,
        itemBuilder: (context, i) => BookingCard(
          booking: bookings[i],
          onTap: () => _openBookingDetail(bookings[i]),
        ),
      ),
    );
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Helpers
  // ═══════════════════════════════════════════════════════════════════════

  Future<void> _openBookingDetail(BookingModel booking) async {
    await BookingDetailSheet.show(context, booking);
    _loadBookings();
  }

  Color _bookingColor(BookingStatus status) {
    switch (status) {
      case BookingStatus.completed:  return AppTheme.textMuted;
      case BookingStatus.cancelled:  return AppTheme.error;
      case BookingStatus.inProgress: return AppTheme.success;
      default:                       return AppTheme.primary;
    }
  }

  bool _isSameDay(DateTime a, DateTime b) =>
      a.year == b.year && a.month == b.month && a.day == b.day;

  Widget _calNavBtn(IconData icon, VoidCallback onTap) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(6),
        decoration: BoxDecoration(
          color: AppTheme.bgCard,
          borderRadius: BorderRadius.circular(AppTheme.rSm),
          border: Border.all(color: AppTheme.border),
        ),
        child: Icon(icon, size: 18, color: AppTheme.textSecondary),
      ),
    );
  }
}

// ── Toggle button ─────────────────────────────────────────────────────────────

class _ViewBtn extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final bool active;
  final VoidCallback onTap;
  const _ViewBtn({required this.icon, required this.tooltip, required this.active, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: GestureDetector(
        onTap: onTap,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            color: active ? AppTheme.bgCard : Colors.transparent,
            borderRadius: BorderRadius.circular(AppTheme.rSm),
            border: Border.all(color: active ? AppTheme.border : Colors.transparent),
          ),
          child: Icon(icon, size: 18, color: active ? AppTheme.textPrimary : AppTheme.textMuted),
        ),
      ),
    );
  }
}
