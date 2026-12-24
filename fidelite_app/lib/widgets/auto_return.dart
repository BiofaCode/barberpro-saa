import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import '../brand.dart';

/// Ferme l'écran au bout de quelques secondes : le scanner est prêt pour le client suivant.
/// Toucher l'écran, où que ce soit, arrête le compte à rebours.
class AutoReturn extends StatefulWidget {
  const AutoReturn({super.key});
  static const seconds = 4;

  @override
  State<AutoReturn> createState() => _AutoReturnState();
}

class _AutoReturnState extends State<AutoReturn> with SingleTickerProviderStateMixin {
  // preserve : les animations réduites du téléphone ne doivent pas raccourcir le délai.
  late final _time = AnimationController(vsync: this, duration: const Duration(seconds: AutoReturn.seconds), animationBehavior: AnimationBehavior.preserve);
  bool _stopped = false;

  @override
  void initState() {
    super.initState();
    GestureBinding.instance.pointerRouter.addGlobalRoute(_touch);
    _time.addStatusListener((s) {
      if (s == AnimationStatus.completed && mounted && (ModalRoute.of(context)?.isCurrent ?? false)) Navigator.of(context).pop();
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // Avec un lecteur d'écran, l'écran ne doit pas changer tout seul.
    if (MediaQuery.accessibleNavigationOf(context)) {
      _stop();
    } else if (!_stopped && !_time.isAnimating) {
      _time.forward();
    }
  }

  @override
  void dispose() {
    GestureBinding.instance.pointerRouter.removeGlobalRoute(_touch);
    _time.dispose();
    super.dispose();
  }

  void _touch(PointerEvent e) {
    if (e is PointerDownEvent && !_stopped) setState(_stop);
  }

  void _stop() {
    _stopped = true;
    _time.stop();
  }

  @override
  Widget build(BuildContext context) => _stopped
      ? const SizedBox.shrink()
      : ExcludeSemantics(
          child: AnimatedBuilder(
            animation: _time,
            builder: (_, _) {
              final left = (AutoReturn.seconds * (1 - _time.value)).ceil().clamp(1, AutoReturn.seconds);
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Column(spacing: 10, children: [
                  Text('Retour au scanner dans $left ${left > 1 ? 'secondes' : 'seconde'}', style: const TextStyle(fontSize: 16, color: Brand.muted)),
                  LinearProgressIndicator(
                      value: 1 - _time.value, minHeight: 5, borderRadius: BorderRadius.circular(3), color: Brand.ink, backgroundColor: Brand.ink.withValues(alpha: .12)),
                ]),
              );
            },
          ),
        );
}
