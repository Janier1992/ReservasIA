// Valores dummy para que config/env.ts no falle al importarse en tests que
// no necesitan credenciales reales (mockean supabase/openai directamente).
process.env.SUPABASE_URL ??= "http://localhost:54321";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-service-role-key";
process.env.OPENAI_API_KEY ??= "test-openai-key";
