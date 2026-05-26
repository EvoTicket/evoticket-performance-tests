SELECT 'inventory_events' AS item, COUNT(*) AS count
FROM inventory_service.events
WHERE event_name LIKE '[PLT]%'
UNION ALL
SELECT 'inventory_ticket_types', COUNT(*)
FROM inventory_service.ticket_types
WHERE type_name LIKE 'PLT %'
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

-- IDs thường cần copy vào config/script sau khi seed.
SELECT e.id, e.event_name
FROM inventory_service.events e
WHERE e.event_name LIKE '[PLT]%'
ORDER BY e.id;

SELECT tt.id AS ticket_type_id, tt.type_name, s.event_id
FROM inventory_service.ticket_types tt
JOIN inventory_service.showtimes s ON s.id = tt.showtime_id
JOIN inventory_service.events e ON e.id = s.event_id
WHERE e.event_name LIKE '[PLT]%'
ORDER BY e.id, tt.id;

SELECT id AS ticket_asset_id, ticket_code, event_id, showtime_id, current_owner_id, access_status
FROM order_service.ticket_assets
WHERE asset_code LIKE 'PLT-%'
ORDER BY id
LIMIT 20;

SELECT id, listing_code, ticket_asset_id, status, listing_price
FROM order_service.resale_listings
WHERE listing_code LIKE 'PLT-%'
ORDER BY id
LIMIT 20;
