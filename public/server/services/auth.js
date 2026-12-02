import { ApiError } from '../http.js';
import {
  fakeVerify,
  hashCpf,
  hashPassword,
  hashToken,
  newSessionToken,
  safeEqual,
  verifyPassword,
} from '../security.js';
import { parseCpf, parsePassword } from '../validators.js';

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const TOUCH_EVERY_MS = 10 * 60 * 1000;
const WINDOW_15_MIN = 15 * 60 * 1000;
const WINDOW_1_H = 60 * 60 * 1000;

export function toProfile(user) {
  return {
    username: user.username,
    role: user.role,
    store: user.store || '',
    seller: user.seller_name,
    active: user.status === 'ativo',
  };
}

export function createAuthService({ db, config, limiter }) {
  const q = {
    byName: db.prepare('SELECT * FROM users WHERE username = ?'),
    byId: db.prepare('SELECT * FROM users WHERE id = ?'),
    fail: db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?'),
    clearFails: db.prepare('UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?'),
    insertSession: db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, last_seen, expires_at, user_agent) VALUES (?,?,?,?,?,?)',
    ),
    session: db.prepare(
      `SELECT s.token_hash, s.last_seen, u.* FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`,
    ),
    touch: db.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?'),
    delSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    delUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    delOtherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?'),
    purge: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    setPassword: db.prepare(
      'UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = 0, updated_at = ? WHERE id = ?',
    ),
  };

  function enforce(result, message) {
    if (!result.allowed) {
      throw new ApiError(429, message, 'rate_limited', { retryAfter: result.retryAfter });
    }
  }

  async function createSession(user, userAgent) {
    const token = newSessionToken();
    const now = Date.now();
    await q.insertSession.run(hashToken(token), user.id, now, now, now + config.sessionTtlMs, String(userAgent || '').slice(0, 200));
    return token;
  }

  async function login({ username, password, ip, userAgent }) {
    const name = String(username ?? '').trim();
    const pass = String(password ?? '');
    enforce(limiter.hit(`login:ip:${ip}`, 40, WINDOW_15_MIN), 'Muitas tentativas. Aguarde alguns minutos.');
    enforce(
      limiter.hit(`login:user:${ip}:${name.toLowerCase()}`, 10, WINDOW_15_MIN),
      'Muitas tentativas. Aguarde alguns minutos.',
    );

    const invalid = new ApiError(401, 'Login ou senha inválidos.', 'invalid_credentials');
    if (!name || !pass || pass.length > 128) throw invalid;

    const user = await q.byName.get(name);
    if (!user) {
      await fakeVerify(pass);
      throw invalid;
    }

    const now = Date.now();
    if (user.locked_until > now) {
      const minutes = Math.ceil((user.locked_until - now) / 60000);
      throw new ApiError(429, `Conta bloqueada por excesso de tentativas. Tente novamente em ${minutes} min.`, 'locked');
    }

    if (!(await verifyPassword(pass, user.password_hash))) {
      const fails = user.failed_attempts + 1;
      if (fails >= MAX_FAILS) await q.fail.run(0, now + LOCK_MS, now, user.id);
      else await q.fail.run(fails, 0, now, user.id);
      throw invalid;
    }

    if (user.status === 'pendente') {
      throw new ApiError(403, 'Seu cadastro ainda aguarda aprovação de um gerente ou supervisor.', 'pending');
    }
    if (user.status !== 'ativo') {
      throw new ApiError(403, 'Sua conta está inativa. Procure seu gerente ou supervisor.', 'inactive');
    }

    await q.clearFails.run(user.id);
    limiter.reset(`login:user:${ip}:${name.toLowerCase()}`);
    const token = await createSession(user, userAgent);
    return { token, user };
  }

  /** Valida o cookie de sessão e devolve o usuário (ou null). Renova a sessão de tempos em tempos. */
  async function authenticate(token) {
    if (!token) return null;
    const now = Date.now();
    const hash = hashToken(token);
    const row = await q.session.get(hash, now);
    if (!row) return null;
    if (row.status !== 'ativo') {
      await q.delSession.run(hash);
      return null;
    }
    if (now - row.last_seen > TOUCH_EVERY_MS) await q.touch.run(now, now + config.sessionTtlMs, hash);
    return { user: row, tokenHash: hash };
  }

  async function logout(token) {
    if (token) await q.delSession.run(hashToken(token));
  }

  const revokeSessions = (userId, exceptHash) =>
    exceptHash ? q.delOtherSessions.run(userId, exceptHash) : q.delUserSessions.run(userId);

  async function resetPasswordWithCpf({ username, cpf, password, ip }) {
    if (!config.allowCpfReset) {
      throw new ApiError(403, 'Redefinição por CPF desativada. Procure seu gerente ou supervisor.', 'disabled');
    }
    const name = String(username ?? '').trim();
    enforce(limiter.hit(`reset:ip:${ip}`, 10, WINDOW_1_H), 'Muitas tentativas. Tente novamente mais tarde.');
    enforce(limiter.hit(`reset:user:${name.toLowerCase()}`, 5, WINDOW_1_H), 'Muitas tentativas. Tente novamente mais tarde.');

    const newPassword = parsePassword(password);
    const invalid = new ApiError(400, 'Login ou CPF não conferem.', 'invalid_credentials');

    let cpfDigits;
    try {
      cpfDigits = parseCpf(cpf);
    } catch {
      throw invalid;
    }

    const user = name ? await q.byName.get(name) : null;
    const expected = hashCpf(cpfDigits, config.secret);
    if (!user || !user.cpf_hash || !safeEqual(user.cpf_hash, expected)) throw invalid;

    await q.setPassword.run(await hashPassword(newPassword), Date.now(), user.id);
    await q.delUserSessions.run(user.id);
    return { message: 'Senha redefinida com sucesso. Entre com a nova senha.' };
  }

  const purgeExpired = () => q.purge.run(Date.now());

  return { login, authenticate, logout, revokeSessions, resetPasswordWithCpf, purgeExpired };
}
