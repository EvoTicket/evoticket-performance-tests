# Hướng dẫn chạy Performance Test k6 cho EvoTicket

## 1. Purpose

Tài liệu này hướng dẫn nhóm chạy performance test bằng k6 cho hệ thống EvoTicket local sau khi đã seed dữ liệu PLT.

Mục tiêu chính:

- Đo tải đọc phổ biến: danh sách sự kiện, tìm kiếm, chi tiết sự kiện, tình trạng vé.
- Đo tải ghi quan trọng: giữ vé, tạo order, callback thanh toán, resale, check-in.
- Phát hiện lỗi nghiệp vụ dưới tải cao: oversell, duplicate order, duplicate TicketAsset, double check-in, sold twice.
- Thu thập kết quả k6 vào `results/` để so sánh giữa các lần chạy.

Phân biệt loại test:

| Loại test | Mục tiêu | Cách hiểu kết quả |
| --- | --- | --- |
| Load test | Đo hệ thống ở tải kỳ vọng hoặc cao vừa phải | Cần pass ngưỡng p95, error rate và business invariant |
| Spike test | Đo phản ứng khi tải tăng đột ngột | Cần ghi lỗi, timeout và khả năng hồi phục sau spike |
| Stress test | Tìm breakpoint của hệ thống | Không cần "đẹp"; cần biết ngưỡng bắt đầu lỗi và điểm nghẽn |

Performance test dùng dữ liệu namespace `PLT`, không dùng demo data từ `DataInitializer`. Khi chạy lặp lại, nên tắt initializer bằng:

```properties
app.data-initializer.enabled=false
```

## 2. Prerequisites

Trước khi chạy test:

- PostgreSQL đang chạy và có database `evoticket`.
- Redis đang chạy vì flow giữ vé phụ thuộc lock/session.
- Eureka, API Gateway và các service backend đang chạy:
  - IAM Service
  - Inventory Service
  - Order Service
  - Payment Service
  - Checkin Service
  - Notification Service
- Backend local đi qua Gateway tại `http://localhost:8080`.
- k6 đã được cài và chạy được từ terminal.
- `config/local.env.json` có `baseUrl`, `routes`, `seed` và `testData` đúng.
- Dữ liệu PLT đã reset/seed và buyer test đã được đăng ký bằng k6 setup script.

Lưu ý: nếu reset/seed lại DB, các ID có thể thay đổi. Luôn chạy `sql/verify-performance-data.sql` và cập nhật lại `config/local.env.json`.

## 3. Current Verified Test Data

`config/local.env.json` hiện đang trỏ tới dữ liệu sau:

| Nhóm data | Event ID | Event name | Showtime ID | Ticket type / listing | Dùng cho |
| --- | ---: | --- | ---: | --- | --- |
| `flashSale` | 7 | `[PLT] Flash Sale Load Test Event` | 6 | VIP `10`, Standard `11`, General `12`; default `12` | browse/search/detail/hold/order/spike/stress |
| `checkin` | 8 | `[PLT] Check-in Peak Test Event` | 7 | Checkin Ticket `13` | QR/check-in load |
| `resale` | 9 | `[PLT] Resale Race Test Event` | 8 | Resale Ticket `14`; default listing `41` | resale marketplace/race test |

Flash sale ticket types:

| Ticket type ID | Type name | Price | Quantity total | Status |
| ---: | --- | ---: | ---: | --- |
| 10 | `PLT VIP` | 2500000 | 500 | `AVAILABLE` |
| 11 | `PLT Standard` | 1200000 | 1500 | `AVAILABLE` |
| 12 | `PLT General` | 500000 | 3000 | `AVAILABLE` |

Check-in ticket type:

| Ticket type ID | Type name | Price | Quantity total | Status |
| ---: | --- | ---: | ---: | --- |
| 13 | `PLT Checkin Ticket` | 300000 | 1000 | `AVAILABLE` |

Resale data:

- `ticketTypeId`: `14`
- `listingIds`: `41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60`
- `ticketAssetId`: `281` đến `300`
- `ticket_code`: `PLT-RESALE-TICKET-0001` đến `PLT-RESALE-TICKET-0020`
- `seller_id`: `2`
- `status`: `ACTIVE`
- `listing_price`: `420000`
- `price_cap`: `440000`

## 4. Execution Order

Chạy theo thứ tự này để kết quả có thể so sánh:

1. Start PostgreSQL, Redis, Eureka, API Gateway và toàn bộ backend services.
2. Run verify SQL để chắc chắn dữ liệu PLT còn đúng.
3. Ensure buyers exist bằng `scripts/setup/register-buyers.setup.js`.
4. Run healthcheck smoke test.
5. Run business smoke tests.
6. Run load tests.
7. Chỉ khi load test pass, run spike tests.
8. Run stress tests để tìm breakpoint.
9. Collect k6 summaries, logs backend và metric hệ thống.
10. Reset/reseed data nếu test write-heavy đã làm thay đổi inventory/order/check-in/resale state.

## 5. Commands

Chạy các command dưới đây từ thư mục `evoticket-performance-tests`.

Verify DB:

```bash
psql -h localhost -p 5432 -U postgres -d evoticket -f sql/verify-performance-data.sql
```

Register buyers:

```bash
k6 run -e ENV=local scripts/setup/register-buyers.setup.js
```

Healthcheck smoke:

```bash
k6 run -e ENV=local scripts/smoke/healthcheck.smoke.js
```

Business smoke tests:

```bash
# TODO: tạo business smoke scripts nếu cần tách khỏi load test.
# Ví dụ expected:
# k6 run -e ENV=local scripts/smoke/browse-search.smoke.js
# k6 run -e ENV=local scripts/smoke/ticket-hold.smoke.js
# k6 run -e ENV=local scripts/smoke/order.smoke.js
```

Load tests:

```bash
k6 run -e ENV=local scripts/load/browse-search.load.js
k6 run -e ENV=local scripts/load/booking-ticket-types.load.js
k6 run -e ENV=local scripts/load/event-detail.load.js
k6 run -e ENV=local scripts/load/ticket-hold.load.js
k6 run -e ENV=local scripts/load/primary-order.load.js
k6 run -e ENV=local scripts/load/payment-callback.load.js
k6 run -e ENV=local scripts/load/checkin.load.js
k6 run -e ENV=local scripts/load/resale.load.js
```

Spike tests:

```bash
# TODO: các file spike chưa tồn tại, cần tạo trước khi chạy.
k6 run -e ENV=local scripts/spike/flash-sale-read.spike.js
k6 run -e ENV=local scripts/spike/flash-sale-hold.spike.js
k6 run -e ENV=local scripts/spike/flash-sale-order.spike.js
k6 run -e ENV=local scripts/spike/payment-callback-burst.spike.js
k6 run -e ENV=local scripts/spike/checkin-gate.spike.js
```

Stress tests:

```bash
# TODO: các file stress chưa tồn tại, cần tạo trước khi chạy.
k6 run -e ENV=local scripts/stress/browse-search-breakpoint.stress.js
k6 run -e ENV=local scripts/stress/hold-ticket-breakpoint.stress.js
k6 run -e ENV=local scripts/stress/order-creation-breakpoint.stress.js
k6 run -e ENV=local scripts/stress/payment-callback-idempotency.stress.js
k6 run -e ENV=local scripts/stress/checkin-double-scan.stress.js
k6 run -e ENV=local scripts/stress/resale-race.stress.js
```

Recommendation: các file trong `scripts/load/` đã tồn tại, nhưng cần kiểm tra implementation vì một số file hiện có thể vẫn là placeholder.

## 6. Load Test Plan

| ID | Tên | Flow | Mục tiêu | Tải đề xuất | Pass chính |
| --- | --- | --- | --- | --- | --- |
| PLT-LD-01 | Browse/Search Load | Home -> search -> filter -> event detail -> showtimes | Đo tải đọc anonymous phổ biến | 50-100 VUs, 10-15 phút | p95 < 1000 ms, error < 1% |
| PLT-LD-02 | Event Detail Load | View event detail + ticket availability | Đo endpoint hay bị refresh trước mở bán | 100 VUs, 10 phút | p95 < 1000 ms |
| PLT-LD-02B | Booking Ticket Types Load | Login buyer -> booking page -> get ticket types | Đo API ticket types ở bước chọn vé sau đăng nhập | 50-100 VUs, 10 phút | p95 < 1000 ms, error < 1% |
| PLT-LD-03 | Ticket Hold Load | Login -> select ticket -> hold | Đo Redis hold/inventory lock | 100-200 VUs, 10 phút | oversell = 0 |
| PLT-LD-04 | Primary Order Load | Hold -> create order -> create payment | Đo flow mua vé sơ cấp | 100 VUs, 15 phút | duplicate order = 0 |
| PLT-LD-05 | Payment Callback Load | Simulate payment callback | Đo idempotency và issue ticket | 50-100 callbacks/phút | duplicate TicketAsset = 0 |
| PLT-LD-06 | Check-in Load | Checker scan valid QR | Đo xác thực QR ở tải bình thường | 100-300 scans/phút | p95 < 500 ms |
| PLT-LD-07 | Resale Load | list resale -> buy resale -> transfer Web2 owner | Đo resale marketplace | 50 VUs, 10 phút | sold twice = 0 |

### PLT-LD-01 Browse/Search Load

- Flow anonymous read-only: home list -> search -> filter -> event detail -> showtimes.
- Data: `testData.flashSale.eventId = 7`, `showtimeId = 6`.
- Endpoint chính: `inventory.events`, `inventory.eventDetail`, `inventory.showtimesByEvent`.
- Script: `scripts/load/browse-search.load.js`.
- Command: `k6 run -e ENV=local scripts/load/browse-search.load.js`.
- Expected output: list/search/filter/detail/showtimes đều `200`; showtimes có data PLT.
- Metrics: `http_req_duration{p95}`, `http_req_failed`, `checks`, `iterations`, `browse_search_ok`.
- SQL verification: inventory không đổi; `quantity_sold` của ticket types `10/11/12` không đổi.

### PLT-LD-02 Event Detail Load

- Data: `testData.flashSale.eventId = 7`, showtime `6`.
- Endpoint chính: `inventory.eventDetail`, `inventory.ticketTypesByEvent`.
- Script: `scripts/load/event-detail.load.js`.
- Command: `k6 run -e ENV=local scripts/load/event-detail.load.js`.
- Metrics: `http_req_duration{p95}`, `http_req_failed`, response status theo endpoint.
- SQL verification: kiểm tra `quantity_sold` không đổi nếu test chỉ đọc.

### PLT-LD-02B Booking Ticket Types Load

- Flow logged-in: login buyer -> booking page context -> get ticket types.
- Input: seeded buyers `plt_buyer_001...`, `flashSale.eventId = 7`, `showtimeId = 6`, `defaultTicketTypeId = 12`.
- Endpoint chính: `auth.login`, `inventory.eventDetail`, `inventory.showtimesByEvent`, `inventory.ticketTypesByEvent`.
- Script: `scripts/load/booking-ticket-types.load.js`.
- Command: `k6 run -e ENV=local scripts/load/booking-ticket-types.load.js`.
- Expected output: login thành công, ticket types `200`, có PLT default ticket type.
- Metrics: `http_req_duration{p95}`, `http_req_failed`, `checks`, `booking_ticket_types_ok`.
- SQL verification: read-only; inventory/order/ticket data không đổi.

### PLT-LD-03 Ticket Hold Load

- Data: `testData.flashSale.defaultTicketTypeId = 12`, seeded buyers `plt_buyer_001...`.
- Endpoint chính: `auth.login`, `inventory.reserve`, `inventory.bookingSession`.
- Script: `scripts/load/ticket-hold.load.js`.
- Command: `k6 run -e ENV=local scripts/load/ticket-hold.load.js`.
- Metrics: hold success rate, lock conflict rate, `http_req_duration{p95}`, `http_req_failed`.
- SQL verification: oversell query theo `ticket_type_id = 12`; `quantity_sold <= quantity_total`.

### PLT-LD-04 Primary Order Load

- Data: `testData.flashSale.defaultTicketTypeId = 12`, buyers đã register.
- Endpoint chính: `inventory.reserve`, `order.create`; payment endpoint nếu script đã implement create payment.
- Script: `scripts/load/primary-order.load.js`.
- Command: `k6 run -e ENV=local scripts/load/primary-order.load.js`.
- Metrics: order create success rate, payment create success rate, duplicate business errors, p95.
- SQL verification: duplicate order theo `booking_session_id` hoặc `order_code`; oversell ticket type `12`.

### PLT-LD-05 Payment Callback Load

- Data: order/payment được tạo bởi primary order flow hoặc fixture PLT riêng cho callback.
- Endpoint chính: payment callback endpoint tương ứng trong Payment Service. TODO: cập nhật route vào config nếu script cần dùng tên route.
- Script: `scripts/load/payment-callback.load.js`.
- Command: `k6 run -e ENV=local scripts/load/payment-callback.load.js`.
- Metrics: callback success rate, idempotent replay response, `http_req_duration{p95}`, `http_req_failed`.
- SQL verification: duplicate `TicketAsset` theo `order_item_id`, `ticket_code`, `token_id`.

### PLT-LD-06 Check-in Load

- Data: `testData.checkin.eventId = 8`, `ticketTypeId = 13`, ticket assets `PLT-CHECKIN-*`.
- Endpoint chính: `checkin.qrToken`, `checkin.scan`.
- Script: `scripts/load/checkin.load.js`.
- Command: `k6 run -e ENV=local scripts/load/checkin.load.js`.
- Metrics: scan accepted/rejected rate, `http_req_duration{p95}`, `http_req_failed`, double scan rejection.
- SQL verification: không có nhiều accepted scan cho cùng `ticket_asset_id`; access state hợp lệ.

### PLT-LD-07 Resale Load

- Data: `testData.resale.eventId = 9`, `listingIds = 41..60`, `defaultListingId = 41`.
- Endpoint chính: `order.resaleListings`; resale purchase endpoint nếu đã có trong Order Service. TODO: cập nhật route nếu script cần buy resale.
- Script: `scripts/load/resale.load.js`.
- Command: `k6 run -e ENV=local scripts/load/resale.load.js`.
- Metrics: list latency, purchase success/conflict rate, sold-twice guard, p95.
- SQL verification: mỗi listing chỉ có một trạng thái sold/payment thành công.

## 7. Spike Test Plan

Chỉ chạy spike test sau khi load test pass. Với các spike làm thay đổi dữ liệu như hold/order/payment/check-in/resale, nên reset/reseed trước khi chạy. Sau mỗi spike, ghi lại recovery behavior: thời gian hết timeout/error, service có tự hồi phục không, backlog có được xử lý không.

| ID | Tên | Flow | Mục tiêu | Dạng tải | Pass chính |
| --- | --- | --- | --- | --- | --- |
| PLT-SP-01 | Flash Sale Read Spike | event detail + availability refresh | Người dùng refresh trước giờ mở bán | 20 -> 300 VUs trong 1-2 phút | error < 3% |
| PLT-SP-02 | Flash Sale Hold Spike | select/hold ticket | Cạnh tranh giữ vé | 50 -> 500 VUs nhanh | oversell = 0 |
| PLT-SP-03 | Flash Sale Order Spike | hold -> order -> payment | Dồn tải vào checkout | 50 -> 300 VUs | duplicate order = 0 |
| PLT-SP-04 | Payment Callback Burst | callback dồn trong vài phút | Payment gateway trả kết quả hàng loạt | burst 200-500 callbacks | duplicate TicketAsset = 0 |
| PLT-SP-05 | Check-in Gate Spike | scan QR hàng loạt | Cổng check-in trước giờ diễn | 100 -> 1000 scans/phút | double check-in = 0 |

Expected script files:

- `scripts/spike/flash-sale-read.spike.js` - TODO: chưa tồn tại.
- `scripts/spike/flash-sale-hold.spike.js` - TODO: chưa tồn tại.
- `scripts/spike/flash-sale-order.spike.js` - TODO: chưa tồn tại.
- `scripts/spike/payment-callback-burst.spike.js` - TODO: chưa tồn tại.
- `scripts/spike/checkin-gate.spike.js` - TODO: chưa tồn tại.

## 8. Stress Test Plan

Stress test dùng để tìm breakpoint, không phải để có báo cáo đẹp. Cần ghi lại ngưỡng bắt đầu lỗi, endpoint/service bị nghẽn, log lỗi chính, CPU/RAM/DB/Redis nếu có. Phải phân biệt lỗi hợp lệ do business rule như sold-out, lock conflict, double-scan rejected với lỗi hệ thống như 5xx, timeout, deadlock. Sau mỗi stress write-heavy nên reset/reseed.

| ID | Tên | Flow | Cách tăng tải | Breakpoint cần ghi |
| --- | --- | --- | --- | --- |
| PLT-ST-01 | Browse/Search Breakpoint | Search + event detail | 100 -> 200 -> 500 -> 1000 VUs | p95 > 2s hoặc error > 5% |
| PLT-ST-02 | Hold Ticket Breakpoint | hold ticket cạnh tranh | tăng VUs đến khi lock conflict cao | oversell có xảy ra không |
| PLT-ST-03 | Order Creation Breakpoint | create order/payment | tăng order/phút | DB/API Gateway nghẽn ở đâu |
| PLT-ST-04 | Payment Callback Idempotency Stress | callback lặp/trễ/đồng thời | nhiều callback cùng order | duplicate TicketAsset có xảy ra không |
| PLT-ST-05 | Check-in Double Scan Stress | nhiều scan cùng một QR/ticket | parallel scan cùng ticket | double check-in accepted = 0 |
| PLT-ST-06 | Resale Race Stress | nhiều buyer mua cùng listing | concurrent purchase same listing | sold twice = 0 |

Expected script files:

- `scripts/stress/browse-search-breakpoint.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/hold-ticket-breakpoint.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/order-creation-breakpoint.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/payment-callback-idempotency.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/checkin-double-scan.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/resale-race.stress.js` - TODO: chưa tồn tại.

## 9. Post-test Verification SQL

Các SQL dưới đây dùng để hậu kiểm sau test. Adjust column names if schema differs.

Oversell:

```sql
SELECT
  tt.id AS ticket_type_id,
  tt.type_name,
  tt.quantity_total,
  tt.quantity_sold,
  CASE WHEN tt.quantity_sold > tt.quantity_total THEN 'OVERSOLD' ELSE 'OK' END AS status
FROM inventory_service.ticket_types tt
WHERE tt.id IN (10, 11, 12, 13, 14);
```

Duplicate order:

```sql
-- Theo booking_session_id.
SELECT booking_session_id, COUNT(*) AS order_count
FROM order_service.orders
WHERE booking_session_id IS NOT NULL
  AND (order_code LIKE 'PLT-%' OR booking_session_id LIKE 'PLT-%')
GROUP BY booking_session_id
HAVING COUNT(*) > 1;

-- Theo order_code.
SELECT order_code, COUNT(*) AS order_count
FROM order_service.orders
WHERE order_code LIKE 'PLT-%'
GROUP BY order_code
HAVING COUNT(*) > 1;
```

Duplicate TicketAsset:

```sql
SELECT order_item_id, COUNT(*) AS asset_count
FROM order_service.ticket_assets
WHERE asset_code LIKE 'PLT-%' OR ticket_code LIKE 'PLT-%'
GROUP BY order_item_id
HAVING COUNT(*) > 1;

SELECT ticket_code, COUNT(*) AS asset_count
FROM order_service.ticket_assets
WHERE ticket_code LIKE 'PLT-%'
GROUP BY ticket_code
HAVING COUNT(*) > 1;

SELECT token_id, COUNT(*) AS asset_count
FROM order_service.ticket_assets
WHERE token_id IS NOT NULL
GROUP BY token_id
HAVING COUNT(*) > 1;
```

Double check-in:

```sql
-- Adjust status/result column names if schema differs.
SELECT ticket_asset_id, COUNT(*) AS accepted_scan_count
FROM checkin_service.check_in_log
WHERE ticket_asset_id IN (
  SELECT id
  FROM order_service.ticket_assets
  WHERE asset_code LIKE 'PLT-%' OR ticket_code LIKE 'PLT-%'
)
  AND status IN ('ACCEPTED', 'SUCCESS')
GROUP BY ticket_asset_id
HAVING COUNT(*) > 1;

SELECT ticket_asset_id, ticket_code, access_status, COUNT(*) AS state_count
FROM checkin_service.ticket_access_state
WHERE ticket_code LIKE 'PLT-%'
GROUP BY ticket_asset_id, ticket_code, access_status
ORDER BY ticket_asset_id;
```

Sold twice:

```sql
-- Adjust payment/order linkage columns if schema differs.
SELECT
  rl.id AS resale_listing_id,
  rl.listing_code,
  rl.status,
  COUNT(ta.id) AS linked_ticket_assets
FROM order_service.resale_listings rl
LEFT JOIN order_service.ticket_assets ta ON ta.id = rl.ticket_asset_id
WHERE rl.listing_code LIKE 'PLT-%'
GROUP BY rl.id, rl.listing_code, rl.status
HAVING rl.status = 'SOLD' AND COUNT(ta.id) <> 1;

SELECT listing_code, COUNT(*) AS listing_rows
FROM order_service.resale_listings
WHERE listing_code LIKE 'PLT-%'
GROUP BY listing_code
HAVING COUNT(*) > 1;
```

## 10. Results Collection

Lưu k6 summary vào `results/` theo mã testcase:

```bash
k6 run --summary-export results/PLT-LD-01-summary.json -e ENV=local scripts/load/browse-search.load.js
k6 run --summary-export results/PLT-LD-02-summary.json -e ENV=local scripts/load/event-detail.load.js
k6 run --summary-export results/PLT-LD-02B-summary.json -e ENV=local scripts/load/booking-ticket-types.load.js
k6 run --summary-export results/PLT-LD-03-summary.json -e ENV=local scripts/load/ticket-hold.load.js
```

Metrics chính cần xem:

- `http_req_duration` p95.
- `http_req_failed`.
- `checks`.
- `iterations`.
- `vus`.
- Custom business metrics nếu script có: `oversell`, `duplicate_order`, `duplicate_ticket_asset`, `double_checkin`, `sold_twice`.

Nên lưu thêm:

- k6 console output.
- Backend logs ở Gateway/service bị lỗi.
- Kết quả SQL hậu kiểm.
- Ghi chú về thời điểm reset/reseed.

## 11. Recommended Script File Names

Load:

- `scripts/load/browse-search.load.js`
- `scripts/load/booking-ticket-types.load.js`
- `scripts/load/event-detail.load.js`
- `scripts/load/ticket-hold.load.js`
- `scripts/load/primary-order.load.js`
- `scripts/load/payment-callback.load.js`
- `scripts/load/checkin.load.js`
- `scripts/load/resale.load.js`

Spike:

- `scripts/spike/flash-sale-read.spike.js` - TODO: chưa tồn tại.
- `scripts/spike/flash-sale-hold.spike.js` - TODO: chưa tồn tại.
- `scripts/spike/flash-sale-order.spike.js` - TODO: chưa tồn tại.
- `scripts/spike/payment-callback-burst.spike.js` - TODO: chưa tồn tại.
- `scripts/spike/checkin-gate.spike.js` - TODO: chưa tồn tại.

Stress:

- `scripts/stress/browse-search-breakpoint.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/hold-ticket-breakpoint.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/order-creation-breakpoint.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/payment-callback-idempotency.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/checkin-double-scan.stress.js` - TODO: chưa tồn tại.
- `scripts/stress/resale-race.stress.js` - TODO: chưa tồn tại.

## 12. Progress Tracking

Cập nhật bảng này sau mỗi lần sửa script, chạy smoke/load/spike/stress, reset/reseed hoặc verify SQL. `Pass inspect` chỉ nghĩa là k6 load được script/options; chưa thay thế cho kết quả chạy HTTP thật.

| Bước | File/command | Status hiện tại | Lần cập nhật | Ghi chú / next action |
| --- | --- | --- | --- | --- |
| Common metrics helpers | `scripts/common/metrics.js` | Done | 2026-05-27 | Đã implement `createRate`, `createCounter`, `recordRate`, `incrementCounter`, helper phân loại 2xx/4xx/5xx và chọn item theo VU/iteration. |
| PLT-LD-01 Browse/Search | `scripts/load/browse-search.load.js` | Smoke pass 1 VU/30s | 2026-05-27 | Anonymous read-only. Không gọi ticket types; p95 180.14 ms, HTTP failed 0%, checks 100%. |
| PLT-LD-02 Event Detail | `scripts/load/event-detail.load.js` | Implemented, pass `node --check`, pass `k6 inspect` | 2026-05-27 | Chưa chạy HTTP thật. Safe read-only. |
| PLT-LD-02B Booking Ticket Types | `scripts/load/booking-ticket-types.load.js` | Smoke pass 1 VU/30s | 2026-05-27 | Logged-in read-only booking-page ticket types; p95 117.55 ms, HTTP failed 0%, checks 100%. |
| PLT-LD-03 Ticket Hold | `scripts/load/ticket-hold.load.js` | Implemented, pass `node --check`, pass `k6 inspect` | 2026-05-27 | Write-heavy. Sau khi chạy cần kiểm tra oversell và cân nhắc reset/reseed. |
| PLT-LD-04 Primary Order | `scripts/load/primary-order.load.js` | Implemented, pass `node --check`, pass `k6 inspect` | 2026-05-27 | Write-heavy. Sau khi chạy cần kiểm tra duplicate order và oversell. |
| PLT-LD-05 Payment Callback | `scripts/load/payment-callback.load.js` | Implemented, pass `node --check`, pass `k6 inspect` | 2026-05-27 | Cần truyền `SEPAY_SECRET_KEY`. Script tự tạo pending orders trong `setup()`. |
| PLT-LD-06 Check-in | `scripts/load/checkin.load.js` | Implemented, pass `node --check`, pass `k6 inspect` | 2026-05-27 | Write-heavy. Ưu tiên cấu hình `CHECKIN_TICKET_ASSET_IDS` hoặc `testData.checkin.ticketAssetIds` sau verify SQL. |
| PLT-LD-07 Resale | `scripts/load/resale.load.js` | Implemented, pass `node --check`, pass `k6 inspect` | 2026-05-27 | Write-heavy. Sau khi chạy cần kiểm tra sold twice và reset/reseed nếu listing bị reserve/sold. |
| Verify DB | `psql -h localhost -p 5432 -U postgres -d evoticket -f sql/verify-performance-data.sql` | Not run in this update | 2026-05-27 | Chạy trước mọi test thật để xác nhận ID vẫn khớp `local.env.json`. |
| Register buyers | `k6 run -e ENV=local scripts/setup/register-buyers.setup.js` | Not run in this update | 2026-05-27 | Chạy nếu buyer chưa tồn tại hoặc sau khi cleanup users. |
| Healthcheck smoke | `k6 run -e ENV=local scripts/smoke/healthcheck.smoke.js` | Not run in this update | 2026-05-27 | Chạy trước load tests để xác nhận Gateway/services healthy. |
| Spike scripts | `scripts/spike/*.spike.js` | TODO | 2026-05-27 | Chưa có implementation. |
| Stress scripts | `scripts/stress/*.stress.js` | TODO | 2026-05-27 | Chưa có implementation. |

Quy ước status:

- `Implemented`: file đã có flow/payload/metrics.
- `Pass node --check`: cú pháp JavaScript hợp lệ.
- `Pass k6 inspect`: k6 load được module và options.
- `Smoke pass`: đã chạy với tải thấp qua backend local.
- `Load pass`: đã chạy theo tải mục tiêu và đạt threshold.
- `Needs reset/reseed`: test đã mutate dữ liệu PLT, cần reset/reseed trước lượt chạy tiếp.

## 13. Final Checklist

Trước khi chạy test:

- [ ] Backend services healthy qua Gateway.
- [ ] Redis running.
- [ ] DB đã seed dữ liệu PLT.
- [ ] `config/local.env.json` đã cập nhật đúng ID mới nhất.
- [ ] Buyers tồn tại hoặc đã chạy `register-buyers.setup.js`.
- [ ] Healthcheck smoke pass.
- [ ] Business smoke pass hoặc flow load đầu tiên đã được chạy thử ở tải thấp.
- [ ] `results/` sẵn sàng lưu summary.
- [ ] Có plan reset/reseed sau write-heavy tests.
