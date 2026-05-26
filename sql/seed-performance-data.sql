BEGIN;

-- Run reset first so the seed is deterministic and does not contaminate demo data.
\i reset-performance-data.sql

WITH
organizer AS (
  SELECT COALESCE(
    (SELECT id FROM iam_service.users WHERE email = 'organizer@example.com' LIMIT 1),
    (SELECT id FROM iam_service.users WHERE email = 'admin@example.com' LIMIT 1),
    1
  )::bigint AS id
),
buyer AS (
  SELECT COALESCE(
    (SELECT id FROM iam_service.users WHERE email = 'buyer@example.com' LIMIT 1),
    1
  )::bigint AS id
),
checker AS (
  SELECT COALESCE(
    (SELECT id FROM iam_service.users WHERE email = 'checker@example.com' LIMIT 1),
    1
  )::bigint AS id
),
upsert_inventory_province AS (
  INSERT INTO inventory_service.provinces(code, name, division_type, codename, phone_code)
  VALUES (1, 'Thành phố Hồ Chí Minh', 'thành phố trung ương', 'thanh_pho_ho_chi_minh', 28)
  ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
  RETURNING code
),
upsert_inventory_ward AS (
  INSERT INTO inventory_service.wards(code, name, division_type, codename, province_code)
  VALUES (4, 'Phường Bến Nghé', 'phường', 'phuong_ben_nghe', 1)
  ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, province_code = EXCLUDED.province_code
  RETURNING code
),
flash_event AS (
  INSERT INTO inventory_service.events(
    event_name, description, venue, address, ward_code, province_code, is_cancelled,
    event_type, banner_image, thumbnail_image, introduction, total_seats,
    organizer_id, bank_info_id, is_featured, short_description, contact_email,
    contact_phone, allow_multiple_ticket_types_per_order, allow_discount_code,
    allow_resale, max_resale_price_percentage, organizer_royalty_fee_percentage,
    post_purchase_instruction, check_in_instruction, entry_gate_instruction,
    approval_status, current_step, category, latitude, longitude, created_at, updated_at
  )
  SELECT
    '[PLT] Flash Sale Load Test Event',
    'Performance test event for load/spike/stress testing. Safe to delete.',
    'PLT Arena',
    '1 Performance Street',
    4,
    1,
    false,
    'OFFLINE',
    'https://example.com/plt-banner.jpg',
    'https://example.com/plt-thumbnail.jpg',
    'Seeded event for EvoTicket performance testing.',
    5000,
    organizer.id,
    NULL,
    true,
    'Flash sale seed event',
    'performance@evoticket.test',
    '0900000000',
    true,
    false,
    true,
    1.1000,
    0.0500,
    'Show QR at entrance.',
    'Use dynamic QR for check-in.',
    'Gate A/B/C.',
    'PUBLISHED',
    4,
    'LIVESTAGE',
    10.776900,
    106.700900,
    NOW(),
    NOW()
  FROM organizer
  RETURNING id
),
flash_showtime AS (
  INSERT INTO inventory_service.showtimes(event_id, start_datetime, end_datetime, venue, address, ward_code, province_code, is_cancelled, created_at, updated_at)
  SELECT id, NOW() + INTERVAL '30 days', NOW() + INTERVAL '30 days 4 hours', 'PLT Arena', '1 Performance Street', 4, 1, false, NOW(), NOW()
  FROM flash_event
  RETURNING id, event_id
),
flash_ticket_types AS (
  INSERT INTO inventory_service.ticket_types(
    type_name, description, price, quantity_total, quantity_sold, min_purchase, max_purchase,
    sale_start_date, sale_end_date, ticket_type_status, showtime_id, created_at, updated_at
  )
  SELECT type_name, description, price, quantity_total, 0, 1, max_purchase,
         NOW() - INTERVAL '1 day', NOW() + INTERVAL '20 days', 'AVAILABLE', flash_showtime.id, NOW(), NOW()
  FROM flash_showtime
  CROSS JOIN (VALUES
    ('PLT VIP', 'Performance VIP ticket', 2500000::numeric, 500, 4),
    ('PLT Standard', 'Performance standard ticket', 1200000::numeric, 1500, 6),
    ('PLT General', 'Performance general ticket', 500000::numeric, 3000, 10)
  ) AS v(type_name, description, price, quantity_total, max_purchase)
  RETURNING id, type_name, price, showtime_id
),
checkin_event AS (
  INSERT INTO inventory_service.events(
    event_name, description, venue, address, ward_code, province_code, is_cancelled,
    event_type, total_seats, organizer_id, is_featured, short_description, contact_email,
    contact_phone, allow_multiple_ticket_types_per_order, allow_discount_code,
    allow_resale, max_resale_price_percentage, organizer_royalty_fee_percentage,
    approval_status, current_step, category, created_at, updated_at
  )
  SELECT
    '[PLT] Check-in Peak Test Event', 'Performance test event for check-in burst testing.',
    'PLT Gate Stadium', '2 Performance Street', 4, 1, false,
    'OFFLINE', 1000, organizer.id, false, 'Check-in seed event', 'performance@evoticket.test',
    '0900000001', false, false, false, 1.1000, 0.0000,
    'PUBLISHED', 4, 'LIVESTAGE', NOW(), NOW()
  FROM organizer
  RETURNING id, event_name
),
checkin_showtime AS (
  INSERT INTO inventory_service.showtimes(event_id, start_datetime, end_datetime, venue, address, ward_code, province_code, is_cancelled, created_at, updated_at)
  SELECT id, NOW() + INTERVAL '7 days', NOW() + INTERVAL '7 days 3 hours', 'PLT Gate Stadium', '2 Performance Street', 4, 1, false, NOW(), NOW()
  FROM checkin_event
  RETURNING id, event_id
),
checkin_ticket_type AS (
  INSERT INTO inventory_service.ticket_types(type_name, description, price, quantity_total, quantity_sold, min_purchase, max_purchase, sale_start_date, sale_end_date, ticket_type_status, showtime_id, created_at, updated_at)
  SELECT 'PLT Checkin Ticket', 'Ticket used for check-in performance test', 300000, 1000, 0, 1, 1, NOW() - INTERVAL '10 days', NOW() + INTERVAL '6 days', 'AVAILABLE', id, NOW(), NOW()
  FROM checkin_showtime
  RETURNING id, type_name, price, showtime_id
),
checker_assignment AS (
  INSERT INTO inventory_service.showtime_checkers(showtime_id, checker_id, status, assigned_by, created_at, updated_at)
  SELECT checkin_showtime.id, checker.id, 'APPROVED', organizer.id, NOW(), NOW()
  FROM checkin_showtime, checker, organizer
  ON CONFLICT (showtime_id, checker_id) DO UPDATE SET status = 'APPROVED', updated_at = NOW()
  RETURNING id
),
resale_event AS (
  INSERT INTO inventory_service.events(
    event_name, description, venue, address, ward_code, province_code, is_cancelled,
    event_type, total_seats, organizer_id, is_featured, short_description, contact_email,
    contact_phone, allow_multiple_ticket_types_per_order, allow_discount_code,
    allow_resale, max_resale_price_percentage, organizer_royalty_fee_percentage,
    approval_status, current_step, category, created_at, updated_at
  )
  SELECT
    '[PLT] Resale Race Test Event', 'Performance test event for resale/race-condition testing.',
    'PLT Resale Hall', '3 Performance Street', 4, 1, false,
    'OFFLINE', 300, organizer.id, false, 'Resale seed event', 'performance@evoticket.test',
    '0900000002', false, false, true, 1.1000, 0.0500,
    'PUBLISHED', 4, 'LIVESTAGE', NOW(), NOW()
  FROM organizer
  RETURNING id, event_name
),
resale_showtime AS (
  INSERT INTO inventory_service.showtimes(event_id, start_datetime, end_datetime, venue, address, ward_code, province_code, is_cancelled, created_at, updated_at)
  SELECT id, NOW() + INTERVAL '14 days', NOW() + INTERVAL '14 days 3 hours', 'PLT Resale Hall', '3 Performance Street', 4, 1, false, NOW(), NOW()
  FROM resale_event
  RETURNING id, event_id
),
resale_ticket_type AS (
  INSERT INTO inventory_service.ticket_types(type_name, description, price, quantity_total, quantity_sold, min_purchase, max_purchase, sale_start_date, sale_end_date, ticket_type_status, showtime_id, created_at, updated_at)
  SELECT 'PLT Resale Ticket', 'Ticket used for resale performance test', 400000, 300, 0, 1, 1, NOW() - INTERVAL '10 days', NOW() + INTERVAL '13 days', 'AVAILABLE', id, NOW(), NOW()
  FROM resale_showtime
  RETURNING id, type_name, price, showtime_id
),
checkin_orders AS (
  INSERT INTO order_service.orders(order_code, user_id, full_name, phone_number, email, payment_method, total_amount, discount_amount, final_amount, order_status, order_type, event_id, booking_session_id, created_at, updated_at)
  SELECT format('PLT-CHECKIN-%04s', n), buyer.id, 'PLT Buyer', '0900000201', 'buyer@example.com', 'SEPAY', 300000, 0, 300000, 'CONFIRMED', 'PRIMARY', checkin_event.id, format('PLT-CHECKIN-SESSION-%04s', n), NOW(), NOW()
  FROM generate_series(1, 120) AS n, buyer, checkin_event
  RETURNING id, order_code, user_id, event_id
),
checkin_items AS (
  INSERT INTO order_service.order_items(order_id, ticket_type_id, ticket_type_name, unit_price, ticket_code, token_id, created_at, updated_at)
  SELECT o.id, checkin_ticket_type.id, checkin_ticket_type.type_name, checkin_ticket_type.price,
         'PLT-CHECKIN-TICKET-' || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
         'PLT-CHECKIN-TOKEN-' || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
         NOW(), NOW()
  FROM checkin_orders o, checkin_ticket_type
  RETURNING id, order_id, ticket_type_id, ticket_type_name, unit_price, ticket_code, token_id
),
checkin_assets AS (
  INSERT INTO order_service.ticket_assets(
    asset_code, order_item_id, original_order_id, original_order_code, event_id, event_name,
    showtime_id, event_start_time, event_end_time, venue_name, venue_address, category,
    province_code, ticket_type_id, ticket_type_name, ticket_code, original_price,
    original_buyer_id, current_owner_id, access_status, chain_status, token_id,
    qr_secret_version, version, created_at, updated_at
  )
  SELECT
    'PLT-ASSET-' || ci.ticket_code,
    ci.id,
    o.id,
    o.order_code,
    ce.id,
    ce.event_name,
    cs.id,
    cs_start.start_datetime,
    cs_start.end_datetime,
    'PLT Gate Stadium',
    '2 Performance Street',
    'LIVESTAGE',
    1,
    ci.ticket_type_id,
    ci.ticket_type_name,
    ci.ticket_code,
    ci.unit_price,
    o.user_id,
    o.user_id,
    'VALID',
    'WEB2_ONLY',
    ci.token_id,
    1,
    0,
    NOW(),
    NOW()
  FROM checkin_items ci
  JOIN checkin_orders o ON o.id = ci.order_id
  JOIN checkin_event ce ON ce.id = o.event_id
  JOIN checkin_showtime cs ON cs.event_id = ce.id
  JOIN inventory_service.showtimes cs_start ON cs_start.id = cs.id
  RETURNING id, ticket_code, original_order_id, event_id, showtime_id, ticket_type_name, current_owner_id
),
checkin_access_state AS (
  INSERT INTO checkin_service.ticket_access_state(ticket_asset_id, ticket_code, order_id, event_id, showtime_id, ticket_type_name, zone_label, seat_label, current_owner_id, qr_version, access_status, version, created_at, updated_at)
  SELECT id, ticket_code, original_order_id, event_id, showtime_id, ticket_type_name, 'PLT-ZONE', NULL, current_owner_id, 1, 'VALID', 0, NOW(), NOW()
  FROM checkin_assets
  RETURNING id
),
resale_orders AS (
  INSERT INTO order_service.orders(order_code, user_id, full_name, phone_number, email, payment_method, total_amount, discount_amount, final_amount, order_status, order_type, event_id, booking_session_id, created_at, updated_at)
  SELECT format('PLT-RESALE-SEED-%04s', n), buyer.id, 'PLT Resale Seller', '0900000201', 'buyer@example.com', 'SEPAY', 400000, 0, 400000, 'CONFIRMED', 'PRIMARY', resale_event.id, format('PLT-RESALE-SESSION-%04s', n), NOW(), NOW()
  FROM generate_series(1, 40) AS n, buyer, resale_event
  RETURNING id, order_code, user_id, event_id
),
resale_items AS (
  INSERT INTO order_service.order_items(order_id, ticket_type_id, ticket_type_name, unit_price, ticket_code, token_id, created_at, updated_at)
  SELECT o.id, resale_ticket_type.id, resale_ticket_type.type_name, resale_ticket_type.price,
         'PLT-RESALE-TICKET-' || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
         'PLT-RESALE-TOKEN-' || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
         NOW(), NOW()
  FROM resale_orders o, resale_ticket_type
  RETURNING id, order_id, ticket_type_id, ticket_type_name, unit_price, ticket_code, token_id
),
resale_assets AS (
  INSERT INTO order_service.ticket_assets(
    asset_code, order_item_id, original_order_id, original_order_code, event_id, event_name,
    showtime_id, event_start_time, event_end_time, venue_name, venue_address, category,
    province_code, ticket_type_id, ticket_type_name, ticket_code, original_price,
    original_buyer_id, current_owner_id, access_status, chain_status, token_id,
    qr_secret_version, version, created_at, updated_at
  )
  SELECT
    'PLT-ASSET-' || ri.ticket_code,
    ri.id,
    o.id,
    o.order_code,
    re.id,
    re.event_name,
    rs.id,
    rs_start.start_datetime,
    rs_start.end_datetime,
    'PLT Resale Hall',
    '3 Performance Street',
    'LIVESTAGE',
    1,
    ri.ticket_type_id,
    ri.ticket_type_name,
    ri.ticket_code,
    ri.unit_price,
    o.user_id,
    o.user_id,
    'LOCKED_RESALE',
    'WEB2_ONLY',
    ri.token_id,
    1,
    0,
    NOW(),
    NOW()
  FROM resale_items ri
  JOIN resale_orders o ON o.id = ri.order_id
  JOIN resale_event re ON re.id = o.event_id
  JOIN resale_showtime rs ON rs.event_id = re.id
  JOIN inventory_service.showtimes rs_start ON rs_start.id = rs.id
  RETURNING id, ticket_code, original_order_id, event_id, showtime_id, ticket_type_name, current_owner_id, original_price
),
resale_access_state AS (
  INSERT INTO checkin_service.ticket_access_state(ticket_asset_id, ticket_code, order_id, event_id, showtime_id, ticket_type_name, zone_label, seat_label, current_owner_id, qr_version, access_status, version, created_at, updated_at)
  SELECT id, ticket_code, original_order_id, event_id, showtime_id, ticket_type_name, 'PLT-RESALE-ZONE', NULL, current_owner_id, 1, 'LOCKED_RESALE', 0, NOW(), NOW()
  FROM resale_assets
  RETURNING id
),
resale_listings AS (
  INSERT INTO order_service.resale_listings(
    listing_code, ticket_asset_id, seller_id, original_price, listing_price, price_cap,
    platform_fee_amount, organizer_royalty_amount, seller_payout_amount, status,
    created_at, updated_at, expires_at, view_count, version
  )
  SELECT
    'PLT-LISTING-' || LPAD(row_number() OVER (ORDER BY ra.id)::text, 4, '0'),
    ra.id,
    ra.current_owner_id,
    ra.original_price,
    ROUND(ra.original_price * 1.05, 0),
    ROUND(ra.original_price * 1.10, 0),
    ROUND(ra.original_price * 1.05 * 0.02, 0),
    ROUND(ra.original_price * 1.05 * 0.05, 0),
    ROUND(ra.original_price * 1.05 * 0.93, 0),
    'ACTIVE',
    NOW(),
    NOW(),
    NOW() + INTERVAL '13 days',
    0,
    0
  FROM resale_assets ra
  RETURNING id, ticket_asset_id
),
link_resale_listing AS (
  UPDATE order_service.ticket_assets ta
  SET current_resale_listing_id = rl.id, updated_at = NOW()
  FROM resale_listings rl
  WHERE ta.id = rl.ticket_asset_id
  RETURNING ta.id
)
SELECT
  (SELECT id FROM flash_event) AS flash_event_id,
  (SELECT id FROM checkin_event) AS checkin_event_id,
  (SELECT id FROM resale_event) AS resale_event_id,
  (SELECT COUNT(*) FROM flash_ticket_types) AS flash_ticket_types,
  (SELECT COUNT(*) FROM checkin_assets) AS checkin_ticket_assets,
  (SELECT COUNT(*) FROM resale_listings) AS resale_listings;

COMMIT;
