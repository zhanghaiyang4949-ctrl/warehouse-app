# Query and outbound release — 2026-11-28

Manager identity: 管理员. Query identity: server-approved device-bound person name; default outbound denied, manager toggles individually in 查询面板管理 → 查询人员与设备授权. Permission checked again at each server mutation.

Both sites have batch outbound: complete-number normalization/dedup, preview and explicit confirmation. Current active stock takes priority over prior outbound cycles. History-only shipped numbers skip. Truly unseen numbers create today's blank-customer/pallet inbound then outbound with the common note. Deleted/ambiguous states block the batch for review. Existing outbound functions also attribute future events to 管理员; older unattributed history remains 未记录.

Query sessions last seven days from password login, survive temporary connection failure, and revoke/expiry still blocks protected service access. History checkbox and exact pallet query added. Shared unchanged V6 engine supports camera/photo input for quick, batch, pallet and outbound. Scans never execute outbound.

Safety: server-owned 10-minute previews; stable idempotent operation UUID/receipts; full backup and private v4 query snapshot update atomically through non-force Git ref CAS. Manager remains offline/local with atomic IndexedDB guard. Query publisher cannot overwrite newer query-side outbound with stale stock. No database migration or mini-program edits.

Verification: 200 manager/backend Node tests and 23 query Node tests pass. Browser fixture: manager 33 checks (390px and 1440px runs), query 30 checks at390px; real local fake data only. Camera algorithms unchanged and vendor files byte-identical; no physical iPhone camera test claimed. Online checks read configuration/data only; never ship real inventory as a test.

Rollback baselines: manager927562c; query80b2b58. Cloud function code/config backed up privately before release. New previews/operations collections restricted ADMINONLY; preview TTL enabled.
