const jsonServer = require('json-server');
const { existsSync, writeFileSync } = require('node:fs');
const { extname, join } = require('node:path');
const { randomUUID, scryptSync, timingSafeEqual } = require('node:crypto');

const hosted = Boolean(process.env.PORT);
const port = Number(process.env.PORT || 3001);
const host = hosted ? '0.0.0.0' : '127.0.0.1';
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: hosted, path: '/api' };
const browserDir = join(__dirname, 'dist', 'do-sdachi', 'browser');
const indexFile = join(browserDir, 'index.html');
const dbFile = join(__dirname, 'db.json');
if (!existsSync(dbFile)) {
  writeFileSync(dbFile, JSON.stringify({ users: [], tasks: [] }, null, 2));
}

const app = jsonServer.create();
const router = jsonServer.router(dbFile);
const sessions = new Map();
const users = () => router.db.get('users');
const tasks = () => router.db.get('tasks');
const fail = (res, status, message) => res.status(status).json({ message });
const clean = value => typeof value === 'string' ? value.trim() : '';

const roleOf = user => user.role === 'admin' ? 'admin' : 'user';
const accountView = user => ({ email: user.email, role: roleOf(user) });

function validCredentials(email, password) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 &&
    typeof password === 'string' && password.length >= 6 && password.length <= 128;
}

function createAccount(email, password, role) {
  const salt = randomUUID();
  const hash = scryptSync(password, salt, 64).toString('hex');
  const account = { id: randomUUID(), email, salt, hash, role, blocked: false };
  users().push(account).write();
  return account;
}

function configureAdmin() {
  const configuredEmail = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (configuredEmail === undefined && password === undefined) return;

  const email = clean(configuredEmail).toLowerCase();
  if (!validCredentials(email, password)) {
    throw new Error('В Environment укажи ADMIN_EMAIL и ADMIN_PASSWORD от 6 до 128 символов.');
  }

  const account = users().find({ email }).value();
  if (!account) {
    createAccount(email, password, 'admin');
    return;
  }
  if (roleOf(account) !== 'admin') {
    throw new Error('ADMIN_EMAIL уже занят обычным аккаунтом. Выбери другой адрес.');
  }
}

if (process.argv[2] === 'promote-admin') {
  const email = clean(process.argv[3]).toLowerCase();
  const account = users().find({ email });
  if (!account.value()) {
    console.error('Укажи email уже зарегистрированного аккаунта.');
    process.exit(1);
  }
  if (account.value().blocked === true) {
    console.error('Сначала разблокируй этот аккаунт в панели администратора.');
    process.exit(1);
  }
  account.assign({ role: 'admin' }).write();
  console.log('Роль администратора назначена: ' + email);
  process.exit(0);
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.account) return fail(res, 401, 'Войди в приложение.');
    if (roleOf(req.account) !== role) return fail(res, 403, 'У этой роли нет доступа.');
    next();
  };
}

app.use(jsonServer.bodyParser);
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const cookie = (req.headers.cookie || '').split(';').map(part => part.trim());
  req.sessionId = cookie.find(part => part.startsWith('planner_session='))?.slice(16);
  req.userId = sessions.get(req.sessionId);
  const account = req.userId ? users().find({ id: req.userId }).value() : null;
  req.account = account?.blocked === true ? null : account;
  next();
});

function startSession(req, res, user) {
  sessions.delete(req.sessionId);
  const token = randomUUID();
  sessions.set(token, user.id);
  res.cookie('planner_session', token, cookieOptions);
  return res.json(accountView(user));
}

app.post('/api/register', (req, res) => {
  const email = clean(req.body?.email).toLowerCase();
  const password = req.body?.password;
  if (!validCredentials(email, password)) {
    return fail(res, 400, 'Укажи корректный email и пароль от 6 до 128 символов.');
  }
  if (users().find({ email }).value()) {
    return fail(res, 409, 'Такой email уже зарегистрирован.');
  }

  return startSession(req, res, createAccount(email, password, 'user'));
});

app.post('/api/login', (req, res) => {
  const email = clean(req.body?.email).toLowerCase();
  const password = req.body?.password;
  const user = users().find({ email }).value();
  if (!user || typeof password !== 'string' || password.length > 128 ||
      !timingSafeEqual(scryptSync(password, user.salt, 64), Buffer.from(user.hash, 'hex'))) {
    return fail(res, 401, 'Неверный email или пароль.');
  }
  if (user.blocked === true) {
    return fail(res, 403, 'Аккаунт заблокирован администратором.');
  }
  return startSession(req, res, user);
});

app.get('/api/session', (req, res) => {
  return res.json(req.account ? accountView(req.account) : null);
});

app.post('/api/logout', (req, res) => {
  sessions.delete(req.sessionId);
  res.clearCookie('planner_session', cookieOptions);
  return res.sendStatus(204);
});

app.get('/api/admin/overview', requireRole('admin'), (req, res) => {
  const counts = new Map();
  for (const task of tasks().value()) {
    counts.set(task.ownerId, (counts.get(task.ownerId) ?? 0) + 1);
  }
  return res.json({
    users: users().value().map(user => ({
      ...accountView(user),
      id: user.id,
      blocked: user.blocked === true,
      taskCount: counts.get(user.id) ?? 0,
    })),
  });
});

app.patch('/api/admin/users/:id', requireRole('admin'), (req, res) => {
  const blocked = req.body?.blocked;
  if (typeof blocked !== 'boolean') return fail(res, 400, 'Укажи статус блокировки.');

  const record = users().find({ id: req.params.id });
  const user = record.value();
  if (!user) return fail(res, 404, 'Аккаунт не найден.');
  if (roleOf(user) === 'admin') {
    return fail(res, 403, 'Действие доступно для обычных пользователей.');
  }

  record.assign({ blocked }).write();
  if (blocked) {
    for (const [sessionId, userId] of sessions) {
      if (userId === user.id) sessions.delete(sessionId);
    }
  }
  return res.json({ id: user.id, blocked });
});

app.get('/api/tasks', requireRole('user'), (req, res) => {
  return res.json(tasks().filter({ ownerId: req.userId }).value());
});

function readTask(body, ownerId) {
  const title = clean(body?.title);
  const subject = clean(body?.subject);
  const due = clean(body?.due);
  const steps = body?.steps;
  if (!title || title.length > 100 || !subject || subject.length > 80 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due)) ||
      new Date(due).toISOString().slice(0, 10) !== due ||
      !Array.isArray(steps) || steps.length > 20 ||
      steps.some(step => !clean(step?.text) || clean(step.text).length > 100)) {
    return null;
  }

  return {
    ownerId, title, subject, due, done: body.done === true,
    steps: steps.map(step => ({ text: clean(step.text), done: step.done === true })),
  };
}

// JSON Server обрабатывает запросы к одной записи после проверки владельца.
app.use('/api/tasks', requireRole('user'));
app.use('/api', (req, res, next) => {
  const match = /^\/tasks(?:\/(\d+))?$/.exec(req.path);
  const method = req.method;
  if (!match || !(match[1] ? ['GET', 'PUT', 'DELETE'].includes(method) : method === 'POST')) {
    return fail(res, 404, 'Маршрут не найден.');
  }
  if (match[1] && !tasks().find({ id: Number(match[1]), ownerId: req.userId }).value()) {
    return fail(res, 404, 'Задание не найдено.');
  }
  if (method === 'POST' || method === 'PUT') {
    const task = readTask(req.body, req.userId);
    if (!task) return fail(res, 400, 'Проверь поля задания и этапы.');
    req.body = task;
  }
  req.url = req.path;
  next();
}, router);

if (hosted) {
  if (!existsSync(indexFile)) {
    throw new Error('Сборка Angular не найдена. Сначала выполни npm run build.');
  }
  app.use(jsonServer.defaults({ static: browserDir, logger: false, noCors: true }));
  app.get('*', (req, res, next) => {
    if (extname(req.path) || !req.accepts('html')) return next();
    res.sendFile(indexFile);
  });
}

app.use((err, req, res, next) => {
  console.error(err.message);
  return fail(res, err.status || 500, 'Сервер не смог обработать запрос.');
});

configureAdmin();
app.listen(port, host, () => console.log('HTTP server listening on ' + host + ':' + port));
