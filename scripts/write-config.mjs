// Gera public/config.js a partir das variáveis de ambiente da Vercel.
// Nenhuma chave fica no repositório.
import { writeFileSync } from 'node:fs';

const url = (process.env.SUPABASE_URL || '').trim();
const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim();

if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) {
  console.error('SUPABASE_URL ausente ou fora do formato https://<projeto>.supabase.co');
  process.exit(1);
}
if (!anonKey || anonKey.length < 20) {
  console.error('SUPABASE_ANON_KEY ausente');
  process.exit(1);
}
// A chave service_role nunca pode ir para o navegador.
try {
  const payload = JSON.parse(Buffer.from(anonKey.split('.')[1] || '', 'base64url').toString());
  if (payload.role === 'service_role') {
    console.error('Use a chave anon (pública), nunca a service_role.');
    process.exit(1);
  }
} catch { /* chaves novas da Supabase não são JWT; seguem como estão */ }
if (anonKey.startsWith('sb_secret_')) {
  console.error('Use a chave publishable (pública), nunca a secret.');
  process.exit(1);
}

writeFileSync('public/config.js', `window.GASTOS_CONFIG = ${JSON.stringify({ url, anonKey })};\n`);
console.log('public/config.js gerado');
