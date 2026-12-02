export class ApiError extends Error {
  constructor(status, message, code = 'error', extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

function asObject(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new ApiError(400, 'Corpo da requisição inválido.', 'bad_json');
  }
  return data;
}

export async function readJson(req, limit = 64 * 1024) {
  // Na Vercel o corpo pode já vir lido/interpretado em req.body (o stream fica vazio).
  let pre;
  try {
    pre = req.body;
  } catch {
    throw new ApiError(400, 'Corpo da requisição inválido.', 'bad_json');
  }
  if (pre !== undefined && pre !== null && pre !== '') {
    if (Buffer.isBuffer(pre) || typeof pre === 'string') {
      if (Buffer.byteLength(pre) > limit) throw new ApiError(413, 'Requisição grande demais.', 'too_large');
      try {
        return asObject(JSON.parse(String(pre)));
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(400, 'Corpo da requisição inválido.', 'bad_json');
      }
    }
    return asObject(pre);
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new ApiError(413, 'Requisição grande demais.', 'too_large');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new ApiError(400, 'Corpo da requisição inválido.', 'bad_json');
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function serializeCookie(name, value, { maxAgeMs, secure, httpOnly = true, sameSite = 'Lax' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (maxAgeMs !== undefined) parts.push(`Max-Age=${Math.floor(maxAgeMs / 1000)}`);
  return parts.join('; ');
}
