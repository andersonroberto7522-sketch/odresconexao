import { ApiError } from './http.js';

const bad = (message) => new ApiError(400, message, 'validation');

export const ROLES = ['Supervisor', 'Gerente', 'Vendedor'];
export const OUTCOMES = [
  'Sem resposta',
  'Não interessado',
  'Retornar contato',
  'Agendamento realizado',
  'Venda realizada',
];

export const onlyDigits = (value) => String(value ?? '').replace(/\D/g, '');

export function isValidCpf(value) {
  const d = onlyDigits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (const t of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < t; i++) sum += Number(d[i]) * (t + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(d[t])) return false;
  }
  return true;
}

const text = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function parseName(value) {
  const name = text(value);
  if (name.length < 2 || name.length > 80) throw bad('Informe o nome (2 a 80 caracteres).');
  return name;
}

export function parseUsername(value) {
  const username = String(value ?? '').trim();
  if (!/^[A-Za-z0-9._@-]{3,40}$/.test(username)) {
    throw bad('O login deve ter de 3 a 40 caracteres: letras, números, ponto, hífen, sublinhado ou @.');
  }
  return username;
}

export function parsePassword(value) {
  const password = String(value ?? '');
  if (password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw bad('A senha deve ter de 8 a 128 caracteres, com pelo menos uma letra e um número.');
  }
  return password;
}

/** Retorna os 11 dígitos. Se `required` for falso, aceita vazio e devolve ''. */
export function parseCpf(value, required = true) {
  const raw = String(value ?? '').trim();
  if (!raw && !required) return '';
  if (!isValidCpf(raw)) throw bad('CPF inválido.');
  return onlyDigits(raw);
}

const isDate = (s) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export function parseRecord(input) {
  const customer = text(input.customer);
  const seller = text(input.seller);
  const phone = String(input.phone ?? '').trim();
  const callDate = String(input.callDate ?? '').trim();
  const callTime = String(input.callTime ?? '').trim();
  const appointmentDate = String(input.appointmentDate ?? '').trim();
  const appointmentTime = String(input.appointmentTime ?? '').trim();
  const outcome = String(input.outcome ?? 'Sem resposta');
  const purchased = String(input.purchased ?? 'Não');
  const notes = String(input.notes ?? '').trim();
  const saleValue = Math.round(Number(input.saleValue || 0) * 100) / 100;

  if (!customer || customer.length > 120) throw bad('Informe o nome do cliente (até 120 caracteres).');
  if (!seller || seller.length > 80) throw bad('Informe o vendedor.');
  if (!/^[\d\s()+-]{8,20}$/.test(phone) || onlyDigits(phone).length < 8) throw bad('Telefone inválido.');
  if (!isDate(callDate)) throw bad('Data da ligação inválida.');
  if (callTime && !isTime(callTime)) throw bad('Horário da ligação inválido.');
  if (appointmentDate && !isDate(appointmentDate)) throw bad('Data do agendamento inválida.');
  if (appointmentTime && !isTime(appointmentTime)) throw bad('Horário do agendamento inválido.');
  if (!OUTCOMES.includes(outcome)) throw bad('Processo do cliente inválido.');
  if (!['Sim', 'Não'].includes(purchased)) throw bad('Valor inválido em "Comprou?".');
  if (!Number.isFinite(saleValue) || saleValue < 0 || saleValue > 10_000_000) throw bad('Valor da venda inválido.');
  if (notes.length > 2000) throw bad('Observações muito longas (máximo 2000 caracteres).');

  return {
    customer,
    seller,
    phone,
    callDate,
    callTime,
    appointmentDate,
    appointmentTime,
    outcome,
    purchased,
    saleValue,
    notes,
  };
}
