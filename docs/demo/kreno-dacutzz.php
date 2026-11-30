<?php
/**
 * Plugin Name: Kreno — réservation Da Cutzz (production)
 * Description: Les boutons de réservation de Divio ouvrent Kreno (salon dacutzz) au lieu d'Amelia.
 *              Retour arrière : renommer ce fichier en kreno-dacutzz.php.off (Hostinger → Gestionnaire de fichiers).
 * Emplacement : public_html/wp-content/mu-plugins/kreno-dacutzz.php
 * Source : docs/demo/wordpress-golive-snippet.html (dépôt Kreno) — même code.
 */
if (!defined('ABSPATH')) exit;

add_action('wp_footer', function () {
    if (is_admin()) return;
    ?>
<script>
(function () {
  // Répétition avant la bascule : TEST_SEULEMENT = true → le code ne s'active QUE pour qui a ouvert
  // https://dacutzz.ch/?kreno=golive (désactiver : ?kreno=off). Le jour J : mettre false.
  var TEST_SEULEMENT = false;
  if (TEST_SEULEMENT) {
    var q = new URLSearchParams(location.search).get('kreno');
    try {
      if (q === 'golive') sessionStorage.setItem('kreno_golive', '1');
      if (q === 'off') sessionStorage.removeItem('kreno_golive');
      if (sessionStorage.getItem('kreno_golive') !== '1') return;
    } catch (e) { if (q !== 'golive') return; }
  }

  var SLUG = 'dacutzz';
  var KRENO_PAGE = 'https://kreno.ch/s/' + SLUG;
  var OTTILIE = 'https://le-style-ottilie.co-labs.ch/';

  // Boutons qui mènent chez Divio (→ Kreno) et chez Ottilie (→ co-labs).
  var DIVIO = '[id^="amelia-step-booking-btn"], .amelia-step-booking-button-trigger, ' +
              '.employee-card[data-trigger="barber-trigger"], .cta-homme-button';
  var COIFFEUSE = '.employee-card[data-trigger="stylist-trigger"], .prestations-cta-btn';
  // Boutons « Réserver » généraux : ouvrent la fenêtre de choix du site.
  var GENERAL = '#header-booking-link, a[href$="#open-booking"], #booking-main, #booking-contact, #booking-menu';

  var pending = false, failTimer = null;

  function chooser() { return document.getElementById('employee-modal'); }
  function closeChooser() { var m = chooser(); if (m) m.classList.remove('active'); }

  function openKreno() {
    closeChooser();
    if (window.Kreno) { window.Kreno.open(SLUG); return; }
    // Script pas encore chargé : on ouvre dès qu'il arrive, sinon page Kreno complète après 4 s.
    pending = true;
    clearTimeout(failTimer);
    failTimer = setTimeout(function () { if (pending) location.href = KRENO_PAGE; }, 4000);
  }

  function openOttilie() {
    closeChooser();
    var a = document.createElement('a');
    a.href = OTTILIE; a.target = '_blank'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
  }

  function stop(e) { e.preventDefault(); e.stopImmediatePropagation(); }

  // Phase de capture : on passe AVANT Amelia et avant les scripts du thème.
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest(DIVIO)) { stop(e); openKreno(); return; }
    if (t.closest(COIFFEUSE)) { stop(e); openOttilie(); return; }
    // Bouton général sur une page sans fenêtre de choix → accueil avec la fenêtre ouverte.
    if (t.closest(GENERAL) && !chooser()) { stop(e); location.href = '/?reserver=1'; }
  }, true);

  // Arrivée sur l'accueil depuis une autre page : ouvrir la fenêtre de choix.
  function autoOpenChooser() {
    if (/[?&]reserver=1\b/.test(location.search) && chooser()) chooser().classList.add('active');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoOpenChooser);
  else autoOpenChooser();

  var s = document.createElement('script');
  s.src = 'https://kreno.ch/embed.js';
  s.async = true;
  s.onload = function () {
    if (pending && window.Kreno) { clearTimeout(failTimer); pending = false; window.Kreno.open(SLUG); }
  };
  s.onerror = function () { if (pending) location.href = KRENO_PAGE; };
  document.head.appendChild(s);
})();
</script>
    <?php
}, 100);
