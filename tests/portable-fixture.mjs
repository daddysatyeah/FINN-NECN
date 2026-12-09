import { fileURLToPath } from 'node:url'

// Synthetic settings for connection-free preflight and the injected disposable adapter only.
export const portableEnv = {
  RENDER: '',
  FINN_DATABASE_URL: 'postgresql://finn_public_login.pthopcbcaqmstzvzmgnh:synthetic-not-a-real-key@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres',
  FINN_REVIEWER_DATABASE_URL: 'postgresql://finn_public_review_login.pthopcbcaqmstzvzmgnh:synthetic-not-a-real-key@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres',
  SUPABASE_CA_CERT_PATH: fileURLToPath(new URL('../certs/supabase-prod-ca-2021.crt', import.meta.url)),
  CLOUDINARY_CLOUD_NAME: 'isolated', CLOUDINARY_API_KEY: 'synthetic', CLOUDINARY_API_SECRET: 'synthetic',
  SUPABASE_URL: 'https://pthopcbcaqmstzvzmgnh.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'synthetic',
  FINN_RATE_LIMIT_SECRET: Buffer.alloc(32, 17).toString('base64url'), TURNSTILE_SITE_KEY: 'synthetic', TURNSTILE_SECRET_KEY: 'synthetic',
}
