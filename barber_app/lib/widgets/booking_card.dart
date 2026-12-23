import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../theme/app_theme.dart';
import '../models/booking_model.dart';

/// Couleur du texte d'un statut, la même sur tous les écrans.
Color bookingStatusColor(BookingStatus status) => switch (status) {
      BookingStatus.pending => AppTheme.warning,
      BookingStatus.confirmed => AppTheme.primaryText,
      BookingStatus.inProgress => AppTheme.success,
      BookingStatus.completed => AppTheme.textMuted,
      BookingStatus.cancelled || BookingStatus.noShow => AppTheme.error,
    };

/// Liste de rendez-vous, comme une page d'agenda : un seul panneau, une ligne
/// par rendez-vous.
class BookingList extends StatelessWidget {
  final List<BookingModel> bookings;
  final ValueChanged<BookingModel> onTap;

  const BookingList({super.key, required this.bookings, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: AppTheme.panel,
      clipBehavior: Clip.antiAlias,
      child: Material(
        color: Colors.transparent,
        child: Column(
          children: [
            for (final (i, b) in bookings.indexed) ...[
              if (i > 0) const Divider(height: 1),
              BookingCard(booking: b, onTap: () => onTap(b)),
            ],
          ],
        ),
      ),
    );
  }
}

class BookingCard extends StatelessWidget {
  final BookingModel booking;
  final VoidCallback? onTap;

  const BookingCard({super.key, required this.booking, this.onTap});

  @override
  Widget build(BuildContext context) {
    final time = DateFormat('HH:mm');
    // Ce qui est passé ou annulé s'efface, ce qui reste à faire ressort.
    final past = booking.status == BookingStatus.completed ||
        booking.status == BookingStatus.cancelled ||
        booking.status == BookingStatus.noShow;
    final ink = past ? AppTheme.textMuted : AppTheme.textPrimary;

    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
        child: Row(
          children: [
            // Largeur fixe + FittedBox : « 09:00 » ne passe jamais
            // à la ligne, même avec une grande taille de texte iOS.
            SizedBox(
              width: 50,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _fit(time.format(booking.dateTime),
                      AppTheme.body(fontSize: 17, fontWeight: FontWeight.w700, color: ink)),
                  const SizedBox(height: 3),
                  _fit(time.format(booking.endTime),
                      AppTheme.body(fontSize: 13, color: AppTheme.textMuted)),
                ],
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    booking.clientName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTheme.body(fontSize: 16, fontWeight: FontWeight.w600, color: ink),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    booking.serviceName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTheme.body(
                        fontSize: 13, color: past ? AppTheme.textMuted : AppTheme.textSecondary),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 10),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  '${booking.price.toInt()} CHF',
                  style: AppTheme.body(fontSize: 15, fontWeight: FontWeight.w600, color: ink),
                ),
                const SizedBox(height: 4),
                Text(
                  booking.status.label,
                  style: AppTheme.body(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: bookingStatusColor(booking.status)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _fit(String text, TextStyle style) => FittedBox(
        fit: BoxFit.scaleDown,
        child: Text(text, maxLines: 1, softWrap: false, style: style),
      );
}
