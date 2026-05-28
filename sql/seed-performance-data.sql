BEGIN;

-- ============================================================
-- EvoTicket PLT Performance Seed Data
-- ============================================================
-- Purpose:
--   Seed deterministic data for local/staging performance tests.
--
-- Important rules:
--   1. Do NOT rely on database user id ordering.
--   2. IAM default users may already occupy ids 1..4.
--   3. PLT data must use deterministic emails/codes.
--   4. organizer_id in inventory_service.events is organization_profiles.id,
--      NOT iam_service.users.id.
--   5. Run scripts/setup/register-buyers.setup.js before this file so that
--      plt_buyer_001@evoticket.test exists.
--
-- Expected run order:
--   1. Start Postgres + Redis
--   2. Start IAM/Inventory/Order/Checkin services so tables exist
--   3. Run k6 scripts/setup/register-buyers.setup.js
--   4. Run sql/reset-performance-data.sql
--   5. Run this file
--   6. Run sql/verify-performance-data.sql
-- ============================================================

-- ============================================================
-- 0. IAM reference data for PLT organizer profile
-- ============================================================

INSERT INTO iam_service.provinces(code, name, division_type, codename, phone_code)
VALUES
    (1, 'Thành phố Hồ Chí Minh', 'thành phố trung ương', 'thanh_pho_ho_chi_minh', 28)
    ON CONFLICT (code) DO UPDATE
                              SET name          = EXCLUDED.name,
                              division_type = EXCLUDED.division_type,
                              codename      = EXCLUDED.codename,
                              phone_code    = EXCLUDED.phone_code;

INSERT INTO iam_service.wards(code, name, division_type, codename, province_code)
VALUES
    (4, 'Phường Bến Nghé', 'phường', 'phuong_ben_nghe', 1)
    ON CONFLICT (code) DO UPDATE
                              SET name          = EXCLUDED.name,
                              division_type = EXCLUDED.division_type,
                              codename      = EXCLUDED.codename,
                              province_code = EXCLUDED.province_code;

-- ============================================================
-- 1. Deterministic PLT organizer profile
-- ============================================================

WITH upsert_organizer_user AS (
INSERT INTO iam_service.users(
    email,
    password,
    first_name,
    last_name,
    phone_number,
    date_of_birth,
    avatar_url,
    gender,
    auth_provider,
    user_address,
    province_code,
    ward_code,
    status,
    account_non_expired,
    account_non_locked,
    credentials_non_expired,
    enabled,
    created_at,
    updated_at
)
VALUES (
    'plt.organizer@evoticket.test',
    NULL,
    'PLT',
    'Organizer',
    '0900000401',
    DATE '2000-05-20',
    'https://cellphones.com.vn/sforum/wp-content/uploads/2023/10/avatar-trang-4.jpg',
    'MALE',
    'LOCAL',
    '1 Performance Street',
    1,
    4,
    'ACTIVE',
    true,
    true,
    true,
    true,
    NOW(),
    NOW()
    )
ON CONFLICT (email) DO UPDATE
                           SET first_name              = EXCLUDED.first_name,
                           last_name               = EXCLUDED.last_name,
                           phone_number            = EXCLUDED.phone_number,
                           avatar_url              = EXCLUDED.avatar_url,
                           gender                  = EXCLUDED.gender,
                           auth_provider           = EXCLUDED.auth_provider,
                           user_address            = EXCLUDED.user_address,
                           province_code           = EXCLUDED.province_code,
                           ward_code               = EXCLUDED.ward_code,
                           status                  = EXCLUDED.status,
                           account_non_expired     = true,
                           account_non_locked      = true,
                           credentials_non_expired = true,
                           enabled                 = true,
                           updated_at              = NOW()
                           RETURNING id
                           )
                       INSERT INTO iam_service.user_roles(user_id, role_name)
SELECT u.id, r.role_name
FROM upsert_organizer_user u
         CROSS JOIN (VALUES ('USER'), ('ORGANIZER')) AS r(role_name)
WHERE NOT EXISTS (
    SELECT 1
    FROM iam_service.user_roles ur
    WHERE ur.user_id = u.id
      AND ur.role_name = r.role_name
);

WITH organizer_user AS (
    SELECT id
    FROM iam_service.users
    WHERE email = 'plt.organizer@evoticket.test'
    LIMIT 1
    ),
    updated_org AS (
UPDATE iam_service.organization_profiles op
SET organization_name    = 'EvoTicket Performance Test Organizer',
    legal_name           = 'Công ty TNHH EvoTicket Performance Test',
    tax_code             = 'PLT-ORG-0001',
    logo_url             = 'https://cellphones.com.vn/sforum/wp-content/uploads/2023/10/avatar-trang-4.jpg',
    cover_url            = 'https://res.cloudinary.com/dvnnvjtau/image/upload/v1779873450/plt-flash-sale-banner_yarm9w.jpg',
    description          = 'Verified organizer profile used for EvoTicket performance test seed data.',
    short_description    = 'PLT verified organizer',
    public_bio           = 'Organizer profile reserved for local/staging performance testing.',
    business_address     = '1 Performance Street',
    billing_address      = '1 Performance Street, Phường Bến Nghé, Thành phố Hồ Chí Minh',
    ward_code            = 4,
    province_code        = 1,
    business_phone       = '0900000401',
    business_email       = 'plt.organizer@evoticket.test',
    website              = 'https://evoticket.test',
    business_license_url = 'https://evoticket.test/licenses/plt-organizer.pdf',
    business_type        = 'EVENT_ORGANIZER',
    organization_type    = 'COMPANY',
    verification_level   = 'STANDARD',
    tax_verified         = true,
    status               = 'VERIFIED',
    rejection_reason     = NULL,
    verified_at          = NOW(),
    updated_at           = NOW()
FROM organizer_user ou
WHERE op.user_id = ou.id
   OR op.tax_code = 'PLT-ORG-0001'
    RETURNING op.id
    )
INSERT INTO iam_service.organization_profiles(
    user_id,
    organization_name,
    legal_name,
    tax_code,
    logo_url,
    cover_url,
    description,
    short_description,
    public_bio,
    business_address,
    billing_address,
    ward_code,
    province_code,
    business_phone,
    business_email,
    website,
    business_license_url,
    business_type,
    organization_type,
    verification_level,
    tax_verified,
    status,
    rejection_reason,
    verified_at,
    created_at,
    updated_at
)
SELECT
    ou.id,
    'EvoTicket Performance Test Organizer',
    'Công ty TNHH EvoTicket Performance Test',
    'PLT-ORG-0001',
    'https://cellphones.com.vn/sforum/wp-content/uploads/2023/10/avatar-trang-4.jpg',
    'https://res.cloudinary.com/dvnnvjtau/image/upload/v1779873450/plt-flash-sale-banner_yarm9w.jpg',
    'Verified organizer profile used for EvoTicket performance test seed data.',
    'PLT verified organizer',
    'Organizer profile reserved for local/staging performance testing.',
    '1 Performance Street',
    '1 Performance Street, Phường Bến Nghé, Thành phố Hồ Chí Minh',
    4,
    1,
    '0900000401',
    'plt.organizer@evoticket.test',
    'https://evoticket.test',
    'https://evoticket.test/licenses/plt-organizer.pdf',
    'EVENT_ORGANIZER',
    'COMPANY',
    'STANDARD',
    true,
    'VERIFIED',
    NULL,
    NOW(),
    NOW(),
    NOW()
FROM organizer_user ou
WHERE NOT EXISTS (
    SELECT 1
    FROM updated_org
);

-- ============================================================
-- 2. Hard guards: fail early instead of falling back to admin/default users
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM iam_service.organization_profiles
    WHERE tax_code = 'PLT-ORG-0001'
      AND status = 'VERIFIED'
  ) THEN
    RAISE EXCEPTION 'Missing verified PLT organizer profile PLT-ORG-0001.';
END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM iam_service.users
    WHERE email = 'plt_buyer_001@evoticket.test'
  ) THEN
    RAISE EXCEPTION 'Missing PLT buyer plt_buyer_001@evoticket.test. Run scripts/setup/register-buyers.setup.js before seed-performance-data.sql.';
END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM iam_service.users
    WHERE email = 'checker@example.com'
  ) THEN
    RAISE EXCEPTION 'Missing checker@example.com. Start IAM initializer or seed checker before seed-performance-data.sql.';
END IF;
END $$;

-- ============================================================
-- 3. Main PLT seed data
-- ============================================================

WITH
    constants AS (
        SELECT
            'plt_buyer_001@evoticket.test'::text AS plt_buyer_email,
            'PLT Buyer 001'::text                AS plt_buyer_full_name,
            '0900000201'::text                   AS plt_buyer_phone,
            'checker@example.com'::text          AS checker_email,
            'PLT-ORG-0001'::text                 AS plt_organizer_tax_code
    ),

-- organizer.id = iam_service.organization_profiles.id
-- organizer.user_id = iam_service.users.id of the organizer account
    organizer AS (
        SELECT
            op.id::bigint      AS id,
            op.user_id::bigint AS user_id
        FROM iam_service.organization_profiles op
                 JOIN constants c ON c.plt_organizer_tax_code = op.tax_code
        WHERE op.status = 'VERIFIED'
    LIMIT 1
    ),

-- Performance buyer used as owner of seeded check-in/resale TicketAsset rows.
-- Do not use buyer@example.com here. Do not fallback to ORDER BY id LIMIT 1.
    buyer AS (
SELECT
    u.id::bigint           AS id,
    u.email::text          AS email,
    c.plt_buyer_full_name  AS full_name,
    c.plt_buyer_phone      AS phone_number
FROM iam_service.users u
    JOIN constants c ON c.plt_buyer_email = u.email
    LIMIT 1
    ),

    checker AS (
SELECT
    u.id::bigint AS id
FROM iam_service.users u
    JOIN constants c ON c.checker_email = u.email
    LIMIT 1
    ),

    -- ============================================================
-- 3.1 Inventory location reference data
-- ============================================================
    upsert_inventory_province AS (
INSERT INTO inventory_service.provinces(code, name, division_type, codename, phone_code)
VALUES
    (1, 'Thành phố Hồ Chí Minh', 'thành phố trung ương', 'thanh_pho_ho_chi_minh', 28)
ON CONFLICT (code) DO UPDATE
    SET name          = EXCLUDED.name,
    division_type = EXCLUDED.division_type,
    codename      = EXCLUDED.codename,
    phone_code    = EXCLUDED.phone_code
    RETURNING code
    ),

    upsert_inventory_ward AS (
INSERT INTO inventory_service.wards(code, name, division_type, codename, province_code)
VALUES
    (4, 'Phường Bến Nghé', 'phường', 'phuong_ben_nghe', 1)
ON CONFLICT (code) DO UPDATE
    SET name          = EXCLUDED.name,
    division_type = EXCLUDED.division_type,
    codename      = EXCLUDED.codename,
    province_code = EXCLUDED.province_code
    RETURNING code
    ),

-- ============================================================
-- 3.2 Event 1: Flash Sale Load Test Event
-- Used by browse/search, event detail, booking ticket types,
-- ticket hold, primary order, spike, stress.
-- ============================================================
    flash_event AS (
INSERT INTO inventory_service.events(
    event_name,
    description,
    venue,
    address,
    ward_code,
    province_code,
    is_cancelled,
    event_type,
    banner_image,
    thumbnail_image,
    introduction,
    total_seats,
    organizer_id,
    bank_info_id,
    is_featured,
    short_description,
    contact_email,
    contact_phone,
    allow_multiple_ticket_types_per_order,
    allow_discount_code,
    allow_resale,
    max_resale_price_percentage,
    organizer_royalty_fee_percentage,
    post_purchase_instruction,
    check_in_instruction,
    entry_gate_instruction,
    approval_status,
    current_step,
    category,
    latitude,
    longitude,
    created_at,
    updated_at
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
    60000,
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
    RETURNING id, event_name
    ),

    flash_showtime AS (
INSERT INTO inventory_service.showtimes(
    event_id,
    start_datetime,
    end_datetime,
    venue,
    address,
    ward_code,
    province_code,
    is_cancelled,
    created_at,
    updated_at
)
SELECT
    id,
    NOW() + INTERVAL '30 days',
    NOW() + INTERVAL '30 days 4 hours',
    'PLT Arena',
    '1 Performance Street',
    4,
    1,
    false,
    NOW(),
    NOW()
FROM flash_event
    RETURNING id, event_id
    ),

    flash_ticket_types AS (
INSERT INTO inventory_service.ticket_types(
    type_name,
    description,
    price,
    quantity_total,
    quantity_sold,
    min_purchase,
    max_purchase,
    sale_start_date,
    sale_end_date,
    ticket_type_status,
    showtime_id,
    created_at,
    updated_at
)
SELECT
    v.type_name,
    v.description,
    v.price,
    v.quantity_total,
    0,
    1,
    v.max_purchase,
    NOW() - INTERVAL '1 day',
    NOW() + INTERVAL '20 days',
    'AVAILABLE',
    fs.id,
    NOW(),
    NOW()
FROM flash_showtime fs
    CROSS JOIN (VALUES
    ('PLT VIP',      'Performance VIP ticket',      2500000::numeric, 500,   100),
    ('PLT Standard', 'Performance standard ticket', 1200000::numeric, 1500,  100),
    ('PLT General',  'Performance general ticket',  500000::numeric,  50000, 100000)
    ) AS v(type_name, description, price, quantity_total, max_purchase)
    RETURNING id, type_name, price, showtime_id
    ),

-- ============================================================
-- 3.3 Event 2: Check-in Peak Test Event
-- Used by dynamic QR and checker scan load test.
-- ============================================================
    checkin_event AS (
INSERT INTO inventory_service.events(
    event_name,
    description,
    venue,
    address,
    ward_code,
    province_code,
    is_cancelled,
    event_type,
    banner_image,
    thumbnail_image,
    introduction,
    total_seats,
    organizer_id,
    bank_info_id,
    is_featured,
    short_description,
    contact_email,
    contact_phone,
    allow_multiple_ticket_types_per_order,
    allow_discount_code,
    allow_resale,
    max_resale_price_percentage,
    organizer_royalty_fee_percentage,
    post_purchase_instruction,
    check_in_instruction,
    entry_gate_instruction,
    approval_status,
    current_step,
    category,
    latitude,
    longitude,
    created_at,
    updated_at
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
    2000,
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
    event_id,
    start_datetime,
    end_datetime,
    venue,
    address,
    ward_code,
    province_code,
    is_cancelled,
    created_at,
    updated_at
)
SELECT
    id,
    NOW() + INTERVAL '7 days',
    NOW() + INTERVAL '7 days 3 hours',
    'PLT Gate Stadium',
    '2 Performance Street',
    4,
    1,
    false,
    NOW(),
    NOW()
FROM checkin_event
    RETURNING id, event_id, start_datetime, end_datetime
    ),

    checkin_ticket_type AS (
INSERT INTO inventory_service.ticket_types(
    type_name,
    description,
    price,
    quantity_total,
    quantity_sold,
    min_purchase,
    max_purchase,
    sale_start_date,
    sale_end_date,
    ticket_type_status,
    showtime_id,
    created_at,
    updated_at
)
SELECT
    'PLT Checkin Ticket',
    'Ticket used for check-in performance test',
    300000,
    1500,
    0,
    1,
    1,
    NOW() - INTERVAL '10 days',
    NOW() + INTERVAL '6 days',
    'AVAILABLE',
    id,
    NOW(),
    NOW()
FROM checkin_showtime
    RETURNING id, type_name, price, showtime_id
    ),

    checker_assignment AS (
INSERT INTO inventory_service.showtime_checkers(
    showtime_id,
    checker_id,
    status,
    assigned_by,
    created_at,
    updated_at
)
SELECT
    cs.id,
    checker.id,
    'APPROVED',
    organizer.user_id,
    NOW(),
    NOW()
FROM checkin_showtime cs, checker, organizer
ON CONFLICT (showtime_id, checker_id) DO UPDATE
    SET status     = 'APPROVED',
    updated_at = NOW()
    RETURNING id
    ),

-- Checkin-Service local authorization model.
-- Newer Checkin-Service builds validate online scan against these local tables,
-- not only inventory_service.showtime_checkers.
    checkin_checker_assignment AS (
INSERT INTO checkin_service.checker_assignment(
    checker_id,
    event_id,
    showtime_id,
    allowed_gate_ids,
    role_snapshot,
    valid_from,
    valid_until,
    active,
    created_at,
    updated_at
)
SELECT
    checker.id,
    ce.id,
    cs.id,
    NULL,
    'CHECKER',
    NOW() - INTERVAL '1 day',
    cs.end_datetime + INTERVAL '1 day',
    true,
    NOW(),
    NOW()
FROM checker, checkin_event ce, checkin_showtime cs
WHERE NOT EXISTS (
    SELECT 1
    FROM checkin_service.checker_assignment ca
    WHERE ca.checker_id = checker.id
  AND ca.event_id = ce.id
  AND ca.showtime_id = cs.id
  AND ca.active = true
    )
    RETURNING id
    ),

    checkin_checker_device AS (
INSERT INTO checkin_service.checker_device(
    checker_id,
    device_id,
    device_name,
    platform,
    user_agent,
    app_version,
    registered_at,
    trusted_at,
    last_seen_at,
    trusted,
    revoked_at,
    created_at,
    updated_at
)
SELECT
    checker.id,
    'plt-checker-device-001',
    'PLT Checker Device 001',
    'WEB',
    'k6-performance-test',
    '1.0.0',
    NOW(),
    NOW(),
    NOW(),
    true,
    NULL,
    NOW(),
    NOW()
FROM checker
WHERE NOT EXISTS (
    SELECT 1
    FROM checkin_service.checker_device cd
    WHERE cd.device_id = 'plt-checker-device-001'
    )
    RETURNING id
    ),

-- ============================================================
-- 3.4 Event 3: Resale Race Test Event
-- Used by resale race/ownership transfer test.
-- ============================================================
    resale_event AS (
INSERT INTO inventory_service.events(
    event_name,
    description,
    venue,
    address,
    ward_code,
    province_code,
    is_cancelled,
    event_type,
    banner_image,
    thumbnail_image,
    introduction,
    total_seats,
    organizer_id,
    bank_info_id,
    is_featured,
    short_description,
    contact_email,
    contact_phone,
    allow_multiple_ticket_types_per_order,
    allow_discount_code,
    allow_resale,
    max_resale_price_percentage,
    organizer_royalty_fee_percentage,
    post_purchase_instruction,
    check_in_instruction,
    entry_gate_instruction,
    approval_status,
    current_step,
    category,
    latitude,
    longitude,
    created_at,
    updated_at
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
    event_id,
    start_datetime,
    end_datetime,
    venue,
    address,
    ward_code,
    province_code,
    is_cancelled,
    created_at,
    updated_at
)
SELECT
    id,
    NOW() + INTERVAL '14 days',
    NOW() + INTERVAL '14 days 3 hours',
    'PLT Resale Hall',
    '3 Performance Street',
    4,
    1,
    false,
    NOW(),
    NOW()
FROM resale_event
    RETURNING id, event_id, start_datetime, end_datetime
    ),

    resale_ticket_type AS (
INSERT INTO inventory_service.ticket_types(
    type_name,
    description,
    price,
    quantity_total,
    quantity_sold,
    min_purchase,
    max_purchase,
    sale_start_date,
    sale_end_date,
    ticket_type_status,
    showtime_id,
    created_at,
    updated_at
)
SELECT
    'PLT Resale Ticket',
    'Ticket used for resale performance test',
    400000,
    300,
    0,
    1,
    1,
    NOW() - INTERVAL '10 days',
    NOW() + INTERVAL '13 days',
    'AVAILABLE',
    id,
    NOW(),
    NOW()
FROM resale_showtime
    RETURNING id, type_name, price, showtime_id
    ),

-- ============================================================
-- 3.5 Confirmed orders, items, TicketAsset rows for check-in test
-- ============================================================
    checkin_orders AS (
INSERT INTO order_service.orders(
    order_code,
    user_id,
    full_name,
    phone_number,
    email,
    payment_method,
    total_amount,
    discount_amount,
    final_amount,
    order_status,
    order_type,
    event_id,
    booking_session_id,
    created_at,
    updated_at
)
SELECT
    format('PLT-CHECKIN-%04s', n),
    buyer.id,
    buyer.full_name,
    buyer.phone_number,
    buyer.email,
    'SEPAY',
    300000,
    0,
    300000,
    'CONFIRMED',
    'PRIMARY',
    ce.id,
    format('PLT-CHECKIN-SESSION-%04s', n),
    NOW(),
    NOW()
FROM generate_series(1, 1500) AS n, buyer, checkin_event ce
    RETURNING id, order_code, user_id, event_id
    ),

    checkin_items AS (
INSERT INTO order_service.order_items(
    order_id,
    ticket_type_id,
    ticket_type_name,
    unit_price,
    ticket_code,
    token_id,
    from_block,
    to_block,
    contract_address,
    created_at,
    updated_at
)
SELECT
    o.id,
    ctt.id,
    ctt.type_name,
    ctt.price,
    'PLT-CHECKIN-TICKET-' || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
    'PLT-CHECKIN-TOKEN-'  || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
    NULL,
    NULL,
    NULL,
    NOW(),
    NOW()
FROM checkin_orders o, checkin_ticket_type ctt
    RETURNING id, order_id, ticket_type_id, ticket_type_name, unit_price, ticket_code, token_id
    ),

    checkin_assets AS (
INSERT INTO order_service.ticket_assets(
    asset_code,
    order_item_id,
    original_order_id,
    original_order_code,
    event_id,
    event_name,
    showtime_id,
    event_start_time,
    event_end_time,
    venue_name,
    venue_address,
    category,
    province_code,
    ticket_type_id,
    ticket_type_name,
    ticket_code,
    original_price,
    original_buyer_id,
    current_owner_id,
    access_status,
    chain_status,
    token_id,
    qr_secret_version,
    tx_hash,
    from_block,
    to_block,
    contract_address,
    to_wallet,
    metadata_uri,
    qr_secret_hash,
    used_at,
    version,
    created_at,
    updated_at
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
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    NOW(),
    NOW()
FROM checkin_items ci
    JOIN checkin_orders o    ON o.id = ci.order_id
    JOIN checkin_event ce    ON ce.id = o.event_id
    JOIN checkin_showtime cs ON cs.event_id = ce.id
    RETURNING id, ticket_code, original_order_id, event_id, showtime_id, ticket_type_name, current_owner_id
    ),

    checkin_access_state AS (
INSERT INTO checkin_service.ticket_access_state(
    ticket_asset_id,
    ticket_code,
    order_id,
    event_id,
    showtime_id,
    ticket_type_name,
    zone_label,
    seat_label,
    current_owner_id,
    qr_version,
    access_status,
    allowed_gate_ids,
    gate_policy_snapshot,
    used_at,
    used_by_checker_id,
    used_at_gate_id,
    version,
    created_at,
    updated_at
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
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    NOW(),
    NOW()
FROM checkin_assets
    RETURNING id
    ),

-- ============================================================
-- 3.6 Confirmed orders, items, TicketAsset rows for resale test
-- ============================================================
    resale_orders AS (
INSERT INTO order_service.orders(
    order_code,
    user_id,
    full_name,
    phone_number,
    email,
    payment_method,
    total_amount,
    discount_amount,
    final_amount,
    order_status,
    order_type,
    event_id,
    booking_session_id,
    created_at,
    updated_at
)
SELECT
    format('PLT-RESALE-SEED-%04s', n),
    buyer.id,
    'PLT Resale Seller',
    buyer.phone_number,
    buyer.email,
    'SEPAY',
    400000,
    0,
    400000,
    'CONFIRMED',
    'PRIMARY',
    re.id,
    format('PLT-RESALE-SESSION-%04s', n),
    NOW(),
    NOW()
FROM generate_series(1, 40) AS n, buyer, resale_event re
    RETURNING id, order_code, user_id, event_id
    ),

    resale_items AS (
INSERT INTO order_service.order_items(
    order_id,
    ticket_type_id,
    ticket_type_name,
    unit_price,
    ticket_code,
    token_id,
    from_block,
    to_block,
    contract_address,
    created_at,
    updated_at
)
SELECT
    o.id,
    rtt.id,
    rtt.type_name,
    rtt.price,
    'PLT-RESALE-TICKET-' || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
    'PLT-RESALE-TOKEN-'  || LPAD(row_number() OVER (ORDER BY o.id)::text, 4, '0'),
    NULL,
    NULL,
    NULL,
    NOW(),
    NOW()
FROM resale_orders o, resale_ticket_type rtt
    RETURNING id, order_id, ticket_type_id, ticket_type_name, unit_price, ticket_code, token_id
    ),

    resale_assets AS (
INSERT INTO order_service.ticket_assets(
    asset_code,
    order_item_id,
    original_order_id,
    original_order_code,
    event_id,
    event_name,
    showtime_id,
    event_start_time,
    event_end_time,
    venue_name,
    venue_address,
    category,
    province_code,
    ticket_type_id,
    ticket_type_name,
    ticket_code,
    original_price,
    original_buyer_id,
    current_owner_id,
    access_status,
    chain_status,
    token_id,
    qr_secret_version,
    tx_hash,
    from_block,
    to_block,
    contract_address,
    to_wallet,
    metadata_uri,
    qr_secret_hash,
    used_at,
    version,
    created_at,
    updated_at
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
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    NOW(),
    NOW()
FROM resale_items ri
    JOIN resale_orders o   ON o.id = ri.order_id
    JOIN resale_event re   ON re.id = o.event_id
    JOIN resale_showtime rs ON rs.event_id = re.id
    RETURNING id, ticket_code, original_order_id, event_id, showtime_id, ticket_type_name, current_owner_id, original_price
    ),

    resale_access_state AS (
INSERT INTO checkin_service.ticket_access_state(
    ticket_asset_id,
    ticket_code,
    order_id,
    event_id,
    showtime_id,
    ticket_type_name,
    zone_label,
    seat_label,
    current_owner_id,
    qr_version,
    access_status,
    allowed_gate_ids,
    gate_policy_snapshot,
    used_at,
    used_by_checker_id,
    used_at_gate_id,
    version,
    created_at,
    updated_at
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
-- 3.7 Active resale listings
-- ============================================================
    resale_listings AS (
INSERT INTO order_service.resale_listings(
    listing_code,
    ticket_asset_id,
    seller_id,
    buyer_id,
    payment_order_id,
    original_price,
    listing_price,
    price_cap,
    platform_fee_amount,
    organizer_royalty_amount,
    seller_payout_amount,
    status,
    created_at,
    updated_at,
    expires_at,
    sold_at,
    cancelled_at,
    reserved_until,
    reservation_session_id,
    view_count,
    version
)
SELECT
    'PLT-LISTING-' || LPAD(row_number() OVER (ORDER BY ra.id)::text, 4, '0'),
    ra.id,
    ra.current_owner_id,
    NULL,
    NULL,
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
    NULL,
    NULL,
    NULL,
    NULL,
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
-- 4. Summary
-- ============================================================
SELECT
    (SELECT id FROM flash_event)                       AS flash_event_id,
    (SELECT id FROM flash_showtime)                    AS flash_showtime_id,
    (SELECT id FROM checkin_event)                     AS checkin_event_id,
    (SELECT id FROM checkin_showtime)                  AS checkin_showtime_id,
    (SELECT id FROM resale_event)                      AS resale_event_id,
    (SELECT id FROM resale_showtime)                   AS resale_showtime_id,
    (SELECT COUNT(*) FROM flash_ticket_types)          AS flash_ticket_types,
    (SELECT COUNT(*) FROM checkin_assets)              AS checkin_ticket_assets,
    (SELECT COUNT(*) FROM resale_listings)             AS resale_listings,
    (SELECT organizer.id FROM organizer)               AS organizer_profile_id_used,
    (SELECT buyer.id FROM buyer)                       AS plt_buyer_user_id_used,
    (SELECT buyer.email FROM buyer)                    AS plt_buyer_email_used,
    (SELECT checker.id FROM checker)                   AS checker_user_id_used;

COMMIT;
