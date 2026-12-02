import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { sectors, topics } from './catalog.mjs';

try {
  loadEnvFile(fileURLToPath(new URL('.env', import.meta.url)));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const production = process.env.NODE_ENV === 'production';
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const adminPassword = process.env.ADMIN_PASSWORD;
const appOrigin = process.env.APP_ORIGIN;
const cookieName = production ? '__Host-advisor' : 'advisor';
const secureCookie = production || process.env.SECURE_COOKIE === '1';
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT: укажите порт от 1 до 65535.');
if (adminPassword && (adminPassword.length < 12 || adminPassword.length > 128)) {
  throw new Error('ADMIN_PASSWORD: от 12 до 128 символов.');
}
if (production) {
  const url = URL.parse(appOrigin || '');
  if (url?.protocol !== 'https:' || appOrigin !== url.origin) throw new Error('APP_ORIGIN: укажите HTTPS-адрес сайта без пути.');
  if (!adminPassword || adminPassword.length < 24) throw new Error('ADMIN_PASSWORD: для продакшена требуется пароль от 24 символов.');
  if (!['127.0.0.1', '::1'].includes(host)) throw new Error('В продакшене сервер должен слушать loopback за HTTPS-прокси.');
  if (!process.env.DB_PATH?.startsWith('/')) throw new Error('DB_PATH: для продакшена требуется абсолютный путь к файлу SQLite.');
}
process.umask(0o077);
const db = new DatabaseSync(process.env.DB_PATH || 'advisor.sqlite');
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, phone TEXT UNIQUE NOT NULL, inn TEXT NOT NULL,
    organization TEXT NOT NULL, surname TEXT NOT NULL, password TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS complaints (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
    sector TEXT NOT NULL, topic TEXT NOT NULL, title TEXT NOT NULL,
    description TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS complaints_user_id ON complaints(user_id);
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id),
    role TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
  CREATE TABLE IF NOT EXISTS sectors (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE
      CHECK (length(trim(name)) BETWEEN 1 AND 100 AND name = trim(name))
  );
  CREATE TABLE IF NOT EXISTS topics (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE
      CHECK (length(trim(name)) BETWEEN 1 AND 100 AND name = trim(name))
  );
  CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY);
`);

const catalog = {
  sectors: {
    defaults: ['Торговля', 'Производство', 'Услуги', 'Строительство', 'Сельское хозяйство', 'Транспорт и логистика', 'IT и связь', 'Другое'],
    list: db.prepare('SELECT name FROM sectors ORDER BY id'),
    insert: db.prepare('INSERT INTO sectors (name) VALUES (?) ON CONFLICT(name) DO NOTHING'),
    find: db.prepare('SELECT 1 FROM sectors WHERE name = ?'),
    legacy: db.prepare('SELECT DISTINCT sector AS name FROM complaints'),
    rename: db.prepare('UPDATE sectors SET name = ? WHERE name = ?'),
    renameComplaints: db.prepare('UPDATE complaints SET sector = ? WHERE sector = ?'),
    used: db.prepare('SELECT 1 FROM complaints WHERE sector = ? LIMIT 1'),
    remove: db.prepare('DELETE FROM sectors WHERE name = ?')
  },
  topics: {
    defaults: ['Налоги и отчётность', 'Проверки и контроль', 'Финансирование', 'Разрешения и лицензии', 'Инфраструктура', 'Трудовые вопросы', 'Другое'],
    list: db.prepare('SELECT name FROM topics ORDER BY id'),
    insert: db.prepare('INSERT INTO topics (name) VALUES (?) ON CONFLICT(name) DO NOTHING'),
    find: db.prepare('SELECT 1 FROM topics WHERE name = ?'),
    legacy: db.prepare('SELECT DISTINCT topic AS name FROM complaints'),
    rename: db.prepare('UPDATE topics SET name = ? WHERE name = ?'),
    renameComplaints: db.prepare('UPDATE complaints SET topic = ? WHERE topic = ?'),
    used: db.prepare('SELECT 1 FROM complaints WHERE topic = ? LIMIT 1'),
    remove: db.prepare('DELETE FROM topics WHERE name = ?')
  }
};
function transaction(work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

transaction(() => {
  const revoke = db.prepare("INSERT INTO migrations VALUES ('hash_session_tokens') ON CONFLICT DO NOTHING");
  if (revoke.run().changes) db.exec('DELETE FROM sessions');
  const migration = db.prepare("INSERT INTO migrations VALUES ('seed_catalog') ON CONFLICT DO NOTHING");
  if (migration.run().changes) {
    for (const { defaults, insert, legacy } of Object.values(catalog)) {
      for (const name of defaults) insert.run(name);
      for (const { name } of legacy.all()) insert.run(name);
    }
  }
  const expanded = db.prepare("INSERT INTO migrations VALUES ('expand_catalog_oked2') ON CONFLICT DO NOTHING");
  if (expanded.run().changes) {
    for (const [kind, names] of Object.entries({ sectors, topics })) {
      const known = new Set(catalogNames(kind).map(catalogKey));
      for (const name of names) {
        if (!known.has(catalogKey(name))) catalog[kind].insert.run(name);
      }
    }
  }
});

function catalogNames(kind) {
  return catalog[kind].list.all().map(row => row.name);
}

function catalogKey(value) {
  return value.normalize('NFC').replace(/\s+/g, ' ').toLowerCase();
}

function changeCatalog(kind, action, current, name) {
  if (!Object.hasOwn(catalog, kind) || !['create', 'rename', 'delete'].includes(action)) {
    return [400, { error: 'Некорректное действие со справочником.' }];
  }
  if (action !== 'delete' && (!name || name.length > 100 || /\p{Cc}/u.test(name))) {
    return [400, { error: 'Введите название от 1 до 100 символов.' }];
  }
  const entry = catalog[kind];
  return transaction(() => {
    if (action !== 'create' && !entry.find.get(current)) {
      return [404, { error: 'Запись в справочнике не найдена. Обновите страницу.' }];
    }
    if (action === 'delete') {
      if (entry.used.get(current)) return [409, { error: 'Запись используется в обращениях. Её можно переименовать.' }];
      entry.remove.run(current);
      return [200, { names: catalogNames(kind) }];
    }
    const equivalent = value => catalogKey(value) === catalogKey(name);
    if (catalogNames(kind).some(value => (action === 'create' || value !== current) && equivalent(value))) {
      return [409, { error: 'Такое название уже есть в справочнике.' }];
    }
    if (action === 'create') {
      entry.insert.run(name);
      return [201, { names: catalogNames(kind), name }];
    }
    entry.rename.run(name, current);
    entry.renameComplaints.run(name, current);
    return [200, { names: catalogNames(kind), name }];
  });
}
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']]
]);

const derivePassword = promisify(scrypt);
function formatHash(salt, key) {
  return salt + ':' + key.toString('hex');
}
async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return formatHash(salt, await derivePassword(password, salt, 64));
}
const startupSalt = randomBytes(16).toString('hex');
const adminHash = adminPassword ? formatHash(startupSalt, scryptSync(adminPassword, startupSalt, 64)) : null;
const dummyHash = formatHash(startupSalt, randomBytes(64));
async function passwordMatches(password, stored) {
  const computed = await hashPassword(password, stored.split(':')[0]);
  return timingSafeEqual(Buffer.from(stored), Buffer.from(computed));
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function tokenKey(token) {
  if (!token) return null;
  if (token[0] === 'a') return adminPassword ? createHmac('sha256', adminPassword).update(token).digest('hex') : null;
  return createHash('sha256').update(token).digest('hex');
}

function newSession(role, userId, previousKey) {
  const token = (role === 'admin' ? 'a' : 'b') + randomBytes(32).toString('hex');
  const age = role === 'admin' ? 3600 : 28800;
  const now = Date.now();
  if (previousKey) db.prepare('DELETE FROM sessions WHERE token = ?').run(previousKey);
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(tokenKey(token), userId, role, now + age * 1000);
  return { token, age };
}

function cookie(res, token, age) {
  const secure = secureCookie ? '; Secure' : '';
  res.setHeader('Set-Cookie', cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age + secure);
}

async function readBody(req) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes <= 16384) chunks.push(chunk);
  }
  if (bytes > 16384) throw new Error('Слишком большой запрос.');
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Некорректный запрос.');
  return body;
}

const attempts = new Map();
let nextSweep = 0;
function limited(req, scope) {
  const now = Date.now();
  if (now >= nextSweep) {
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    nextSweep = now + 60000;
  }
  const proxyIp = req.headers['x-real-ip'];
  const ip = production && typeof proxyIp === 'string' && isIP(proxyIp) ? proxyIp : req.socket.remoteAddress;
  const key = scope + ':' + ip;
  const existing = attempts.get(key);
  const value = existing?.until > now ? existing : { until: now + 60000, count: 0 };
  value.count++;
  attempts.set(key, value);
  return value.count > 12;
}

const server = createServer({ requestTimeout: 15000, headersTimeout: 10000, keepAliveTimeout: 5000 }, async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'GET' && path === '/healthz') {
      db.prepare('SELECT 1').get();
      return json(res, 200, { status: 'ok' });
    }
    if (production && req.headers['x-forwarded-proto'] !== 'https') {
      return json(res, 400, { error: 'Подключитесь по HTTPS.' });
    }
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const asset = assets.get(path);
    if (req.method === 'GET' && asset) {
      res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-cache' });
      return res.end(readFileSync(new URL('public/' + asset[0], import.meta.url)));
    }
    const token = req.headers.cookie?.match(new RegExp('(?:^|;\\s*)' + cookieName + '=([ab][a-f0-9]{64})(?:;|$)'))?.[1];
    const key = tokenKey(token);
    const findSession = () => key && db.prepare('SELECT * FROM sessions WHERE token = ? AND expires > ?').get(key, Date.now());
    let session = findSession();
    if (req.method === 'GET' && path === '/api/session') {
      const profile = session?.user_id ? db.prepare('SELECT organization, surname FROM users WHERE id = ?').get(session.user_id) : null;
      return json(res, 200, { role: session?.role || null, profile, sectors: catalogNames('sectors'), topics: catalogNames('topics') });
    }
    if (req.method === 'GET' && path === '/api/users') {
      if (session?.role !== 'admin') return json(res, 403, { error: 'Доступ только для администратора.' });
      const rows = db.prepare(`
        SELECT u.id, u.surname, u.organization, u.phone, u.inn,
          (SELECT COUNT(*) FROM complaints c WHERE c.user_id = u.id) AS complaint_count
        FROM users u ORDER BY u.id DESC
      `).all();
      return json(res, 200, rows);
    }
    if (req.method === 'GET' && path === '/api/complaints') {
      if (!session) return json(res, 401, { error: 'Войдите в систему.' });
      const rows = session.role === 'admin'
        ? db.prepare('SELECT c.*, u.organization FROM complaints c JOIN users u ON u.id = c.user_id ORDER BY c.id DESC').all()
        : db.prepare('SELECT * FROM complaints WHERE user_id = ? ORDER BY id DESC').all(session.user_id);
      return json(res, 200, rows);
    }
    if (req.method !== 'POST' || !['/api/logout', '/api/register', '/api/login', '/api/password', '/api/complaints', '/api/catalog'].includes(path)) {
      return json(res, 404, { error: 'Страница не найдена.' });
    }
    if (req.headers['sec-fetch-site'] === 'cross-site' ||
        (production && req.headers.origin && req.headers.origin !== appOrigin) ||
        req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return json(res, 403, { error: 'Запрос отклонён.' });
    }
    if (path === '/api/logout') {
      if (key) db.prepare('DELETE FROM sessions WHERE token = ?').run(key);
      cookie(res, '', 0);
      return json(res, 200, {});
    }
    if (['/api/login', '/api/register', '/api/password'].includes(path) && limited(req, path)) {
      res.setHeader('Retry-After', '60');
      return json(res, 429, { error: 'Слишком много попыток. Повторите через минуту.' });
    }
    let body;
    try { body = await readBody(req); }
    catch { return json(res, 400, { error: 'Некорректный запрос.' }); }
    session = findSession();
    const field = key => typeof body[key] === 'string' ? body[key].trim() : '';
    if (path === '/api/catalog') {
      if (session?.role !== 'admin') return json(res, 403, { error: 'Доступ только для администратора.' });
      const kind = field('kind');
      const name = field('name').normalize('NFC').replace(/\s+/g, ' ');
      const [status, result] = changeCatalog(kind, body.action ?? 'create', field('current'), name);
      return json(res, status, result);
    }
    const password = typeof body.password === 'string' ? body.password : '';
    const phone = field('phone').replace(/[ ()-]/g, '');
    if (path === '/api/register') {
      const inn = field('inn'), organization = field('organization'), surname = field('surname');
      if (!/^\+[1-9]\d{7,14}$/.test(phone) || !/^\d{9,14}$/.test(inn) || !organization || organization.length > 160 ||
          !surname || surname.length > 100 || password.length < 12 || password.length > 128) {
        return json(res, 400, { error: 'Проверьте телефон, ИНН и обязательные поля.' });
      }
      const hash = await hashPassword(password);
      const created = transaction(() => {
        const result = db.prepare('INSERT INTO users (phone, inn, organization, surname, password) VALUES (?, ?, ?, ?, ?) ON CONFLICT(phone) DO NOTHING')
          .run(phone, inn, organization, surname, hash);
        return result.changes ? newSession('business', result.lastInsertRowid, key) : null;
      });
      if (!created) return json(res, 409, { error: 'Этот телефон уже зарегистрирован.' });
      cookie(res, created.token, created.age);
      return json(res, 201, {});
    }
    if (path === '/api/login') {
      const error = { error: 'Проверьте данные для входа.' };
      if (!password || password.length > 128) return json(res, 401, error);
      let created;
      if (body.admin === true) {
        if (!adminHash) return json(res, 503, { error: 'Вход администратора пока не настроен.' });
        if (!await passwordMatches(password, adminHash)) return json(res, 401, error);
        created = transaction(() => newSession('admin', null, key));
      } else {
        const user = db.prepare('SELECT id, password FROM users WHERE phone = ?').get(phone);
        if (!await passwordMatches(password, user?.password || dummyHash) || !user) return json(res, 401, error);
        created = transaction(() => {
          if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND password = ?').get(user.id, user.password)) return null;
          return newSession('business', user.id, key);
        });
        if (!created) return json(res, 401, error);
      }
      cookie(res, created.token, created.age);
      return json(res, 200, {});
    }
    if (path === '/api/password') {
      if (session?.role !== 'business') return json(res, 403, { error: 'Войдите как предприниматель.' });
      const next = body.newPassword;
      if (!password || password.length > 128 || typeof next !== 'string' ||
          next.length < 12 || next.length > 128 || next === password) {
        return json(res, 400, { error: 'Введите текущий пароль и новый пароль от 12 до 128 символов.' });
      }
      const user = db.prepare('SELECT password FROM users WHERE id = ?').get(session.user_id);
      if (!await passwordMatches(password, user.password)) return json(res, 401, { error: 'Текущий пароль не совпадает.' });
      const hash = await hashPassword(next);
      const created = transaction(() => {
        if (!findSession()) return null;
        const result = db.prepare('UPDATE users SET password = ? WHERE id = ? AND password = ?').run(hash, session.user_id, user.password);
        if (!result.changes) return null;
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(session.user_id);
        return newSession('business', session.user_id);
      });
      if (!created) return json(res, 401, { error: 'Войдите в систему снова.' });
      cookie(res, created.token, created.age);
      return json(res, 200, {});
    }
    if (session?.role !== 'business') return json(res, 403, { error: 'Войдите как предприниматель.' });
    const sector = field('sector'), topic = field('topic'), title = field('title'), description = field('description');
    if (title.length < 4 || title.length > 120 ||
        description.length < 10 || description.length > 3000) {
      return json(res, 400, { error: 'Выберите отрасль и категорию, добавьте заголовок и описание.' });
    }
    const result = db.prepare(`
      INSERT INTO complaints (user_id, sector, topic, title, description)
      SELECT ?, s.name, t.name, ?, ? FROM sectors s CROSS JOIN topics t
      WHERE s.name = ? AND t.name = ?
    `).run(session.user_id, title, description, sector, topic);
    if (!result.changes) return json(res, 400, { error: 'Выберите актуальные отрасль и категорию. Обновите страницу.' });
    return json(res, 201, { id: result.lastInsertRowid });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) json(res, 500, { error: 'Ошибка сервера. Попробуйте позже.' });
    else res.end();
  }
});
server.on('error', error => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error('Порт ' + port + ' уже занят. Остановите предыдущий экземпляр или задайте другой PORT.');
  db.close();
  process.exitCode = 1;
});
server.listen(port, host, () => console.log('БизнесДиалог запущен на порту ' + port));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    const timeout = setTimeout(() => process.exit(1), 20000).unref();
    server.close(() => {
      clearTimeout(timeout);
      db.close();
    });
  });
}
