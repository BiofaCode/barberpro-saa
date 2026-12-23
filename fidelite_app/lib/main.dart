import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'api.dart';
import 'brand.dart';
import 'screens/home_screen.dart';
import 'screens/login_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  final api = Api()..wakeUp();
  await api.restore();
  runApp(FideliteApp(api: api));
}

class FideliteApp extends StatefulWidget {
  const FideliteApp({super.key, required this.api});
  final Api api;

  @override
  State<FideliteApp> createState() => _FideliteAppState();
}

class _FideliteAppState extends State<FideliteApp> {
  final _nav = GlobalKey<NavigatorState>();

  @override
  void initState() {
    super.initState();
    widget.api.signedIn.addListener(_sessionChanged);
  }

  @override
  void dispose() {
    widget.api.signedIn.removeListener(_sessionChanged);
    super.dispose();
  }

  // Connexion ou déconnexion : on repart d'un écran propre, quel que soit l'écran ouvert.
  void _sessionChanged() => _nav.currentState?.pushAndRemoveUntil(_root(), (_) => false);

  Route<void> _root() => MaterialPageRoute(
      builder: (_) => widget.api.signedIn.value ? HomeScreen(api: widget.api) : LoginScreen(api: widget.api));

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: Brand.name,
        debugShowCheckedModeBanner: false,
        theme: Brand.theme(),
        navigatorKey: _nav,
        locale: const Locale('fr'),
        supportedLocales: const [Locale('fr')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        onGenerateRoute: (_) => _root(),
      );
}
