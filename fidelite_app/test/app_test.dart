import 'dart:convert';

import 'package:fidelite_app/api.dart';
import 'package:fidelite_app/brand.dart';
import 'package:fidelite_app/main.dart';
import 'package:fidelite_app/models.dart';
import 'package:fidelite_app/screens/card_screen.dart';
import 'package:fidelite_app/screens/clients_screen.dart';
import 'package:fidelite_app/screens/demo_screen.dart';
import 'package:fidelite_app/screens/home_screen.dart';
import 'package:fidelite_app/screens/scan_screen.dart';
import 'package:fidelite_app/screens/team_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

Map<String, dynamic> stampCard(int n) => {'mode': 'stamps', 'stamps': n, 'stampsRequired': 10, 'balance': n, 'rewardsAvailable': n ~/ 10, 'reward': 'Un café offert'};
const rewards = [
  {'id': 'b', 'name': 'Boisson offerte', 'points': 50},
  {'id': 'm', 'name': 'Menu offert', 'points': 200},
];
Map<String, dynamic> pointCard(int n) => {'mode': 'points', 'balance': n, 'points': n, 'pointsPerChf': 1, 'rewards': rewards, 'rewardsAvailable': n >= 50 ? 1 : 0};
Map<String, dynamic> scan(String result, Map<String, dynamic> card, [Map<String, dynamic> more = const {}]) =>
    {'result': result, 'card': card, 'client': {'id': 'c1', 'name': 'Léa Morel'}, ...more};

/// Faux serveur : une réponse par appel, et le journal des appels.
class FakeServer {
  final calls = <String>[];
  final answers = <Object>[];

  Api get api => Api(
      baseUrl: 'http://test',
      client: MockClient((req) async {
        calls.add('${req.method} ${req.url.path.split('/').last} ${req.body}'.trim());
        final a = answers.removeAt(0);
        if (a is http.Response) return a;
        return http.Response.bytes(utf8.encode(jsonEncode({'success': true, 'data': a})), 200);
      }));
}

http.Response refused(int status, String error) => http.Response.bytes(utf8.encode(jsonEncode({'success': false, 'error': error})), status);

void main() {
  late FakeServer server;
  setUp(() {
    server = FakeServer();
    SharedPreferences.setMockInitialValues({});
  });

  Future<void> wait(WidgetTester t, int seconds) async {
    for (var i = 0; i < seconds * 10; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> showScanner(WidgetTester t, String code, {bool autoReturn = false}) async {
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(
      theme: Brand.theme(),
      home: Scaffold(
        body: ScanScreen(
          api: server.api,
          settings: CardSettings.fromJson({'enabled': true, 'salon': {'name': 'Café du Port'}}),
          onSearch: () {},
          autoReturn: autoReturn,
          camera: (onCode) => Center(child: FilledButton(onPressed: () => onCode(code), child: const Text('viser'))),
        ),
      ),
    ));
    await t.tap(find.text('viser'));
    autoReturn ? await wait(t, 1) : await t.pumpAndSettle();
  }

  const code = 'https://kreno.ch/pro?carte=c1';

  testWidgets('scan : tampon ajouté, puis annulé', (t) async {
    server.answers.addAll([scan('stamped', stampCard(8)), stampCard(7)]);
    await showScanner(t, code);
    expect(find.text('Léa Morel'), findsOneWidget);
    expect(find.text('8 tampons sur 10'), findsOneWidget);
    await t.tap(find.text('Annuler ce tampon'));
    await t.pumpAndSettle();
    expect(find.text('Tampon annulé'), findsOneWidget);
    await t.tap(find.text('Client suivant'));
    await t.pumpAndSettle();
    expect(find.text('Prêt pour le client suivant.'), findsOneWidget);
    expect(server.calls, ['POST scan {"force":false}', 'POST adjust {"delta":-1}']);
  });

  testWidgets('double scan : on demande avant d\'ajouter', (t) async {
    server.answers.addAll([scan('recent', stampCard(8), {'minutesAgo': 3}), scan('stamped', stampCard(9))]);
    await showScanner(t, code);
    expect(find.text('Tampon déjà ajouté il y a 3 min'), findsOneWidget);
    await t.tap(find.text('Ajouter un autre tampon'));
    await t.pumpAndSettle();
    expect(find.text('9 tampons sur 10'), findsOneWidget);
    expect(server.calls.last, 'POST scan {"force":true}');
  });

  testWidgets('rendez-vous du jour : il compte déjà, on peut ajouter quand même', (t) async {
    const booked = {'minutesAgo': 0, 'reason': 'booking'};
    server.answers.addAll([scan('recent', stampCard(8), booked), scan('stamped', stampCard(9))]);
    await showScanner(t, code);
    expect(find.text('Le rendez-vous d\'aujourd\'hui compte déjà'), findsOneWidget);
    await t.tap(find.text('Ajouter quand même un tampon'));
    await t.pumpAndSettle();
    expect(find.text('9 tampons sur 10'), findsOneWidget);
    await t.tap(find.text('Client suivant'));
    await t.pumpAndSettle();
    await wait(t, 2); // la carte n'est plus devant la caméra

    server.answers.addAll([scan('amount', pointCard(40)), scan('recent', pointCard(40), {...booked, 'points': 8}), scan('earned', pointCard(48), {'points': 8})]);
    await showScanner(t, code);
    await t.tap(find.text('8'));
    await t.pump();
    await t.tap(find.text('Ajouter 8 points'));
    await t.pumpAndSettle();
    expect(find.text('Le rendez-vous d\'aujourd\'hui compte déjà.'), findsOneWidget);
    await t.tap(find.text('Ajouter quand même ces points'));
    await t.pumpAndSettle();
    expect(find.text('8 points ajoutés'), findsOneWidget);
    expect(server.calls.last, 'POST scan {"force":true,"amount":8.0}');
  });

  testWidgets('carte pleine : offrir la récompense', (t) async {
    server.answers.addAll([scan('full', stampCard(10)), stampCard(0)]);
    await showScanner(t, code);
    await t.tap(find.text('Offrir : Un café offert'));
    await t.pumpAndSettle();
    expect(find.text('Récompense offerte'), findsOneWidget);
    expect(find.textContaining('Offrir :'), findsNothing);
  });

  testWidgets('points : montant, ajout, puis récompense', (t) async {
    server.answers.addAll([scan('amount', pointCard(40)), scan('earned', pointCard(58), {'points': 18}), pointCard(8)]);
    await showScanner(t, code);
    for (final k in ['1', '8', ',', '5', '0', '0']) {
      await t.tap(find.text(k)); // la 3e décimale est ignorée
    }
    await t.pump();
    expect(find.text('18,50 CHF'), findsOneWidget);
    await t.tap(find.text('Ajouter 18 points'));
    await t.pumpAndSettle();
    expect(find.text('18 points ajoutés'), findsOneWidget);
    await t.tap(find.text('Offrir'));
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(TextButton, 'Offrir'));
    await t.pumpAndSettle();
    expect(find.text('Offert : Boisson offerte'), findsOneWidget);
    expect(server.calls, ['POST scan {"force":false}', 'POST scan {"force":false,"amount":18.5}', 'POST redeem {"rewardId":"b"}']);
  });

  testWidgets('clients : chiffres du mois, puis historique d\'une fiche', (t) async {
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    server.answers.addAll([
      [{'_id': 'c1', 'name': 'Léa Morel', 'phone': '', 'email': '', 'loyalty': stampCard(3)}],
      {'visits': 84, 'rewards': 1, 'newClients': 9},
      {'booking': false, 'events': [{'at': '2026-01-05T10:00:00Z', 'kind': 'reward', 'name': ''}, {'at': '2026-01-05T09:00:00Z', 'kind': 'stamps', 'value': 1}]},
    ]);
    await t.pumpWidget(MaterialApp(theme: Brand.theme(), home: Scaffold(body: ClientsScreen(api: server.api, settings: CardSettings.fromJson({'enabled': true})))));
    await t.pumpAndSettle();
    expect(find.text('84'), findsOneWidget);
    expect(find.text('récompense offerte'), findsOneWidget);
    await t.tap(find.text('Léa Morel'));
    await t.pumpAndSettle();
    expect(find.text('+ 1 tampon'), findsOneWidget);
    expect(find.text('Récompense offerte'), findsOneWidget);
    expect(find.text('05.01.2026'), findsNWidgets(2));
  });

  testWidgets('mauvais code, autre commerce, réseau coupé', (t) async {
    await showScanner(t, 'https://kreno.ch/carte/cafe');
    expect(find.textContaining('code d\'inscription'), findsOneWidget);
    expect(server.calls, isEmpty);
    await t.pump(const Duration(seconds: 4));

    server.answers.add(refused(404, 'Client introuvable'));
    await showScanner(t, code);
    expect(find.textContaining('autre commerce'), findsOneWidget);
    await t.tap(find.text('Scanner une autre carte').first);
    await t.pumpAndSettle();

    server.answers.addAll([refused(500, 'Erreur serveur'), scan('stamped', stampCard(1))]);
    await t.tap(find.text('viser'));
    await t.pumpAndSettle();
    await t.tap(find.text('Réessayer'));
    await t.pumpAndSettle();
    expect(find.text('1 tampon sur 10'), findsOneWidget);
  });

  testWidgets('session expirée : retour à la connexion', (t) async {
    SharedPreferences.setMockInitialValues({'token': 't', 'shopId': 's1', 'role': 'owner'});
    final api = server.api;
    await api.restore();
    server.answers.add(refused(401, 'Authentification requise'));
    await t.pumpWidget(FideliteApp(api: api));
    await t.pumpAndSettle();
    expect(find.text('Se connecter'), findsOneWidget);
  });

  testWidgets('passer aux points garde la récompense actuelle, un employé ne peut rien changer', (t) async {
    t.view.physicalSize = const Size(1170, 3600);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final json = {'enabled': true, 'pointsAllowed': true, 'stampsRequired': 10, 'reward': 'Un café offert', 'salon': {'name': 'Café du Port'}};
    Widget screen(Api api) => MaterialApp(
        theme: Brand.theme(), home: Scaffold(body: CardScreen(key: UniqueKey(), api: api, settings: CardSettings.fromJson(json), onChanged: (_) {})));

    await t.pumpWidget(screen(server.api..role = 'owner'));
    server.answers.add({...json, 'mode': 'points', 'rewards': rewards});
    await t.tap(find.text('Points'));
    await t.pumpAndSettle();
    await t.tap(find.text('Passer aux points'));
    await t.pumpAndSettle();
    expect(server.calls.single, 'PUT loyalty-settings {"mode":"points","rewards":[{"name":"Un café offert","points":100}]}');

    await t.pumpWidget(screen(server.api..role = 'employee'));
    await t.tap(find.text('Récompense'));
    await t.pumpAndSettle();
    expect(find.byType(BottomSheet), findsNothing);
    expect(find.textContaining('propriétaire'), findsOneWidget);
  });

  void phone(WidgetTester t) {
    t.view.physicalSize = const Size(1170, 2532);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
  }

  final fresh = {'enabled': true, 'pointsAllowed': true, 'setup': true, 'stampsRequired': 10, 'reward': 'Une prestation offerte', 'salon': {'name': 'Chez Mario'}};

  testWidgets('commerce neuf : démarrage guidé, un seul enregistrement, puis essai sans rien envoyer', (t) async {
    phone(t);
    final saved = {...fresh, 'setup': false, 'mode': 'points', 'rewards': rewards, 'joinUrl': 'https://kreno.ch/carte/mario'};
    server.answers.addAll([fresh, saved]);
    await t.pumpWidget(MaterialApp(theme: Brand.theme(), home: HomeScreen(api: server.api..role = 'owner')));
    await t.pumpAndSettle();
    expect(find.textContaining('Quel est votre commerce'), findsOneWidget);
    expect(find.byType(NavigationBar), findsNothing);
    expect(t.widget<FilledButton>(find.byType(FilledButton)).onPressed, isNull);

    await t.tap(find.text('Barbier, coiffeur'));
    await t.pump();
    await t.tap(find.text('Continuer'));
    await t.pump();
    expect(find.text('Une coupe offerte'), findsNWidgets(2));
    await t.tap(find.text('Retour'));
    await t.pump();
    await t.tap(find.text('Restaurant, kebab'));
    await t.pump();
    await t.tap(find.text('Continuer'));
    await t.pump();
    // Une récompense retirée, une autre changée.
    await t.tap(find.text('Plat offert'));
    await t.pumpAndSettle();
    await t.tap(find.text('Supprimer cette récompense'));
    await t.pumpAndSettle();
    await t.tap(find.text('Menu offert'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).last, '40');
    await t.tap(find.text('Enregistrer'));
    await t.pumpAndSettle();
    await t.tap(find.text('Continuer'));
    await t.pump();
    expect(find.text('Chez Mario'), findsOneWidget);
    expect(server.calls, ['GET loyalty-settings']);
    await t.tap(find.text('Terminer'));
    await t.pumpAndSettle();
    expect(server.calls.last,
        'PUT loyalty-settings {"enabled":true,"mode":"points","stampsRequired":10,"reward":"Un menu offert","pointsPerChf":1,"rewards":[{"name":"Menu offert","points":40},{"name":"Boisson offerte","points":50}],"cardColor":"#D7263D"}');

    await t.tap(find.text('Essayer avec une carte de test'));
    await t.pumpAndSettle();
    expect(find.text('40 points'), findsOneWidget);
    await t.tap(find.text('Scanner cette carte'));
    await t.pumpAndSettle();
    await t.tap(find.text('2'));
    await t.tap(find.text('0'));
    await t.pump();
    await t.tap(find.text('Ajouter 20 points'));
    await t.pumpAndSettle();
    await t.tap(find.text('Offrir'));
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(TextButton, 'Offrir'));
    await t.pumpAndSettle();
    expect(find.text('Offert : Boisson offerte'), findsOneWidget);
    await t.tap(find.text('Revoir la carte'));
    await t.pumpAndSettle();
    expect(find.text('10 points'), findsOneWidget);
    expect(server.calls, hasLength(2));
    await t.pageBack();
    await t.pumpAndSettle();
    expect(find.text('Commencer à scanner'), findsOneWidget);
  });

  testWidgets('guide : jamais pour un employé, ni pour un commerce déjà réglé', (t) async {
    phone(t);
    for (final (role, setup) in [('employee', true), ('owner', false)]) {
      server.answers.add({...fresh, 'setup': setup});
      await t.pumpWidget(MaterialApp(theme: Brand.theme(), home: HomeScreen(key: UniqueKey(), api: server.api..role = role)));
      await t.pump();
      await t.pump();
      expect(find.textContaining('Quel est votre commerce'), findsNothing);
      expect(find.byType(NavigationBar), findsOneWidget);
    }
  });

  testWidgets('carte de test à tampons : deux scans, carte pleine, récompense', (t) async {
    phone(t);
    await t.pumpWidget(MaterialApp(theme: Brand.theme(), home: DemoScreen(settings: CardSettings.fromJson({...fresh, 'reward': 'Un café offert'}))));
    for (final expected in ['Tampon ajouté', 'Carte pleine !']) {
      await t.tap(find.text('Scanner cette carte'));
      await t.pumpAndSettle();
      expect(find.text(expected), findsOneWidget);
      if (expected == 'Tampon ajouté') await t.tap(find.text('Revoir la carte'));
      await t.pumpAndSettle();
    }
    await t.tap(find.text('Offrir : Un café offert'));
    await t.pumpAndSettle();
    await t.tap(find.text('Revoir la carte'));
    await t.pumpAndSettle();
    expect(find.text('0/10'), findsOneWidget);
    await t.tap(find.text('Recommencer l\'essai'));
    await t.pump();
    expect(find.text('8/10'), findsOneWidget);
    expect(server.calls, isEmpty);
  });

  testWidgets('clients absents : message seulement à ceux qui l\'acceptent', (t) async {
    phone(t);
    String ago(int days) => DateTime.now().subtract(Duration(days: days)).toUtc().toIso8601String();
    Map<String, dynamic> client(String id, String name, int days, {bool offers = true, Map<String, dynamic> more = const {}}) =>
        {'_id': id, 'name': name, 'phone': '079', 'email': 'a@example.com', 'offers': {'ok': offers}, 'loyalty': {...stampCard(8), 'lastVisit': ago(days)}, ...more};
    final list = [
      client('c1', 'Léa Morel', 34),
      client('c2', 'Tim Weber', 40, offers: false),
      client('c3', 'Sofia Rossi', 5),
      client('c4', 'Karim Benali', 50, more: {'insights': {'nextBooking': '2099-01-01'}}),
    ];
    server.answers.addAll([list, {'visits': 1, 'rewards': 0, 'newClients': 0}, {'sentAt': 'x'}, list, {'visits': 1, 'rewards': 0, 'newClients': 0}]);
    final settings = CardSettings.fromJson({'enabled': true, 'welcome': false, 'salon': {'name': 'Café du Port'}});
    await t.pumpWidget(MaterialApp(theme: Brand.theme(), home: Scaffold(body: ClientsScreen(api: server.api, settings: settings))));
    await t.pumpAndSettle();
    await t.tap(find.text('À faire revenir 2'));
    await t.pumpAndSettle();
    expect(find.text('Sofia Rossi'), findsNothing);
    expect(find.text('Karim Benali'), findsNothing);
    expect(find.textContaining('n\'a pas accepté'), findsOneWidget);
    await t.tap(find.text('Léa Morel'));
    await t.pumpAndSettle();
    expect(find.text('Dernier passage il y a 34 jours'), findsOneWidget);
    await t.tap(find.text('Envoyer par e-mail'));
    await t.pumpAndSettle();
    expect(server.calls, contains('POST send {"channel":"email","text":"Bonjour Léa ! Il vous manque 2 tampons chez Café du Port pour votre récompense : Un café offert. À bientôt ?"}'));
    expect(find.text('Clients'), findsOneWidget);
  });

  testWidgets('retour automatique au scanner, arrêté dès qu\'on touche l\'écran', (t) async {
    server.answers.addAll([scan('stamped', stampCard(3)), scan('stamped', stampCard(4)), scan('stamped', stampCard(10))]);
    await showScanner(t, code, autoReturn: true);
    expect(find.textContaining('Retour au scanner'), findsOneWidget);
    await wait(t, 4);
    expect(find.text('Scanner un client'), findsOneWidget);
    // La même carte encore devant la caméra n'est pas renvoyée.
    await t.tap(find.text('viser'));
    await wait(t, 1);
    expect(server.calls, hasLength(1));
    await wait(t, 2);

    await t.tap(find.text('viser'));
    await wait(t, 1);
    await t.tap(find.text('Léa Morel'));
    await wait(t, 6);
    expect(find.text('Tampon ajouté'), findsOneWidget);
    expect(find.textContaining('Retour au scanner'), findsNothing);
    await t.tap(find.text('Client suivant'));
    await wait(t, 3);

    // Récompense à offrir : l'écran reste.
    await t.tap(find.text('viser'));
    await wait(t, 6);
    expect(find.text('Offrir : Un café offert'), findsOneWidget);
  });

  testWidgets('équipe : inviter un employé, accès affichés une fois, puis le retirer', (t) async {
    phone(t);
    const mario = {'_id': 'o1', 'name': 'Mario', 'role': 'owner'}, julie = {'_id': 'e1', 'name': 'Julie', 'email': 'julie@example.com', 'role': 'employee'};
    server.answers.addAll([[mario], julie, [mario, julie], {}, [mario]]);
    await t.pumpWidget(MaterialApp(theme: Brand.theme(), home: TeamScreen(api: server.api)));
    await t.pumpAndSettle();
    await t.tap(find.text('Inviter un employé'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).first, 'Julie');
    await t.tap(find.text('Créer son accès'));
    await t.pump();
    expect(find.textContaining('adresse e-mail valable'), findsOneWidget);
    await t.enterText(find.byType(TextField).last, 'julie@example.com');
    await t.tap(find.text('Créer son accès'));
    await t.pumpAndSettle();
    final sent = RegExp(r'"password":"(\w{10})"').firstMatch(server.calls[1])![1]!;
    expect(find.textContaining('Mot de passe : $sent'), findsOneWidget);
    await t.tap(find.text('Terminé'));
    await t.pumpAndSettle();
    await t.tap(find.text('Julie'));
    await t.pumpAndSettle();
    await t.tap(find.text('Retirer de l\'équipe'));
    await t.pumpAndSettle();
    await t.tap(find.text('Retirer'));
    await t.pumpAndSettle();
    expect(server.calls[3], 'DELETE e1');
    expect(find.text('Julie'), findsNothing);
  });
}
