import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import '../theme/app_theme.dart';
import '../services/api_service.dart';

/// Chiffre d'affaires par jour, semaine, mois ou année, à n'importe quelle
/// date (passée = réalisé, future = prévu d'après les RDV réservés).
class RevenueScreen extends StatefulWidget {
  final String initialPeriod;
  /// Pour les tests : remplace l'appel au serveur.
  final Future<Map<String, dynamic>?> Function(String period, String date)? loader;
  const RevenueScreen({super.key, this.initialPeriod = 'day', this.loader});

  @override
  State<RevenueScreen> createState() => _RevenueScreenState();
}

class _RevenueScreenState extends State<RevenueScreen> {
  static const _periods = {'day': 'Jour', 'week': 'Semaine', 'month': 'Mois', 'year': 'Année'};

  late String _period = widget.initialPeriod;
  DateTime _date = DateTime.now();
  Map<String, dynamic>? _data;
  bool _loading = true;
  bool _error = false;
  int _requestId = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  String _ymd(DateTime d) => DateFormat('yyyy-MM-dd').format(d);

  Future<void> _load() async {
    final id = ++_requestId;
    setState(() { _loading = true; _error = false; });
    final data = await (widget.loader ?? ApiService.getRevenue)(_period, _ymd(_date));
    if (!mounted || id != _requestId) return; // une réponse plus récente est attendue
    setState(() {
      _data = data;
      _error = data == null;
      _loading = false;
    });
  }

  void _shift(int step) {
    final d = _date;
    switch (_period) {
      case 'day':   _date = DateTime(d.year, d.month, d.day + step); break;
      case 'week':  _date = DateTime(d.year, d.month, d.day + 7 * step); break;
      case 'month': _date = DateTime(d.year, d.month + step, 1); break;
      default:      _date = DateTime(d.year + step, 1, 1);
    }
    _load();
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2020),
      lastDate: DateTime(DateTime.now().year + 3, 12, 31),
      locale: const Locale('fr', 'FR'),
    );
    if (picked != null) {
      _date = picked;
      _load();
    }
  }

  String _periodTitle() {
    final d = _date;
    switch (_period) {
      case 'day':
        final s = DateFormat('EEEE d MMMM yyyy', 'fr_FR').format(d);
        return s[0].toUpperCase() + s.substring(1);
      case 'week':
        final start = _data?['start'] != null ? DateTime.parse(_data!['start']) : d;
        final end = _data?['end'] != null ? DateTime.parse(_data!['end']) : d;
        return 'Du ${DateFormat('d MMM', 'fr_FR').format(start)} au ${DateFormat('d MMM yyyy', 'fr_FR').format(end)}';
      case 'month':
        final s = DateFormat('MMMM yyyy', 'fr_FR').format(d);
        return s[0].toUpperCase() + s.substring(1);
      default:
        return '${d.year}';
    }
  }

  String _chf(num? v) {
    final n = (v ?? 0).toDouble();
    final f = NumberFormat.decimalPattern('fr_CH');
    f.maximumFractionDigits = n == n.roundToDouble() ? 0 : 2;
    f.minimumFractionDigits = n == n.roundToDouble() ? 0 : 2;
    return '${f.format(n)} CHF';
  }

  String get _previousLabel => const {
        'day': 'la veille', 'week': 'la semaine d\'avant', 'month': 'le mois d\'avant', 'year': 'l\'année d\'avant',
      }[_period]!;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.bgMain,
      appBar: AppBar(title: const Text('Chiffre d\'affaires')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
          children: [
            _buildPeriodSelector(),
            const SizedBox(height: 12),
            _buildDateNav(),
            const SizedBox(height: 16),
            if (_loading && _data == null)
              const Padding(padding: EdgeInsets.all(48), child: Center(child: CircularProgressIndicator()))
            else if (_error)
              _buildError()
            else if (_data != null) ...[
              AnimatedOpacity(
                opacity: _loading ? 0.5 : 1,
                duration: const Duration(milliseconds: 150),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  _buildTotalCard(),
                  if ((_data!['buckets'] as List? ?? []).isNotEmpty) ...[
                    const SizedBox(height: 16),
                    _buildChart(),
                  ],
                  if ((_data!['byEmployee'] as List? ?? []).length > 1) ...[
                    const SizedBox(height: 16),
                    _buildBreakdown('Par employé', _data!['byEmployee'] as List),
                  ],
                  if ((_data!['byService'] as List? ?? []).isNotEmpty) ...[
                    const SizedBox(height: 16),
                    _buildBreakdown('Par prestation', _data!['byService'] as List),
                  ],
                ]),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildPeriodSelector() {
    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(color: AppTheme.bgSurface, borderRadius: BorderRadius.circular(12)),
      child: Row(
        children: _periods.entries.map((e) {
          final selected = e.key == _period;
          return Expanded(
            child: GestureDetector(
              onTap: () {
                if (selected) return;
                setState(() => _period = e.key);
                _load();
              },
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 150),
                padding: const EdgeInsets.symmetric(vertical: 9),
                decoration: BoxDecoration(
                  color: selected ? AppTheme.bgCard : Colors.transparent,
                  borderRadius: BorderRadius.circular(9),
                  boxShadow: selected ? AppTheme.shadowSm : null,
                ),
                alignment: Alignment.center,
                child: Text(e.value,
                    style: GoogleFonts.dmSans(
                      fontSize: 13,
                      fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                      color: selected ? AppTheme.primary : AppTheme.textSecondary,
                    )),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }

  Widget _buildDateNav() {
    return Row(
      children: [
        IconButton(onPressed: () => _shift(-1), icon: const Icon(Icons.chevron_left_rounded), tooltip: 'Précédent'),
        Expanded(
          child: InkWell(
            onTap: _pickDate,
            borderRadius: BorderRadius.circular(10),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                Icon(Icons.calendar_month_rounded, size: 16, color: AppTheme.primary),
                const SizedBox(width: 6),
                Flexible(
                  child: Text(_periodTitle(),
                      textAlign: TextAlign.center,
                      style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                ),
              ]),
            ),
          ),
        ),
        IconButton(onPressed: () => _shift(1), icon: const Icon(Icons.chevron_right_rounded), tooltip: 'Suivant'),
      ],
    );
  }

  Widget _card({required Widget child}) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppTheme.bgCard,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppTheme.border),
          boxShadow: AppTheme.shadowSm,
        ),
        child: child,
      );

  Widget _buildTotalCard() {
    final d = _data!;
    final realized = (d['realizedRevenue'] ?? 0) as num;
    final expected = (d['expectedRevenue'] ?? 0) as num;
    final prev = (d['previousRevenue'] ?? 0) as num;
    final total = (d['revenue'] ?? 0) as num;
    String? trend;
    Color trendColor = AppTheme.textMuted;
    if (prev > 0) {
      final pct = ((total - prev) / prev * 100).round();
      trend = '${pct >= 0 ? '+' : ''}$pct % par rapport à $_previousLabel (${_chf(prev)})';
      trendColor = pct >= 0 ? AppTheme.success : AppTheme.error;
    }
    final small = GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textMuted);
    return _card(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Chiffre d\'affaires', style: small),
        const SizedBox(height: 6),
        Text(_chf(total),
            style: GoogleFonts.bricolageGrotesque(fontSize: 30, fontWeight: FontWeight.w800, color: AppTheme.textPrimary)),
        if (trend != null) ...[
          const SizedBox(height: 4),
          Text(trend, style: GoogleFonts.dmSans(fontSize: 12, fontWeight: FontWeight.w600, color: trendColor)),
        ],
        const SizedBox(height: 14),
        Row(children: [
          _miniStat('Réalisé', _chf(realized), AppTheme.success),
          _miniStat('Prévu', _chf(expected), AppTheme.warning),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _miniStat('Rendez-vous', '${d['bookings'] ?? 0}', AppTheme.primary),
          _miniStat('Ticket moyen', _chf(d['averageTicket'] as num?), Colors.blueAccent),
        ]),
        if (expected > 0) ...[
          const SizedBox(height: 10),
          Text('« Prévu » = RDV réservés pas encore passés. Les RDV annulés ne sont pas comptés.', style: small),
        ],
      ]),
    );
  }

  Widget _miniStat(String label, String value, Color color) => Expanded(
        child: Row(children: [
          Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
          const SizedBox(width: 6),
          Flexible(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: GoogleFonts.dmSans(fontSize: 11, color: AppTheme.textMuted)),
              Text(value, style: GoogleFonts.dmSans(fontSize: 14, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
            ]),
          ),
        ]),
      );

  Widget _buildChart() {
    final buckets = (_data!['buckets'] as List).cast<Map>();
    final maxRev = buckets.fold<num>(0, (m, b) => (b['revenue'] as num) > m ? b['revenue'] as num : m);
    final today = _ymd(DateTime.now());
    final dense = buckets.length > 12; // mois : 28-31 barres → libellés allégés
    return _card(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Détail', style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
        const SizedBox(height: 12),
        SizedBox(
          height: 150,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: List.generate(buckets.length, (i) {
              final b = buckets[i];
              final rev = b['revenue'] as num;
              final h = maxRev > 0 ? (rev / maxRev) * 110 : 0.0;
              final key = b['key'] as String;
              final future = key.length == 10 ? key.compareTo(today) > 0 : key.compareTo(today.substring(0, 7)) > 0;
              final showLabel = !dense || i == 0 || (i + 1) % 5 == 0;
              return Expanded(
                child: Tooltip(
                  message: '${b['label']} : ${_chf(rev)} · ${b['bookings']} RDV',
                  triggerMode: TooltipTriggerMode.tap,
                  child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                    if (!dense && rev > 0)
                      FittedBox(
                        child: Text('${rev.round()}',
                            style: GoogleFonts.dmSans(fontSize: 9, fontWeight: FontWeight.w600, color: AppTheme.textMuted)),
                      ),
                    Container(
                      height: h.toDouble().clamp(rev > 0 ? 3.0 : 0.0, 110.0),
                      margin: EdgeInsets.symmetric(horizontal: dense ? 1 : 3, vertical: 3),
                      decoration: BoxDecoration(
                        color: future ? AppTheme.primary.withAlpha(90) : AppTheme.primary,
                        borderRadius: BorderRadius.circular(4),
                      ),
                    ),
                    SizedBox(
                      height: 14,
                      child: showLabel
                          ? FittedBox(
                              child: Text('${b['label']}',
                                  style: GoogleFonts.dmSans(fontSize: 9, color: AppTheme.textMuted)),
                            )
                          : null,
                    ),
                  ]),
                ),
              );
            }),
          ),
        ),
        const SizedBox(height: 6),
        Text('Barres claires = prévu · touchez une barre pour le détail',
            style: GoogleFonts.dmSans(fontSize: 11, color: AppTheme.textMuted)),
      ]),
    );
  }

  Widget _buildBreakdown(String title, List items) {
    final total = (_data!['revenue'] ?? 0) as num;
    return _card(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title, style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.textPrimary)),
        const SizedBox(height: 10),
        ...items.take(8).map((raw) {
          final it = raw as Map;
          final rev = it['revenue'] as num;
          final share = total > 0 ? (rev / total).toDouble() : 0.0;
          return Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                  child: Text('${it['name']}',
                      overflow: TextOverflow.ellipsis,
                      style: GoogleFonts.dmSans(fontSize: 13, fontWeight: FontWeight.w600, color: AppTheme.textPrimary)),
                ),
                Text('${it['bookings']} RDV · ${_chf(rev)}',
                    style: GoogleFonts.dmSans(fontSize: 12, color: AppTheme.textSecondary)),
              ]),
              const SizedBox(height: 4),
              ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(
                  value: share,
                  minHeight: 5,
                  backgroundColor: AppTheme.bgSurface,
                  valueColor: AlwaysStoppedAnimation(AppTheme.primary),
                ),
              ),
            ]),
          );
        }),
      ]),
    );
  }

  Widget _buildError() => Padding(
        padding: const EdgeInsets.all(32),
        child: Column(children: [
          const Icon(Icons.wifi_off_rounded, size: 40, color: AppTheme.textMuted),
          const SizedBox(height: 12),
          Text('Impossible de charger le chiffre d\'affaires.',
              textAlign: TextAlign.center, style: GoogleFonts.dmSans(color: AppTheme.textSecondary)),
          const SizedBox(height: 12),
          ElevatedButton(onPressed: _load, child: const Text('Réessayer')),
        ]),
      );
}
