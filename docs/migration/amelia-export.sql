-- ============================================================
-- Export des RDV Amelia (WordPress) → CSV pour scripts/import-bookings-csv.js
-- ============================================================
-- Où : hPanel Hostinger → Bases de données → phpMyAdmin → base WordPress → onglet SQL.
-- Coller TOUTE cette requête → Exécuter. En bas du résultat : « Exporter » →
--   Format : « CSV » (PAS « CSV pour MS Excel »)
--   Options : cocher « Mettre les noms des colonnes en première ligne » (sinon l'import refuse le fichier).
-- ⚠️ Le préfixe des tables peut être différent de « wp_ » (voir wp-config.php : $table_prefix).
-- ⚠️ Amelia enregistre les heures en UTC : importer avec --utc, puis comparer l'« Aperçu » de la
--    simulation avec le calendrier Amelia (un RDV à 10:00 dans Amelia doit sortir à 10:00).
-- Lecture seule : cette requête ne modifie rien.
--
-- id = identifiant de la réservation CLIENT (cb.id), unique par ligne : un même créneau Amelia
-- peut porter plusieurs réservations (ex. une annulée + une nouvelle) → pas de doublon ni d'écrasement.

SELECT
  cb.id                                        AS id,
  DATE(a.bookingStart)                         AS date,
  DATE_FORMAT(a.bookingStart, '%H:%i')         AS time,
  TIMESTAMPDIFF(MINUTE, a.bookingStart, a.bookingEnd) AS duration,
  COALESCE(s.name, '')                         AS service,
  TRIM(CONCAT(COALESCE(p.firstName, ''), ' ', COALESCE(p.lastName, ''))) AS staff,
  TRIM(CONCAT(COALESCE(c.firstName, ''), ' ', COALESCE(c.lastName, ''))) AS client_name,
  COALESCE(c.email, '')                        AS client_email,
  COALESCE(c.phone, '')                        AS client_phone,
  cb.price                                     AS price,
  -- annulé côté RDV OU côté client = annulé
  CASE WHEN cb.status IN ('canceled','rejected','no-show') THEN cb.status ELSE a.status END AS status,
  COALESCE(a.internalNotes, '')                AS notes
FROM wp_amelia_appointments a
JOIN wp_amelia_customer_bookings cb ON cb.appointmentId = a.id
JOIN wp_amelia_users c              ON c.id = cb.customerId
LEFT JOIN wp_amelia_users p         ON p.id = a.providerId
LEFT JOIN wp_amelia_services s      ON s.id = a.serviceId
WHERE a.bookingStart >= CURDATE()
-- Si la simulation signale des RDV d'un autre prestataire (ex. l'ancienne fiche d'Ottilie),
-- enlever les deux tirets au début de la ligne suivante (1 = Divio dans Amelia, à vérifier) :
-- AND a.providerId = 1
ORDER BY a.bookingStart;
