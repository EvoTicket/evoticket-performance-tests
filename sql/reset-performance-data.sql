BEGIN;

-- Check-in side effects
DELETE FROM checkin_service.check_in_log
WHERE ticket_asset_id IN (
  SELECT id FROM order_service.ticket_assets WHERE asset_code LIKE 'PLT-%'
);

DELETE FROM checkin_service.ticket_access_state
WHERE ticket_code LIKE 'PLT-%'
   OR ticket_asset_id IN (
      SELECT id FROM order_service.ticket_assets WHERE asset_code LIKE 'PLT-%'
   );

-- Order/resale/ticket data
DELETE FROM order_service.resale_listings
WHERE listing_code LIKE 'PLT-%'
   OR ticket_asset_id IN (
      SELECT id FROM order_service.ticket_assets WHERE asset_code LIKE 'PLT-%'
   );

DELETE FROM order_service.ticket_provenance
WHERE order_code LIKE 'PLT-%'
   OR resale_listing_code LIKE 'PLT-%'
   OR ticket_asset_id IN (
      SELECT id FROM order_service.ticket_assets WHERE asset_code LIKE 'PLT-%'
   );

DELETE FROM order_service.ticket_assets
WHERE asset_code LIKE 'PLT-%'
   OR ticket_code LIKE 'PLT-%';

DELETE FROM order_service.order_items
WHERE ticket_code LIKE 'PLT-%'
   OR order_id IN (
      SELECT id FROM order_service.orders WHERE order_code LIKE 'PLT-%'
   );

DELETE FROM order_service.orders
WHERE order_code LIKE 'PLT-%'
   OR booking_session_id LIKE 'PLT-%';

-- Inventory performance event data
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
  SELECT id FROM inventory_service.events WHERE event_name LIKE '[PLT]%'
);

DELETE FROM inventory_service.events
WHERE event_name LIKE '[PLT]%';

-- API-created performance users. This does not touch demo users such as buyer@example.com.
DELETE FROM iam_service.user_roles
WHERE user_id IN (
  SELECT id FROM iam_service.users WHERE email LIKE 'plt\_buyer\_%@evoticket.test' ESCAPE '\'
);

DELETE FROM iam_service.users
WHERE email LIKE 'plt\_buyer\_%@evoticket.test' ESCAPE '\';

COMMIT;
