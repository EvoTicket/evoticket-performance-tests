
BEGIN;

-- ============================================================
-- GUARD: ensure at least one organization_profile exists
-- (organizer_id in events = organization_profiles.id, NOT user_id)
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM iam_service.organization_profiles
  ) THEN
    RAISE EXCEPTION 'No organization profile found. Please create a verified organizer profile before seeding PLT performance data.';
  END IF;
END $$;

WITH
    -- organizer.id  = organization_profiles.id  (what IAM returns for /api/internal/organizations/{id})
    -- organizer.user_id = the actual user behind it (used for assigned_by references)
    organizer AS (
        SELECT
            op.id::bigint        AS id,
            op.user_id::bigint   AS user_id
        FROM iam_service.organization_profiles op
        ORDER BY
            CASE WHEN op.status = 'VERIFIED' THEN 0 ELSE 1 END,
            op.id
        LIMIT 1
    ),
    buyer AS (
        SELECT COALESCE(
            (SELECT id FROM iam_service.users WHERE email = 'buyer@example.com' LIMIT 1),
            (SELECT id FROM iam_service.users WHERE email LIKE 'plt\_buyer\_%@evoticket.test' ESCAPE '\' ORDER BY id LIMIT 1),
            (SELECT id FROM iam_service.users ORDER BY id LIMIT 1),
            1
        )::bigint AS id
    ),
    checker AS (
        SELECT COALESCE(
            (SELECT id FROM iam_service.users WHERE email = 'checker@example.com' LIMIT 1),
            (SELECT id FROM iam_service.users ORDER BY id LIMIT 1),
            1
        )::bigint AS id
    ),

-- ============================================================
-- UPSERT location reference data
-- ============================================================
upsert_inventory_province AS (
  INSERT INTO inventory_service.provinces(code, name, division_type, codename, phone_code)
  VALUES (1, 'Thành phố Hồ Chí Minh', 'thành phố trung ương', 'thanh_pho_ho_chi_minh', 28)
  ON CONFLICT (code) DO UPDATE
  SET name          = EXCLUDED.name,
      division_type = EXCLUDED.division_type,
      codename      = EXCLUDED.codename,
      phone_code    = EXCLUDED.phone_code
  RETURNING code
),
upsert_inventory_ward AS (
  INSERT INTO inventory_service.wards(code, name, division_type, codename, province_code)
  VALUES (4, 'Phường Bến Nghé', 'phường', 'phuong_ben_nghe', 1)
  ON CONFLICT (code) DO UPDATE
  SET name          = EXCLUDED.name,
      division_type = EXCLUDED.division_type,
      codename      = EXCLUDED.codename,
      province_code = EXCLUDED.province_code
  RETURNING code
),

-- ============================================================
-- EVENT 1: Flash Sale  (browse/search, hold, primary-order, spike, stress)
-- organizer_id = organization_profiles.id  (confirmed from JwtService & EventService)
-- ============================================================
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
    'Performance test event for browse/search, ticket hold, primary order, spike and stress testing. Safe to delete.',
    'PLT Arena',
    '1 Performance Street',
    4,
    1,
    false,
    'OFFLINE',
    'https://res.cloudinary.com/dvnnvjtau/image/upload/v1779873450/plt-flash-sale-banner_yarm9w.jpg',
    'https://res.cloudinary.com/dvnnvjtau/image/upload/v1779873451/plt-resale-banner_upmvfz.jpg',
    'Seeded event for EvoTicket performance testing.',
    5000,
    organizer.id,   -- organization_profiles.id, NOT user_id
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
  RETURNING id, event_name
),
flash_showtime AS (
  INSERT INTO inventory_service.showtimes(
    event_id, start_datetime, end_datetime, venue, address,
    ward_code, province_code, is_cancelled, created_at, updated_at
  )
  SELECT id, NOW() + INTERVAL '30 days', NOW() + INTERVAL '30 days 4 hours',
         'PLT Arena', '1 Performance Street', 4, 1, false, NOW(), NOW()
  FROM flash_event
  RETURNING id, event_id
),
flash_ticket_types AS (
  INSERT INTO inventory_service.ticket_types(
    type_name, description, price, quantity_total, quantity_sold,
    min_purchase, max_purchase, sale_start_date, sale_end_date,
    ticket_type_status, showtime_id, created_at, updated_at
  )
  SELECT type_name, description, price, quantity_total, 0,
         1, max_purchase,
         NOW() - INTERVAL '1 day', NOW() + INTERVAL '20 days',
         'AVAILABLE', flash_showtime.id, NOW(), NOW()
  FROM flash_showtime
  CROSS JOIN (VALUES
    ('PLT VIP',      'Performance VIP ticket',      2500000::numeric, 500,  4),
    ('PLT Standard', 'Performance standard ticket', 1200000::numeric, 1500, 6),
    ('PLT General',  'Performance general ticket',  500000::numeric,  3000, 10)
  ) AS v(type_name, description, price, quantity_total, max_purchase)
  RETURNING id, type_name, price, showtime_id
),

-- ============================================================
-- EVENT 2: Check-in Peak Test
-- ============================================================
checkin_event AS (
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
    '[PLT] Check-in Peak Test Event',
    'Performance test event for QR/check-in burst testing. Safe to delete.',
    'PLT Gate Stadium',
    '2 Performance Street',
    4,
    1,
    false,
    'OFFLINE',
    'https://res.cloudinary.com/dvnnvjtau/image/upload/v1779873450/plt-flash-sale-banner_yarm9w.jpg',
    'https://res.cloudinary.com/dvnnvjtau/image/upload/v1779873451/plt-resale-banner_upmvfz.jpg',
    'Seeded event for EvoTicket check-in performance testing.',
    1000,
    organizer.id,
    NULL,
    false,
    'Check-in seed event',
    'performance@evoticket.test',
    '0900000001',
    false,
    false,
    false,
    1.1000,
    0.0000,
    'Show QR at entrance.',
    'Use dynamic QR for check-in.',
    'Gate CHECKIN-1.',
    'PUBLISHED',
    4,
    'LIVESTAGE',
    10.776900,
    106.700900,
    NOW(),
    NOW()
FROM organizer
    RETURNING id, event_name
    ),
checkin_showtime AS (
  INSERT INTO inventory_service.showtimes(
    event_id, start_datetime, end_datetime, venue, address,
    ward_code, province_code, is_cancelled, created_at, updated_at
  )
  SELECT id, NOW() + INTERVAL '7 days', NOW() + INTERVAL '7 days 3 hours',
         'PLT Gate Stadium', '2 Performance Street', 4, 1, false, NOW(), NOW()
  FROM checkin_event
  RETURNING id, event_id, start_datetime, end_datetime
),
checkin_ticket_type AS (
  INSERT INTO inventory_service.ticket_types(
    type_name, description, price, quantity_total, quantity_sold,
    min_purchase, max_purchase, sale_start_date, sale_end_date,
    ticket_type_status, showtime_id, created_at, updated_at
  )
  SELECT 'PLT Checkin Ticket', 'Ticket used for check-in performance test',
         300000, 1000, 0, 1, 1,
         NOW() - INTERVAL '10 days', NOW() + INTERVAL '6 days',
         'AVAILABLE', id, NOW(), NOW()
  FROM checkin_showtime
  RETURNING id, type_name, price, showtime_id
),
checker_assignment AS (
  INSERT INTO inventory_service.showtime_checkers(
    showtime_id, checker_id, status, assigned_by, created_at, updated_at
  )
  SELECT checkin_showtime.id, checker.id, 'APPROVED', organizer.user_id, NOW(), NOW()
  FROM checkin_showtime, checker, organizer
  ON CONFLICT (showtime_id, checker_id) DO UPDATE
  SET status     = 'APPROVED',
      updated_at = NOW()
  RETURNING id
),

-- ============================================================
-- EVENT 3: Resale Race Test
-- ============================================================
resale_event AS (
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
    '[PLT] Resale Race Test Event',
    'Performance test event for resale/race-condition testing. Safe to delete.',
    'PLT Resale Hall',
    '3 Performance Street',
    4,
    1,
    false,
    'OFFLINE',
    'https://res.cloudinary.com/dvnnvjtau/image/upload/v1779873451/plt-resale-banner_upmvfz.jpg',
    'https://res.cloudinary.com/dvnnvjtau/image/upload/v1779873450/plt-flash-sale-banner_yarm9w.jpg',
    'Seeded event for EvoTicket resale performance testing.',
    300,
    organizer.id,
    NULL,
    false,
    'Resale seed event',
    'performance@evoticket.test',
    '0900000002',
    false,
    false,
    true,
    1.1000,
    0.0500,
    'Show QR at entrance.',
    'Use dynamic QR for check-in.',
    'Gate RESALE-1.',
    'PUBLISHED',
    4,
    'LIVESTAGE',
    10.776900,
    106.700900,
    NOW(),
    NOW()
FROM organizer
    RETURNING id, event_name
    ),
resale_showtime AS (
  INSERT INTO inventory_service.showtimes(
    event_id, start_datetime, end_datetime, venue, address,
    ward_code, province_code, is_cancelled, created_at, updated_at
  )
  SELECT id, NOW() + INTERVAL '14 days', NOW() + INTERVAL '14 days 3 hours',
         'PLT Resale Hall', '3 Performance Street', 4, 1, false, NOW(), NOW()
  FROM resale_event
  RETURNING id, event_id, start_datetime, end_datetime
),
resale_ticket_type AS (
  INSERT INTO inventory_service.ticket_types(
    type_name, description, price, quantity_total, quantity_sold,
    min_purchase, max_purchase, sale_start_date, sale_end_date,
    ticket_type_status, showtime_id, created_at, updated_at
  )
  SELECT 'PLT Resale Ticket', 'Ticket used for resale performance test',
         400000, 300, 0, 1, 1,
         NOW() - INTERVAL '10 days', NOW() + INTERVAL '13 days',
         'AVAILABLE', id, NOW(), NOW()
  FROM resale_showtime
  RETURNING id, type_name, price, showtime_id
),

-- ============================================================
-- ORDERS + ITEMS + ASSETS for check-in event
-- ============================================================
checkin_orders AS (
  INSERT INTO order_service.orders(
    order_code, user_id, full_name, phone_number, email, payment_method,
    total_amount, discount_amount, final_amount, order_status, order_type,
    event_id, booking_session_id, created_at, updated_at
  )
  SELECT
    format('PLT-CHECKIN-%04s', n),
    buyer.id,
    'PLT Buyer',
    '0900000201',
    'buyer@example.com',
    'SEPAY',
    300000,
    0,
    300000,
    'CONFIRMED',
    'PRIMARY',
    checkin_event.id,
    format('PLT-CHECKIN-SESSION-%04s', n),
    NOW(),
    NOW()
  FROM generate_series(1, 120) AS n, buyer, checkin_event
  RETURNING id, order_code, user_id, event_id
),
checkin_items AS (
  INSERT INTO order_service.order_items(
    order_id, ticket_type_id, ticket_type_name, unit_price,
    ticket_code, token_id,
    from_block, to_block, contract_address,
    created_at, updated_at
  )
  SELECT
    o.id,
    checkin_ticket_type.id,
    checkin_ticket_type.type_name,
    checkin_ticket_type.price,
    'PLT-CHECKIN-TICKET-' || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
    'PLT-CHECKIN-TOKEN-'  || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
    NULL,   -- from_block  (not minted yet)
    NULL,   -- to_block
    NULL,   -- contract_address
    NOW(),
    NOW()
  FROM checkin_orders o, checkin_ticket_type
  RETURNING id, order_id, ticket_type_id, ticket_type_name, unit_price, ticket_code, token_id
),
checkin_assets AS (
  INSERT INTO order_service.ticket_assets(
    asset_code, order_item_id, original_order_id, original_order_code,
    event_id, event_name, showtime_id, event_start_time, event_end_time,
    venue_name, venue_address, category, province_code,
    ticket_type_id, ticket_type_name, ticket_code, original_price,
    original_buyer_id, current_owner_id, access_status, chain_status,
    token_id, qr_secret_version,
    -- blockchain fields (nullable – not minted in seed)
    tx_hash, from_block, to_block, contract_address, to_wallet, metadata_uri,
    qr_secret_hash, used_at,
    version, created_at, updated_at
  )
  SELECT
    'PLT-ASSET-' || ci.ticket_code,
    ci.id,
    o.id,
    o.order_code,
    ce.id,
    ce.event_name,
    cs.id,
    cs.start_datetime,
    cs.end_datetime,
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
    'MINTED',
    ci.token_id,
    1,
    -- blockchain nullable fields
    NULL, NULL, NULL, NULL, NULL, NULL,
    NULL, NULL,
    0,
    NOW(),
    NOW()
  FROM checkin_items ci
  JOIN checkin_orders o  ON o.id  = ci.order_id
  JOIN checkin_event ce  ON ce.id = o.event_id
  JOIN checkin_showtime cs ON cs.event_id = ce.id
  RETURNING id, ticket_code, original_order_id, event_id, showtime_id, ticket_type_name, current_owner_id
),
checkin_access_state AS (
  INSERT INTO checkin_service.ticket_access_state(
    ticket_asset_id, ticket_code, order_id, event_id, showtime_id,
    ticket_type_name, zone_label, seat_label, current_owner_id,
    qr_version, access_status,
    allowed_gate_ids, gate_policy_snapshot,
    used_at, used_by_checker_id, used_at_gate_id,
    version, created_at, updated_at
  )
  SELECT
    id,
    ticket_code,
    original_order_id,
    event_id,
    showtime_id,
    ticket_type_name,
    'PLT-ZONE',
    NULL,
    current_owner_id,
    1,
    'VALID',
    NULL,   -- allowed_gate_ids
    NULL,   -- gate_policy_snapshot
    NULL,   -- used_at
    NULL,   -- used_by_checker_id
    NULL,   -- used_at_gate_id
    0,
    NOW(),
    NOW()
  FROM checkin_assets
  RETURNING id
),

-- ============================================================
-- ORDERS + ITEMS + ASSETS for resale event
-- ============================================================
resale_orders AS (
  INSERT INTO order_service.orders(
    order_code, user_id, full_name, phone_number, email, payment_method,
    total_amount, discount_amount, final_amount, order_status, order_type,
    event_id, booking_session_id, created_at, updated_at
  )
  SELECT
    format('PLT-RESALE-SEED-%04s', n),
    buyer.id,
    'PLT Resale Seller',
    '0900000201',
    'buyer@example.com',
    'SEPAY',
    400000,
    0,
    400000,
    'CONFIRMED',
    'PRIMARY',
    resale_event.id,
    format('PLT-RESALE-SESSION-%04s', n),
    NOW(),
    NOW()
  FROM generate_series(1, 40) AS n, buyer, resale_event
  RETURNING id, order_code, user_id, event_id
),
resale_items AS (
  INSERT INTO order_service.order_items(
    order_id, ticket_type_id, ticket_type_name, unit_price,
    ticket_code, token_id,
    from_block, to_block, contract_address,
    created_at, updated_at
  )
  SELECT
    o.id,
    resale_ticket_type.id,
    resale_ticket_type.type_name,
    resale_ticket_type.price,
    'PLT-RESALE-TICKET-' || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
    'PLT-RESALE-TOKEN-'  || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
    NULL,
    NULL,
    NULL,
    NOW(),
    NOW()
  FROM resale_orders o, resale_ticket_type
  RETURNING id, order_id, ticket_type_id, ticket_type_name, unit_price, ticket_code, token_id
),
resale_assets AS (
  INSERT INTO order_service.ticket_assets(
    asset_code, order_item_id, original_order_id, original_order_code,
    event_id, event_name, showtime_id, event_start_time, event_end_time,
    venue_name, venue_address, category, province_code,
    ticket_type_id, ticket_type_name, ticket_code, original_price,
    original_buyer_id, current_owner_id, access_status, chain_status,
    token_id, qr_secret_version,
    tx_hash, from_block, to_block, contract_address, to_wallet, metadata_uri,
    qr_secret_hash, used_at,
    version, created_at, updated_at
  )
  SELECT
    'PLT-ASSET-' || ri.ticket_code,
    ri.id,
    o.id,
    o.order_code,
    re.id,
    re.event_name,
    rs.id,
    rs.start_datetime,
    rs.end_datetime,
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
    'MINTED',
    ri.token_id,
    1,
    NULL, NULL, NULL, NULL, NULL, NULL,
    NULL, NULL,
    0,
    NOW(),
    NOW()
  FROM resale_items ri
  JOIN resale_orders o  ON o.id  = ri.order_id
  JOIN resale_event re  ON re.id = o.event_id
  JOIN resale_showtime rs ON rs.event_id = re.id
  RETURNING id, ticket_code, original_order_id, event_id, showtime_id, ticket_type_name, current_owner_id, original_price
),
resale_access_state AS (
  INSERT INTO checkin_service.ticket_access_state(
    ticket_asset_id, ticket_code, order_id, event_id, showtime_id,
    ticket_type_name, zone_label, seat_label, current_owner_id,
    qr_version, access_status,
    allowed_gate_ids, gate_policy_snapshot,
    used_at, used_by_checker_id, used_at_gate_id,
    version, created_at, updated_at
  )
  SELECT
    id,
    ticket_code,
    original_order_id,
    event_id,
    showtime_id,
    ticket_type_name,
    'PLT-RESALE-ZONE',
    NULL,
    current_owner_id,
    1,
    'LOCKED_RESALE',
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    NOW(),
    NOW()
  FROM resale_assets
  RETURNING id
),

-- ============================================================
-- RESALE LISTINGS
-- ResaleListing entity: buyer_id, payment_order_id, sold_at,
-- cancelled_at, reserved_until, reservation_session_id are all nullable
-- ============================================================
resale_listings AS (
  INSERT INTO order_service.resale_listings(
    listing_code, ticket_asset_id, seller_id,
    buyer_id, payment_order_id,
    original_price, listing_price,
    price_cap, platform_fee_amount, organizer_royalty_amount,
    seller_payout_amount, status,
    created_at, updated_at, expires_at,
    sold_at, cancelled_at,
    reserved_until, reservation_session_id,
    view_count, version
  )
  SELECT
    'PLT-LISTING-' || LPAD(row_number() OVER (ORDER BY ra.id)::text, 4, '0'),
    ra.id,
    ra.current_owner_id,
    NULL,       -- buyer_id        (not sold yet)
    NULL,       -- payment_order_id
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
    NULL,       -- sold_at
    NULL,       -- cancelled_at
    NULL,       -- reserved_until
    NULL,       -- reservation_session_id
    0,
    0
  FROM resale_assets ra
  RETURNING id, ticket_asset_id
),
link_resale_listing AS (
  UPDATE order_service.ticket_assets ta
  SET current_resale_listing_id = rl.id,
      updated_at                = NOW()
  FROM resale_listings rl
  WHERE ta.id = rl.ticket_asset_id
  RETURNING ta.id
)

-- ============================================================
-- SUMMARY
-- ============================================================
SELECT
  (SELECT id FROM flash_event)          AS flash_event_id,
  (SELECT id FROM checkin_event)        AS checkin_event_id,
  (SELECT id FROM resale_event)         AS resale_event_id,
  (SELECT COUNT(*) FROM flash_ticket_types)  AS flash_ticket_types,
  (SELECT COUNT(*) FROM checkin_assets)      AS checkin_ticket_assets,
  (SELECT COUNT(*) FROM resale_listings)     AS resale_listings,
  -- Show the organizer_id that was used, so you can cross-check with IAM
  (SELECT organizer.id FROM organizer)  AS organizer_profile_id_used;

COMMIT;
