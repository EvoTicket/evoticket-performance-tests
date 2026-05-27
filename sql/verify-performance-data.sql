
-- 1) Summary counts. Expected after seed:
--    inventory_events = 3
--    inventory_ticket_types = 5
--    order_ticket_assets = 160
--    checkin_access_state = 160
--    resale_listings = 40
--    plt_buyers = depends on register-buyers.setup.js, usually 100
SELECT 'inventory_events' AS item, COUNT(*) AS count
FROM inventory_service.events
WHERE event_name LIKE '[PLT]%'
UNION ALL
SELECT 'inventory_showtimes', COUNT(*)
FROM inventory_service.showtimes s
JOIN inventory_service.events e ON e.id = s.event_id
WHERE e.event_name LIKE '[PLT]%'
UNION ALL
SELECT 'inventory_ticket_types', COUNT(*)
FROM inventory_service.ticket_types tt
JOIN inventory_service.showtimes s ON s.id = tt.showtime_id
JOIN inventory_service.events e ON e.id = s.event_id
WHERE e.event_name LIKE '[PLT]%'
UNION ALL
SELECT 'order_orders', COUNT(*)
FROM order_service.orders
WHERE order_code LIKE 'PLT-%'
UNION ALL
SELECT 'order_order_items', COUNT(*)
FROM order_service.order_items
WHERE ticket_code LIKE 'PLT-%'
UNION ALL
SELECT 'order_ticket_assets', COUNT(*)
FROM order_service.ticket_assets
WHERE asset_code LIKE 'PLT-%'
UNION ALL
SELECT 'checkin_access_state', COUNT(*)
FROM checkin_service.ticket_access_state
WHERE ticket_code LIKE 'PLT-%'
UNION ALL
SELECT 'resale_listings', COUNT(*)
FROM order_service.resale_listings
WHERE listing_code LIKE 'PLT-%'
UNION ALL
SELECT 'plt_buyers', COUNT(*)
FROM iam_service.users
WHERE email LIKE 'plt\_buyer\_%@evoticket.test' ESCAPE '\';

-- 2) Event IDs to copy into config/local.env.json if needed.
SELECT e.id AS event_id, e.event_name
FROM inventory_service.events e
WHERE e.event_name LIKE '[PLT]%'
ORDER BY e.id;

-- 3) Ticket type IDs for browse/detail/hold/order tests.
SELECT
  e.id AS event_id,
  e.event_name,
  s.id AS showtime_id,
  tt.id AS ticket_type_id,
  tt.type_name,
  tt.price,
  tt.quantity_total,
  tt.quantity_sold,
  tt.ticket_type_status
FROM inventory_service.ticket_types tt
JOIN inventory_service.showtimes s ON s.id = tt.showtime_id
JOIN inventory_service.events e ON e.id = s.event_id
WHERE e.event_name LIKE '[PLT]%'
ORDER BY e.id, s.id, tt.id;

-- 4) Valid ticket assets for check-in tests.
SELECT
  id AS ticket_asset_id,
  ticket_code,
  event_id,
  showtime_id,
  ticket_type_id,
  ticket_type_name,
  current_owner_id,
  access_status,
  chain_status
FROM order_service.ticket_assets
WHERE asset_code LIKE 'PLT-%'
  AND ticket_code LIKE 'PLT-CHECKIN-%'
ORDER BY id
LIMIT 20;

-- 5) Active resale listings for resale tests.
SELECT
  rl.id AS resale_listing_id,
  rl.listing_code,
  rl.ticket_asset_id,
  ta.ticket_code,
  rl.seller_id,
  rl.status,
  rl.original_price,
  rl.listing_price,
  rl.price_cap
FROM order_service.resale_listings rl
JOIN order_service.ticket_assets ta ON ta.id = rl.ticket_asset_id
WHERE rl.listing_code LIKE 'PLT-%'
ORDER BY rl.id
LIMIT 20;

-- 6) Suggested JSON block for local.env.json.
--    Copy the returned values manually if your k6 scripts use config.testData.
SELECT jsonb_pretty(jsonb_build_object(
  'testData', jsonb_build_object(
    'flashEventId', (
      SELECT id FROM inventory_service.events
      WHERE event_name = '[PLT] Flash Sale Load Test Event'
      ORDER BY id DESC LIMIT 1
    ),
    'flashTicketTypeIds', (
      SELECT COALESCE(jsonb_agg(tt.id ORDER BY tt.id), '[]'::jsonb)
      FROM inventory_service.ticket_types tt
      JOIN inventory_service.showtimes s ON s.id = tt.showtime_id
      JOIN inventory_service.events e ON e.id = s.event_id
      WHERE e.event_name = '[PLT] Flash Sale Load Test Event'
    ),
    'checkinEventId', (
      SELECT id FROM inventory_service.events
      WHERE event_name = '[PLT] Check-in Peak Test Event'
      ORDER BY id DESC LIMIT 1
    ),
    'checkinTicketAssetIds', (
      SELECT COALESCE(jsonb_agg(id ORDER BY id), '[]'::jsonb)
      FROM (
        SELECT id
        FROM order_service.ticket_assets
        WHERE asset_code LIKE 'PLT-%'
          AND ticket_code LIKE 'PLT-CHECKIN-%'
        ORDER BY id
        LIMIT 20
      ) x
    ),
    'resaleEventId', (
      SELECT id FROM inventory_service.events
      WHERE event_name = '[PLT] Resale Race Test Event'
      ORDER BY id DESC LIMIT 1
    ),
    'resaleListingIds', (
      SELECT COALESCE(jsonb_agg(id ORDER BY id), '[]'::jsonb)
      FROM (
        SELECT id
        FROM order_service.resale_listings
        WHERE listing_code LIKE 'PLT-%'
          AND status = 'ACTIVE'
        ORDER BY id
        LIMIT 20
      ) x
    )
  )
)) AS suggested_local_env_patch;
