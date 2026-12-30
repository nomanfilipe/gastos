import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';

// ---------- utilidades ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const fd = (s) => { const [y, m, d] = String(s).split('-'); return `${d}/${m}/${y}`; };
const fdShort = (s) => { const [, m, d] = String(s).split('-'); return `${d}/${m}`; };
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const PAYMENTS = ['Pix', 'Débito', 'Dinheiro', 'Boleto', 'Transferência'];
const BOOKING_KINDS = [['voo', 'Voo'], ['hospedagem', 'Hospedagem'], ['carro', 'Carro'], ['passeio', 'Passeio'], ['outro', 'Outro']];

// "1.234,56" ou "1234.56" -> 1234.56
function parseMoney(s) {
  const t = String(s || '').trim().replace(/\s|R\$/g, '');
  if (!t) return NaN;
  const norm = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const v = Number(norm);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : NaN;
}

// soma meses a uma data ISO, segurando o dia no fim do mês quando preciso
function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const first = new Date(y, m - 1 + n, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return isoDate(new Date(first.getFullYear(), first.getMonth(), Math.min(d, last)));
}

function say(id, text, kind = 'err') {
  const el = $(id);
  if (!el) return;
  el.textContent = text || '';
  el.className = 'msg' + (text ? ' ' + kind : '');
}

function fail(id, error) {
  console.error(error);
  say(id, 'Não deu certo: ' + (error?.message || 'erro desconhecido'));
}

// ---------- estado ----------
const cfg = window.GASTOS_CONFIG || {};
const sb = cfg.url && cfg.anonKey ? createClient(cfg.url, cfg.anonKey) : null;
const needPasswordFromLink = /type=(invite|recovery)/.test(location.hash);

// O controle começa em janeiro de 2027: nada antes disso aparece nem pode ser lançado.
const START_MONTH = '2027-01';
const START_DATE = START_MONTH + '-01';

const S = {
  user: null, family: null, role: 'member', members: [], invites: [],
  cats: [], cards: [], trips: [], bookings: [], tx: [], bills: [],
  month: [today().slice(0, 7), START_MONTH].sort().pop(), openCat: null,
};

const SCREENS = ['loading', 'config', 'login', 'mfa', 'password', 'setup', 'app'];
function show(name) { SCREENS.forEach((s) => { $('s-' + s).hidden = s !== name; }); }

// ---------- autenticação ----------
let booting = false;
async function enter() {
  if (booting) return;
  booting = true;
  try {
    const { data: { session } } = await sb.auth.getSession();
    S.user = session?.user || null;
    if (!S.user) { show('login'); return; }

    const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') { show('mfa'); $('mfa-code').focus(); return; }

    const fromLink = needPasswordFromLink && !sessionStorage.getItem('pw-set');
    const provisional = S.user.user_metadata?.pw_ok !== true;
    if (fromLink || provisional) { askPassword(fromLink ? 'link' : 'provisional'); return; }

    await sb.rpc('accept_invites', { p_display_name: S.user.email.split('@')[0] });
    const { data: mem, error } = await sb.from('members')
      .select('family_id, role, display_name, families(name)')
      .eq('user_id', S.user.id).maybeSingle();
    if (error) throw error;
    if (!mem) { show('setup'); return; }

    S.family = { id: mem.family_id, name: mem.families?.name || 'Família' };
    S.role = mem.role;
    await loadAll();
    show('app');
    route();
  } catch (e) {
    console.error(e);
    show('login');
    say('login-msg', 'Não consegui carregar seus dados. Tente entrar de novo.');
  } finally {
    booting = false;
  }
}

$('f-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('l-email').value.trim();
  const password = $('l-pass').value;
  if (!password) { say('login-msg', 'Digite a senha ou peça um link por e-mail.'); return; }
  say('login-msg', '');
  const { error } = await sb.auth.signInWithPassword({ email, password });
  $('l-pass').value = '';
  if (error) { say('login-msg', 'E-mail ou senha não conferem.'); return; }
  enter();
});

$('b-magic').addEventListener('click', async () => {
  const email = $('l-email').value.trim();
  if (!email) { say('login-msg', 'Digite seu e-mail primeiro.'); return; }
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin } });
  if (error) { say('login-msg', 'Não consegui enviar o link. Confira se este e-mail foi convidado.'); return; }
  say('login-msg', 'Se este e-mail tiver acesso, o link chega em instantes.', 'ok');
});

$('b-forgot').addEventListener('click', async () => {
  const email = $('l-email').value.trim();
  if (!email) { say('login-msg', 'Digite seu e-mail primeiro.'); return; }
  await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
  say('login-msg', 'Se este e-mail tiver acesso, o link para trocar a senha chega em instantes.', 'ok');
});

$('f-mfa').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = $('mfa-code').value.trim();
  const { data: f, error: lerr } = await sb.auth.mfa.listFactors();
  const factor = f?.totp?.find((x) => x.status === 'verified');
  if (lerr || !factor) { say('mfa-msg', 'Nenhum app autenticador encontrado nesta conta.'); return; }
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  $('mfa-code').value = '';
  if (error) { say('mfa-msg', 'Código inválido ou vencido. Tente o próximo.'); return; }
  say('mfa-msg', '');
  enter();
});

// Senha definida pelo link do convite ou trocada no primeiro login.
// Contas criadas no painel da Supabase com senha provisória não têm a marca pw_ok
// e caem aqui até a pessoa escolher a própria senha.
function askPassword(kind) {
  const provisional = kind === 'provisional';
  $('pw-title').textContent = provisional ? 'Troque a senha provisória' : 'Defina sua senha';
  $('pw-why').hidden = !provisional;
  say('pw-msg', '');
  show('password');
  $('np1').focus();
}

function passwordError(error) {
  if (error?.code === 'same_password') return 'A nova senha precisa ser diferente da provisória.';
  if (error?.code === 'weak_password') return 'Essa senha é fraca. Use pelo menos 10 caracteres.';
  return null;
}

$('f-password').addEventListener('submit', async (e) => {
  e.preventDefault();
  const a = $('np1').value, b = $('np2').value;
  if (a !== b) { say('pw-msg', 'As duas senhas não são iguais.'); return; }
  const { error } = await sb.auth.updateUser({ password: a, data: { pw_ok: true } });
  $('np1').value = ''; $('np2').value = '';
  if (error) { const m = passwordError(error); if (m) say('pw-msg', m); else fail('pw-msg', error); return; }
  sessionStorage.setItem('pw-set', '1');
  history.replaceState(null, '', location.pathname + '#painel');
  enter();
});

$('f-setup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.rpc('create_family', { p_name: $('su-family').value.trim(), p_display_name: $('su-name').value.trim() });
  if (error) { fail('setup-msg', error); return; }
  enter();
});
$('b-recheck').addEventListener('click', () => enter());

document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-act=logout]')) {
    await sb.auth.signOut();
    sessionStorage.removeItem('pw-set');
    Object.assign(S, { user: null, family: null, tx: [], bills: [], trips: [], bookings: [], cards: [], cats: [], members: [], invites: [] });
    show('login');
  }
});

// ---------- dados ----------
async function loadAll() {
  const fid = S.family.id;
  const since = [addMonths(today(), -24), START_DATE].sort().pop();
  const q = (t, sel = '*') => sb.from(t).select(sel).eq('family_id', fid);
  const [cats, cards, trips, bookings, tx, bills, members] = await Promise.all([
    q('categories').order('sort').order('name'),
    q('cards').order('nickname'),
    q('trips').order('start_date'),
    q('trip_bookings'),
    q('transactions').gte('date', since).order('date', { ascending: false }),
    q('bills').order('due_date'),
    q('members', 'user_id, role, display_name'),
  ]);
  for (const r of [cats, cards, trips, bookings, tx, bills, members]) if (r.error) throw r.error;
  Object.assign(S, { cats: cats.data, cards: cards.data, trips: trips.data, bookings: bookings.data, tx: tx.data, bills: bills.data, members: members.data });
  if (S.role === 'admin') {
    const inv = await sb.from('invites').select('email, created_at').eq('family_id', fid).order('created_at');
    S.invites = inv.data || [];
  }
}

async function reload() {
  try { await loadAll(); render(); } catch (e) { fail('app-msg', e); }
}

const catName = (id) => S.cats.find((c) => c.id === id)?.name || 'Sem categoria';
const memberName = (uid) => { const m = S.members.find((x) => x.user_id === uid); return m?.display_name || (m ? 'Membro' : '—'); };
const cardLabel = (c) => `${c.nickname} ·· ${c.last4}`;
const inMonth = (d) => String(d).startsWith(S.month);
const sum = (list) => list.reduce((a, x) => a + Number(x.amount || 0), 0);

// ---------- telas ----------
const VIEWS = ['painel', 'lancamentos', 'contas', 'viagens', 'familia'];
function route() {
  if ($('s-app').hidden) return;
  let h = location.hash.slice(1);
  if (!VIEWS.includes(h)) h = 'painel';
  VIEWS.forEach((v) => { $('v-' + v).hidden = v !== h; });
  document.querySelectorAll('nav a').forEach((a) => {
    if (a.getAttribute('href') === '#' + h) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  render();
}
addEventListener('hashchange', route);

function render() {
  $('fam-name').textContent = S.family?.name || 'Gastos da família';
  $('me-name').textContent = memberName(S.user?.id);
  fillSelects();
  renderPainel(); renderTx(); renderContas(); renderViagens(); renderFamilia();
}

function opt(value, label, selected) { return `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`; }

function fillSelects() {
  const kind = $('tx-kind').value;
  const keepCat = $('tx-cat').value;
  $('tx-cat').innerHTML = S.cats.filter((c) => c.kind === kind).map((c) => opt(c.id, c.name, c.id === keepCat)).join('');
  const keepPay = $('tx-pay').value;
  $('tx-pay').innerHTML = PAYMENTS.map((p) => opt(p, p, p === keepPay)).join('') + S.cards.map((c) => opt('card:' + c.id, cardLabel(c), keepPay === 'card:' + c.id)).join('');
  const keepTrip = $('tx-trip').value;
  $('tx-trip').innerHTML = opt('', 'Nenhuma') + S.trips.map((t) => opt(t.id, t.destination, t.id === keepTrip)).join('');
  const keepFc = $('fc').value;
  $('fc').innerHTML = opt('', 'Todas as categorias') + S.cats.map((c) => opt(c.id, c.name, c.id === keepFc)).join('');
  const keepFw = $('fw').value;
  $('fw').innerHTML = opt('', 'Todos') + S.members.map((m) => opt(m.user_id, m.display_name || 'Membro', m.user_id === keepFw)).join('');
  const keepBl = $('bl-cat').value;
  $('bl-cat').innerHTML = S.cats.filter((c) => c.kind === 'd').map((c) => opt(c.id, c.name, c.id === keepBl)).join('');
  if (!$('tx-date').value) $('tx-date').value = [today(), START_DATE].sort().pop();
}

function renderPainel() {
  const [y, m] = S.month.split('-').map(Number);
  $('mlabel').textContent = `${MESES[m - 1]} ${y}`;
  document.querySelector('[data-m="-1"]').disabled = S.month <= START_MONTH;
  const tx = S.tx.filter((t) => inMonth(t.date));
  const rec = sum(tx.filter((t) => t.kind === 'r'));
  const desp = sum(tx.filter((t) => t.kind === 'd'));
  const open = S.bills.filter((b) => !b.paid_at && inMonth(b.due_date));
  $('saldo').textContent = brl(rec - desp);
  $('rec').textContent = brl(rec);
  $('desp').textContent = brl(desp);
  $('apagar').textContent = brl(sum(open));

  // Só categorias com gasto no mês, da maior para a menor. A barra é proporcional
  // ao orçamento quando houver; sem orçamento, à maior categoria do mês.
  // Tocar na categoria abre os lançamentos dela.
  const cats = S.cats.filter((c) => c.kind === 'd')
    .map((c) => ({ c, items: tx.filter((t) => t.kind === 'd' && t.category_id === c.id) }))
    .map((x) => ({ ...x, g: sum(x.items) }))
    .filter((x) => x.g > 0)
    .sort((a, b) => b.g - a.g);
  const semCat = tx.filter((t) => t.kind === 'd' && !S.cats.some((c) => c.id === t.category_id));
  if (semCat.length) cats.push({ c: { id: '', name: 'Sem categoria', budget: 0 }, items: semCat, g: sum(semCat) });
  const maior = Math.max(0, ...cats.map((x) => x.g));
  $('cats').innerHTML = cats.map(({ c, items, g }) => {
    const orc = Number(c.budget);
    const pct = orc > 0 ? Math.min(100, (g / orc) * 100) : (maior > 0 ? Math.max(2, (g / maior) * 100) : 0);
    const label = orc > 0 ? `${brl(g)} de ${brl(orc)}` : brl(g);
    const linhas = items.slice().sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount)
      .map((t) => `<li><span class="d">${fdShort(t.date)}</span><span class="t">${esc(t.description)}</span><span class="amt">${brl(t.amount)}</span></li>`).join('');
    return `<details class="catd"${S.openCat === c.id ? ' open' : ''} data-cat="${esc(c.id)}"><summary class="cat"><span>${esc(c.name)} <small class="muted">(${items.length})</small></span><div class="track" role="img" aria-label="${esc(c.name)}: ${esc(label)}"><div class="fill${orc > 0 && g > orc ? ' over' : ''}" style="width:${pct}%"></div></div><em>${esc(label)}</em></summary><ul class="catlist">${linhas}</ul></details>`;
  }).join('') || '<p class="muted">Nenhum gasto neste mês.</p>';
  document.querySelectorAll('#cats details').forEach((d) => d.addEventListener('toggle', () => {
    if (d.open) { S.openCat = d.dataset.cat; document.querySelectorAll('#cats details[open]').forEach((o) => { if (o !== d) o.open = false; }); }
    else if (S.openCat === d.dataset.cat) S.openCat = null;
  }));

  renderSlides(rec, desp, sum(open), cats);

  const t0 = today();
  const prox = S.bills.filter((b) => !b.paid_at).slice(0, 5);
  $('prox').innerHTML = prox.length ? prox.map((b) => `<li><div class="t"><b>${esc(b.name)}</b><span>vence ${fdShort(b.due_date)}</span></div>${b.due_date < t0 ? '<span class="tag late">vencida</span>' : ''}<span class="amt">${brl(b.amount)}</span></li>`).join('') : '<li class="muted">Nenhuma conta em aberto.</li>';

  const next = S.trips.find((t) => t.end_date >= t0);
  $('ptrip').innerHTML = next ? tripSummary(next) + '<p><a href="#viagens">Ver reservas</a></p>' : '<p class="muted">Nenhuma viagem marcada. <a href="#viagens">Adicionar</a></p>';
}

// Slides 2 e 3 do cartão amarelo: pago x a pagar e a pizza de gastos por categoria.
const PIE = ['#101418', '#5b4a00', '#ffffff', '#8a6d00', '#3d4752', '#c9a400'];
function renderSlides(rec, pago, falta, cats) {
  const sobra = rec - pago - falta;
  $('s-pago').textContent = brl(pago);
  $('s-falta').textContent = brl(falta);
  $('s-sobra').textContent = brl(sobra);
  $('s-sobra-note').textContent = rec > 0 ? `receitas ${brl(rec)} − pago − falta pagar` : 'Sem receitas lançadas neste mês.';
  const tot = pago + falta;
  $('s-prog').style.width = `${tot > 0 ? Math.round((pago / tot) * 100) : 0}%`;

  // Pizza: as 5 maiores categorias e o resto em "Outras".
  const top = cats.slice(0, 5).map((x) => ({ name: x.c.name, g: x.g }));
  const resto = sum(cats.slice(5).map((x) => ({ amount: x.g })));
  if (resto > 0) top.push({ name: 'Outras', g: resto });
  const total = top.reduce((a, x) => a + x.g, 0);
  const R = 15.9155; // circunferência 100
  let acc = 0;
  $('s-pie').innerHTML = total > 0
    ? `<circle cx="21" cy="21" r="${R}" fill="none" stroke="rgba(16,20,24,.12)" stroke-width="8"></circle>` + top.map((x, i) => {
        const pct = (x.g / total) * 100;
        const seg = `<circle cx="21" cy="21" r="${R}" fill="none" stroke="${PIE[i % PIE.length]}" stroke-width="8" stroke-dasharray="${pct.toFixed(3)} ${(100 - pct).toFixed(3)}" stroke-dashoffset="${(25 - acc).toFixed(3)}"></circle>`;
        acc += pct; return seg;
      }).join('')
    : `<circle cx="21" cy="21" r="${R}" fill="none" stroke="rgba(16,20,24,.15)" stroke-width="8"></circle>`;
  $('s-pie').setAttribute('aria-label', total > 0 ? 'Gastos: ' + top.map((x) => `${x.name} ${Math.round((x.g / total) * 100)}%`).join(', ') : 'Nenhum gasto neste mês');
  $('s-legend').innerHTML = total > 0
    ? top.map((x, i) => `<li><i style="background:${PIE[i % PIE.length]}"></i><span>${esc(x.name)}</span><em>${Math.round((x.g / total) * 100)}%</em></li>`).join('')
    : '<li class="muted">Nenhum gasto neste mês.</li>';
}

function slideIndex() {
  const el = $('slides');
  return Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
}
function markDot() {
  const i = slideIndex();
  document.querySelectorAll('.dots button').forEach((b, j) => b.setAttribute('aria-selected', String(j === i)));
}
function goSlide(i) {
  const el = $('slides');
  const n = el.children.length;
  const left = ((i + n) % n) * el.clientWidth;
  if (el.scrollTo) el.scrollTo({ left }); else el.scrollLeft = left;
  setTimeout(markDot, 350);
}
$('slides').addEventListener('scroll', () => { clearTimeout(markDot.t); markDot.t = setTimeout(markDot, 80); }, { passive: true });
$('slides').addEventListener('click', () => goSlide(slideIndex() + 1));
$('slides').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') { e.preventDefault(); goSlide(slideIndex() + 1); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); goSlide(slideIndex() - 1); }
});
document.querySelectorAll('.dots button').forEach((b) => b.addEventListener('click', () => goSlide(Number(b.dataset.slide))));
markDot();

function tripSpent(t) {
  return sum(S.bookings.filter((b) => b.trip_id === t.id)) + sum(S.tx.filter((x) => x.trip_id === t.id && x.kind === 'd'));
}
function tripSummary(t) {
  const g = tripSpent(t), b = Number(t.budget);
  const pct = b > 0 ? Math.min(100, (g / b) * 100) : 0;
  return `<div class="trip"><div class="dst">${esc(t.destination)}</div><div class="when">${fd(t.start_date)} a ${fd(t.end_date)}</div>
<div class="track"><div class="fill${b > 0 && g > b ? ' over' : ''}" style="width:${pct}%"></div></div>
<div class="kv"><span>Gasto até agora</span><b>${brl(g)}</b></div><div class="kv"><span>Orçamento</span><b>${b > 0 ? brl(b) : '—'}</b></div></div>`;
}

function filteredTx() {
  const q = $('q').value.trim().toLowerCase(), c = $('fc').value, w = $('fw').value;
  return S.tx.filter((t) => (!q || t.description.toLowerCase().includes(q)) && (!c || t.category_id === c) && (!w || t.created_by === w));
}

function payLabel(t) {
  if (t.card_id) { const c = S.cards.find((x) => x.id === t.card_id); if (c) return cardLabel(c); }
  return t.payment;
}

function renderTx() {
  const rows = filteredTx();
  const td = (label, html, cls = '') => `<td data-l="${label}"${cls ? ` class="${cls}"` : ''}>${html}</td>`;
  $('tb').innerHTML = rows.map((t) => `<tr>${td('Data', fdShort(t.date))}${td('Descrição', esc(t.description))}${td('Categoria', esc(catName(t.category_id)))}${td('Pagamento', esc(payLabel(t)))}${td('Quem', esc(memberName(t.created_by)))}${td('Valor', `${t.kind === 'r' ? '+ ' : '− '}${brl(t.amount)}`, 'n amt' + (t.kind === 'r' ? ' in' : ''))}${td('', `<button class="x" type="button" data-del-tx="${esc(t.id)}" aria-label="Excluir ${esc(t.description)}">Excluir</button>`)}</tr>`).join('');
  $('tot').textContent = `${rows.length} lançamentos · receitas ${brl(sum(rows.filter((t) => t.kind === 'r')))} · despesas ${brl(sum(rows.filter((t) => t.kind === 'd')))}`;
}

function renderContas() {
  const t0 = today();
  $('bills').innerHTML = S.bills.length ? S.bills.map((b) => `<li><input type="checkbox" id="b-${esc(b.id)}" data-pay="${esc(b.id)}" ${b.paid_at ? 'checked disabled' : ''} aria-label="Marcar ${esc(b.name)} como paga"><label class="t" for="b-${esc(b.id)}"><b>${esc(b.name)}</b><span>vence ${fd(b.due_date)}${b.recurring ? ' · todo mês' : ''}</span></label>${b.paid_at ? '<span class="tag ok">paga</span>' : b.due_date < t0 ? '<span class="tag late">vencida</span>' : ''}<span class="amt">${brl(b.amount)}</span><button class="x" type="button" data-del-bill="${esc(b.id)}" aria-label="Excluir ${esc(b.name)}">Excluir</button></li>`).join('') : '<li class="muted">Nenhuma conta cadastrada.</li>';
  $('ctot').textContent = `Em aberto: ${brl(sum(S.bills.filter((b) => !b.paid_at)))}`;
  $('cards').innerHTML = S.cards.length ? S.cards.map((c) => {
    const fat = sum(S.tx.filter((t) => t.card_id === c.id && t.kind === 'd' && inMonth(t.date)));
    return `<li><div class="t"><b>${esc(cardLabel(c))}</b><span>fecha dia ${c.closing_day}, vence dia ${c.due_day} · gastos no mês do painel</span></div><span class="amt">${brl(fat)}</span><button class="x" type="button" data-del-card="${esc(c.id)}" aria-label="Excluir ${esc(c.nickname)}">Excluir</button></li>`;
  }).join('') : '<li class="muted">Nenhum cartão cadastrado.</li>';
}

function renderViagens() {
  $('trips').innerHTML = S.trips.length ? S.trips.map((t) => {
    const bk = S.bookings.filter((b) => b.trip_id === t.id);
    return `<div class="card">${tripSummary(t)}
<ul class="list">${bk.map((b) => `<li><div class="t"><b>${esc(b.description)}</b><span>${esc(BOOKING_KINDS.find((k) => k[0] === b.kind)?.[1] || b.kind)}${b.code ? ' · reserva ' + esc(b.code) : ''}</span></div><span class="amt">${Number(b.amount) ? brl(b.amount) : '—'}</span><button class="x" type="button" data-del-bk="${esc(b.id)}" aria-label="Excluir ${esc(b.description)}">Excluir</button></li>`).join('')}</ul>
<details class="more"><summary>Nova reserva</summary>
<form class="mini" data-bk-form="${esc(t.id)}">
<label>Tipo<select name="kind">${BOOKING_KINDS.map(([v, l]) => opt(v, l)).join('')}</select></label>
<label>Descrição<input name="description" maxlength="120" required></label>
<label>Código da reserva<input name="code" maxlength="40"></label>
<label>Valor (R$)<input name="amount" inputmode="decimal" placeholder="0,00"></label>
<button class="btn" type="submit">Adicionar reserva</button>
</form></details>
<button class="x" type="button" data-del-trip="${esc(t.id)}">Excluir viagem</button></div>`;
  }).join('') : '<p class="muted">Nenhuma viagem cadastrada ainda.</p>';
}

async function renderFamilia() {
  $('members').innerHTML = S.members.map((m) => `<li><div class="t"><b>${esc(m.display_name || 'Membro')}</b><span>${m.role === 'admin' ? 'Administrador' : 'Membro'}${m.user_id === S.user.id ? ' · você' : ''}</span></div>${S.role === 'admin' && m.user_id !== S.user.id ? `<button class="x" type="button" data-del-member="${esc(m.user_id)}">Remover</button>` : ''}</li>`).join('');
  $('invites-box').hidden = S.role !== 'admin';
  $('invites').innerHTML = S.invites.length ? S.invites.map((i) => `<li><div class="t"><b>${esc(i.email)}</b><span>liberado em ${fd(i.created_at.slice(0, 10))}</span></div><button class="x" type="button" data-del-invite="${esc(i.email)}">Cancelar</button></li>`).join('') : '<li class="muted">Nenhum convite pendente.</li>';
  const me = S.members.find((m) => m.user_id === S.user.id);
  if (document.activeElement !== $('me-display')) $('me-display').value = me?.display_name || '';
  $('budgets').innerHTML = S.cats.filter((c) => c.kind === 'd').map((c) => `<div class="budget-row"><label for="bud-${esc(c.id)}">${esc(c.name)}</label><input id="bud-${esc(c.id)}" data-budget="${esc(c.id)}" inputmode="decimal" value="${esc(Number(c.budget).toFixed(2).replace('.', ','))}"></div>`).join('');
  renderMfa();
}

let enrolling = null;
async function renderMfa() {
  const box = $('mfa-box');
  if (enrolling) return;
  const { data } = await sb.auth.mfa.listFactors();
  const f = data?.totp?.find((x) => x.status === 'verified');
  box.innerHTML = f
    ? `<p>Ligado com o app autenticador.</p><button class="btn g" type="button" id="b-mfa-off">Desligar</button><p class="msg" id="mfa2-msg" role="status"></p>`
    : `<p class="muted">Desligado. Com ele ligado, o site pede um código do app autenticador depois da senha.</p><button class="btn" type="button" id="b-mfa-on">Ligar o segundo fator</button><p class="msg" id="mfa2-msg" role="status"></p>`;
}

// ---------- ações ----------
document.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
  let [y, m] = S.month.split('-').map(Number);
  m += Number(b.dataset.m);
  if (m < 1) { m = 12; y--; }
  if (m > 12) { m = 1; y++; }
  const next = `${y}-${pad(m)}`;
  if (next < START_MONTH) return;
  S.month = next;
  render();
}));

['q', 'fc', 'fw'].forEach((id) => $(id).addEventListener('input', renderTx));
$('tx-kind').addEventListener('change', fillSelects);
$('b-new-tx').addEventListener('click', () => { const f = $('f-tx'); f.hidden = !f.hidden; if (!f.hidden) $('tx-desc').focus(); });

$('f-tx').addEventListener('submit', async (e) => {
  e.preventDefault();
  const total = parseMoney($('tx-val').value);
  if (!(total > 0)) { say('app-msg', 'Digite um valor maior que zero.'); $('tx-val').focus(); return; }
  const n = Math.max(1, Math.min(48, parseInt($('tx-inst').value, 10) || 1));
  const pay = $('tx-pay').value;
  const card_id = pay.startsWith('card:') ? pay.slice(5) : null;
  const base = {
    family_id: S.family.id, kind: $('tx-kind').value, category_id: $('tx-cat').value || null,
    payment: card_id ? 'Cartão' : pay, card_id, trip_id: $('tx-trip').value || null,
  };
  const desc = $('tx-desc').value.trim();
  const date = $('tx-date').value || [today(), START_DATE].sort().pop();
  const cents = Math.round(total * 100);
  const each = Math.floor(cents / n);
  const rows = Array.from({ length: n }, (_, i) => ({
    ...base,
    date: addMonths(date, i),
    description: n > 1 ? `${desc} (${i + 1}/${n})` : desc,
    amount: (i === n - 1 ? cents - each * (n - 1) : each) / 100,
    installment_no: n > 1 ? i + 1 : null,
    installments: n > 1 ? n : null,
  }));
  const { error } = await sb.from('transactions').insert(rows);
  if (error) { fail('app-msg', error); return; }
  e.target.reset(); $('tx-date').value = [today(), START_DATE].sort().pop(); $('f-tx').hidden = true;
  say('app-msg', n > 1 ? `Lançamento salvo em ${n} parcelas.` : 'Lançamento salvo.', 'ok');
  reload();
});

$('b-csv').addEventListener('click', () => {
  const head = ['data', 'descricao', 'tipo', 'categoria', 'pagamento', 'quem', 'valor'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = filteredTx().map((t) => [t.date, t.description, t.kind === 'r' ? 'receita' : 'despesa', catName(t.category_id), payLabel(t), memberName(t.created_by), String(t.amount).replace('.', ',')].map(q).join(';'));
  const blob = new Blob(['\ufeff' + [head.join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lancamentos-${today()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('f-bill').addEventListener('submit', async (e) => {
  e.preventDefault();
  const amount = parseMoney($('bl-val').value);
  if (!(amount > 0)) { say('app-msg', 'Digite um valor maior que zero.'); return; }
  const { error } = await sb.from('bills').insert({
    family_id: S.family.id, name: $('bl-name').value.trim(), amount, due_date: $('bl-due').value,
    category_id: $('bl-cat').value || null, recurring: $('bl-rec').checked,
  });
  if (error) { fail('app-msg', error); return; }
  e.target.reset(); say('app-msg', 'Conta adicionada.', 'ok'); reload();
});

// marcar conta como paga: gera o lançamento e, se repetir, a conta do mês seguinte
async function payBill(id) {
  const b = S.bills.find((x) => x.id === id);
  if (!b || b.paid_at) return;
  const { data: tx, error } = await sb.from('transactions').insert({
    family_id: S.family.id, date: today(), description: b.name, amount: b.amount, kind: 'd',
    category_id: b.category_id, payment: 'Boleto',
  }).select('id').single();
  if (error) { fail('app-msg', error); return; }
  const up = await sb.from('bills').update({ paid_at: new Date().toISOString(), transaction_id: tx.id }).eq('id', id);
  if (up.error) { fail('app-msg', up.error); return; }
  if (b.recurring) {
    await sb.from('bills').insert({ family_id: S.family.id, name: b.name, amount: b.amount, due_date: addMonths(b.due_date, 1), category_id: b.category_id, recurring: true });
  }
  say('app-msg', `${b.name} marcada como paga e lançada nas despesas.`, 'ok');
  reload();
}

$('f-card').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.from('cards').insert({
    family_id: S.family.id, nickname: $('cd-nick').value.trim(), last4: $('cd-last4').value.trim(),
    closing_day: Number($('cd-close').value), due_day: Number($('cd-due').value),
  });
  if (error) { fail('app-msg', error); return; }
  e.target.reset(); say('app-msg', 'Cartão adicionado.', 'ok'); reload();
});

$('f-trip').addEventListener('submit', async (e) => {
  e.preventDefault();
  const budget = parseMoney($('tr-budget').value);
  const { error } = await sb.from('trips').insert({
    family_id: S.family.id, destination: $('tr-dest').value.trim(), start_date: $('tr-start').value,
    end_date: $('tr-end').value, budget: budget > 0 ? budget : 0,
  });
  if (error) { fail('app-msg', error); return; }
  e.target.reset(); say('app-msg', 'Viagem adicionada.', 'ok'); reload();
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-bk-form]');
  if (!f) return;
  e.preventDefault();
  const fd2 = new FormData(f);
  const amount = parseMoney(fd2.get('amount'));
  const { error } = await sb.from('trip_bookings').insert({
    family_id: S.family.id, trip_id: f.dataset.bkForm, kind: fd2.get('kind'),
    description: String(fd2.get('description')).trim(), code: String(fd2.get('code') || '').trim(),
    amount: amount > 0 ? amount : 0,
  });
  if (error) { fail('app-msg', error); return; }
  say('app-msg', 'Reserva adicionada.', 'ok'); reload();
});

$('f-invite').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('iv-email').value.trim().toLowerCase();
  const { error } = await sb.from('invites').insert({ family_id: S.family.id, email });
  if (error) { fail('app-msg', error); return; }
  e.target.reset();
  say('app-msg', `${email} liberado. Agora envie o convite pelo painel da Supabase para este e-mail.`, 'ok');
  reload();
});

$('f-me').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.from('members').update({ display_name: $('me-display').value.trim() }).eq('family_id', S.family.id).eq('user_id', S.user.id);
  if (error) { fail('app-msg', error); return; }
  say('app-msg', 'Nome salvo.', 'ok'); reload();
});

$('f-newpass').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.updateUser({ password: $('mp1').value, data: { pw_ok: true } });
  $('mp1').value = '';
  if (error) { const m = passwordError(error); if (m) say('app-msg', m); else fail('app-msg', error); return; }
  say('app-msg', 'Senha trocada.', 'ok');
});

$('f-budget').addEventListener('submit', async (e) => {
  e.preventDefault();
  const inputs = [...document.querySelectorAll('[data-budget]')];
  for (const i of inputs) {
    const v = parseMoney(i.value);
    const budget = v > 0 ? v : 0;
    const c = S.cats.find((x) => x.id === i.dataset.budget);
    if (c && Number(c.budget) !== budget) {
      const { error } = await sb.from('categories').update({ budget }).eq('id', c.id);
      if (error) { fail('app-msg', error); return; }
    }
  }
  say('app-msg', 'Orçamentos salvos.', 'ok'); reload();
});

document.addEventListener('change', (e) => {
  const id = e.target.dataset?.pay;
  if (id && e.target.checked) payBill(id);
});

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-del-tx],[data-del-bill],[data-del-card],[data-del-trip],[data-del-bk],[data-del-invite],[data-del-member],#b-mfa-on,#b-mfa-off,#b-mfa-verify');
  if (!el) return;
  const d = el.dataset;
  const del = async (table, col, val, question) => {
    if (!confirm(question)) return;
    const { error } = await sb.from(table).delete().eq(col, val).eq('family_id', S.family.id);
    if (error) { fail('app-msg', error); return; }
    reload();
  };
  if (d.delTx) return del('transactions', 'id', d.delTx, 'Excluir este lançamento?');
  if (d.delBill) return del('bills', 'id', d.delBill, 'Excluir esta conta?');
  if (d.delCard) return del('cards', 'id', d.delCard, 'Excluir este cartão? Os lançamentos ficam, sem o cartão.');
  if (d.delTrip) return del('trips', 'id', d.delTrip, 'Excluir esta viagem e as reservas dela?');
  if (d.delBk) return del('trip_bookings', 'id', d.delBk, 'Excluir esta reserva?');
  if (d.delInvite) return del('invites', 'email', d.delInvite, 'Cancelar este convite?');
  if (d.delMember) return del('members', 'user_id', d.delMember, 'Remover esta pessoa da família? Ela perde o acesso aos dados.');

  if (el.id === 'b-mfa-on') {
    const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Gastos ' + Date.now() });
    if (error) { fail('mfa2-msg', error); return; }
    enrolling = data.id;
    $('mfa-box').innerHTML = `<p>Abra o app autenticador, leia o QR code e digite o código que aparecer.</p>
<img class="qr" alt="QR code para o app autenticador" src="${esc(data.totp.qr_code)}">
<p class="small muted">Sem câmera? Digite esta chave no app: <code>${esc(data.totp.secret)}</code></p>
<label>Código<input id="mfa-new" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
<button class="btn" type="button" id="b-mfa-verify">Confirmar</button><p class="msg" id="mfa2-msg" role="status"></p>`;
    return;
  }
  if (el.id === 'b-mfa-verify') {
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: enrolling, code: $('mfa-new').value.trim() });
    if (error) { say('mfa2-msg', 'Código inválido. Tente o próximo que aparecer no app.'); return; }
    enrolling = null;
    say('app-msg', 'Segundo fator ligado.', 'ok');
    renderMfa();
    return;
  }
  if (el.id === 'b-mfa-off') {
    if (!confirm('Desligar o segundo fator desta conta?')) return;
    const { data } = await sb.auth.mfa.listFactors();
    for (const f of data?.totp || []) {
      const { error } = await sb.auth.mfa.unenroll({ factorId: f.id });
      if (error) { fail('mfa2-msg', error); return; }
    }
    renderMfa();
  }
});

// ---------- início ----------
if (!sb) {
  show('config');
} else {
  sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY') setTimeout(enter, 0);
    if (event === 'SIGNED_OUT') show('login');
  });
  enter();
}
