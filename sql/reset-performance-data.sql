-- sql/reset-performance-data.sql

BEGIN;

TRUNCATE TABLE
    order_service.resale_listings,
  order_service.ticket_assets,
  order_service.order_items,
  order_service.orders,
  checkin_service.ticket_access_state,
  inventory_service.showtime_checkers,
  inventory_service.ticket_types,
  inventory_service.showtimes,
  inventory_service.events
RESTART IDENTITY CASCADE;

COMMIT;



BEGIN;

-- 1) Check-in side effects must be removed before ticket/order data.
DELETE FROM checkin_service.check_in_log
WHERE ticket_asset_id IN (
  SELECT id
  FROM order_service.ticket_assets
  WHERE asset_code LIKE 'PLT-%'
     OR ticket_code LIKE 'PLT-%'
);

DELETE FROM checkin_service.ticket_access_state
WHERE ticket_code LIKE 'PLT-%'
   OR ticket_asset_id IN (
      SELECT id
      FROM order_service.ticket_assets
      WHERE asset_code LIKE 'PLT-%'
         OR ticket_code LIKE 'PLT-%'
   );

-- 2) Order-side resale/ticket data.
DELETE FROM order_service.seller_payouts
WHERE resale_listing_id IN (
  SELECT id
  FROM order_service.resale_listings
  WHERE listing_code LIKE 'PLT-%'
     OR ticket_asset_id IN (
        SELECT id
        FROM order_service.ticket_assets
        WHERE asset_code LIKE 'PLT-%'
           OR ticket_code LIKE 'PLT-%'
     )
);

DELETE FROM order_service.resale_listings
WHERE listing_code LIKE 'PLT-%'
   OR ticket_asset_id IN (
      SELECT id
      FROM order_service.ticket_assets
      WHERE asset_code LIKE 'PLT-%'
         OR ticket_code LIKE 'PLT-%'
   );

DELETE FROM order_service.ticket_provenance
WHERE order_code LIKE 'PLT-%'
   OR resale_listing_code LIKE 'PLT-%'
   OR ticket_asset_id IN (
      SELECT id
      FROM order_service.ticket_assets
      WHERE asset_code LIKE 'PLT-%'
         OR ticket_code LIKE 'PLT-%'
   );

DELETE FROM order_service.ticket_assets
WHERE asset_code LIKE 'PLT-%'
   OR ticket_code LIKE 'PLT-%';

DELETE FROM order_service.order_items
WHERE ticket_code LIKE 'PLT-%'
   OR order_id IN (
      SELECT id
      FROM order_service.orders
      WHERE order_code LIKE 'PLT-%'
         OR booking_session_id LIKE 'PLT-%'
   );

DELETE FROM order_service.orders
WHERE order_code LIKE 'PLT-%'
   OR booking_session_id LIKE 'PLT-%';

-- 3) Inventory-side PLT events.
DELETE FROM inventory_service.showtime_checkers
WHERE showtime_id IN (
  SELECT s.id
  FROM inventory_service.showtimes s
  JOIN inventory_service.events e ON e.id = s.event_id
  WHERE e.event_name LIKE '[PLT]%'
);

DELETE FROM inventory_service.ticket_types
WHERE showtime_id IN (
  SELECT s.id
  FROM inventory_service.showtimes s
  JOIN inventory_service.events e ON e.id = s.event_id
  WHERE e.event_name LIKE '[PLT]%'
)
OR type_name LIKE 'PLT %';

DELETE FROM inventory_service.showtimes
WHERE event_id IN (
  SELECT id
  FROM inventory_service.events
  WHERE event_name LIKE '[PLT]%'
);

-- Remove all child records referencing PLT events before deleting events.
DELETE FROM inventory_service.event_views
WHERE event_id IN (
  SELECT id FROM inventory_service.events WHERE event_name LIKE '[PLT]%'
);

DELETE FROM inventory_service.user_favorite_event
WHERE event_id IN (
  SELECT id FROM inventory_service.events WHERE event_name LIKE '[PLT]%'
);

DELETE FROM inventory_service.review_images
WHERE review_id IN (
  SELECT r.id
  FROM inventory_service.reviews r
  JOIN inventory_service.events e ON e.id = r.event_id
  WHERE e.event_name LIKE '[PLT]%'
);

DELETE FROM inventory_service.reviews
WHERE event_id IN (
  SELECT id FROM inventory_service.events WHERE event_name LIKE '[PLT]%'
);

DELETE FROM inventory_service.events
WHERE event_name LIKE '[PLT]%';

-- 4) Optional full cleanup of API-created performance users.
-- Keep this block commented if buyers are seeded by k6 register-buyers.setup.js.
--
-- DELETE FROM iam_service.user_roles
-- WHERE user_id IN (
--   SELECT id
--   FROM iam_service.users
--   WHERE email LIKE 'plt\_buyer\_%@evoticket.test' ESCAPE '\'
-- );
--
-- DELETE FROM iam_service.users
-- WHERE email LIKE 'plt\_buyer\_%@evoticket.test' ESCAPE '\';

COMMIT;
