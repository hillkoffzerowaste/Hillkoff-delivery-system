# Hillkoff Integration Setup

## Public API v1 (ยกเลิกแล้ว)

ระบบ API กลางสำหรับให้แอปภายนอกเชื่อมเข้ามา (`/api/v1/*`, กุญแจ `hk_live_...`, หน้า `/admin/api-clients`)
ถูกถอดออกทั้งหมดเมื่อ 2026-08-16 เพราะเลิกใช้แล้ว แอปที่เคยพ่วงไว้คือ `scan-to-sheet` ถูกเพิกถอนกุญแจ
และ collection `api_clients` ถูกลบออกจาก Firestore เมื่อ 2026-08-17 (มีไฟล์ export อยู่ใน `backups/` ซึ่งไม่ได้ commit)

ตอนนี้ทุก endpoint รับเฉพาะ Firebase ID token ของผู้ใช้ในระบบเท่านั้น ถ้าต้องเปิดให้แอปภายนอกเชื่อมอีกครั้ง
ให้ย้อนดูโค้ดเดิมจากประวัติ git แทนการเขียนใหม่

## การเข้าสู่ระบบสโตร์ ห้องแพ็ค และผู้ดูแลระบบ

- หน้า `/` ใช้บัญชีพนักงาน Firebase Authentication ที่มีโปรไฟล์เปิดใช้งานและ role `store` หรือ `pack` หน้าเข้าสู่ระบบเดิมสำหรับฝ่ายขาย คนขับ และบัญชีปิดการรับคำขอใหม่แล้ว
- หน้า `/admin/settings` ใช้ชื่อผู้ใช้ `dev01` และรหัสผ่านจาก `ADMIN_SETTINGS_PASSWORD` ตั้งค่าไว้ใน `.env.local` สำหรับเครื่องทดสอบ และผูก Secret Manager เป็นตัวแปรฝั่งเซิร์ฟเวอร์ที่มี availability `RUNTIME` สำหรับ Firebase App Hosting
- Firebase Admin SDK ใช้ service account ลงนาม custom token หากใช้ Application Default Credentials บน Firebase App Hosting ให้ตรวจสิทธิ์ `iam.serviceAccounts.signBlob` ของ runtime service account ก่อนเปิดใช้
- แอปตรวจรหัสผ่านและจำกัดจำนวนครั้งผ่าน Firestore โดยใช้ IP ที่ Google Application Load Balancer ต่อท้ายใน `X-Forwarded-For` การจำกัดแยกตาม IP อาศัยการเข้าผ่าน load balancer นี้

## LINE Official Account

Set these environment variables:

- `LINE_CHANNEL_SECRET`
- `LINE_CHANNEL_ACCESS_TOKEN`
- `LINE_DEFAULT_TO` (existing order notifications)
- `LINE_ALLOWED_GROUP_IDS` (comma-separated group IDs allowed to query pack reports)

Endpoints:

- Webhook: `/api/line/webhook`
- Manual push: `/api/line/push`

Order creation now sends a best-effort LINE OA push through `LINE_DEFAULT_TO`. If LINE env vars are missing, order creation still succeeds and the notification result is stored as skipped in Firestore `notifications`.

LINE webhook events are verified with `x-line-signature`. Pack commands use `line_pack_receipts` and `line_bot_processed`; ordinary chat messages are not stored. See [LINE pack bot setup](docs/line-pack-bot-setup.md).

## Google Sheets: ระบบส่งของเชียงใหม่ประจำวัน

1. Open the existing Apps Script project and replace its `Code.gs` with [google-apps-script/Code.gs](google-apps-script/Code.gs).
2. Deploy a new Web App version that runs as the script owner and is accessible to the Next.js server.
3. Set this production environment variable to the deployed Web App URL:

   ```text
   GOOGLE_DAILY_DELIVERY_WEB_APP_URL=https://script.google.com/macros/s/.../exec
   ```

4. Sign in as `online_marketing@hillkoff.com`, open **การตั้งค่า**, and select **ตั้งค่า Sheet ระบบส่งของเชียงใหม่** once.

The setup action creates `ระบบส่งของเชียงใหม่ประจำวัน` only once and saves its Spreadsheet ID in Apps Script properties as `HILLKOFF_DAILY_DELIVERY_SPREADSHEET_ID`. Every later sync opens that locked ID. If it is missing or inaccessible, sync fails instead of creating a replacement file.

Each order is upserted by order number into a tab named by `serviceDate` such as `2026-07-13`. The `สถานะรวม` column is color-coded automatically.
