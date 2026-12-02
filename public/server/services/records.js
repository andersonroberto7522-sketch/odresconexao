import { randomUUID } from 'node:crypto';
import { ApiError } from '../http.js';
import { parseRecord } from '../validators.js';

function toApi(row, canEdit) {
  return {
    id: row.id,
    store: row.store,
    seller: row.seller,
    customer: row.customer,
    phone: row.phone,
    callDate: row.call_date,
    callTime: row.call_time,
    outcome: row.outcome,
    appointmentDate: row.appointment_date,
    appointmentTime: row.appointment_time,
    purchased: row.purchased,
    saleValue: row.sale_value,
    notes: row.notes,
    canEdit,
  };
}

export function createRecordService({ db }) {
  const q = {
    all: db.prepare('SELECT * FROM records ORDER BY call_date DESC, call_time DESC, created_at DESC'),
    byStore: db.prepare(
      'SELECT * FROM records WHERE store = ? ORDER BY call_date DESC, call_time DESC, created_at DESC',
    ),
    byId: db.prepare('SELECT * FROM records WHERE id = ?'),
    store: db.prepare('SELECT name FROM stores WHERE name = ? AND active = 1'),
    insert: db.prepare(
      `INSERT INTO records (id, store, seller, customer, phone, call_date, call_time, outcome,
         appointment_date, appointment_time, purchased, sale_value, notes, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ),
    update: db.prepare(
      `UPDATE records SET store=?, seller=?, customer=?, phone=?, call_date=?, call_time=?, outcome=?,
         appointment_date=?, appointment_time=?, purchased=?, sale_value=?, notes=?, updated_at=? WHERE id=?`,
    ),
    remove: db.prepare('DELETE FROM records WHERE id = ?'),
  };

  /**
   * Regras de acesso (ajuste aqui se precisar mudar quem enxerga/edita o quê):
   *  - Supervisor: todas as lojas, edita tudo.
   *  - Gerente: registros da própria loja, edita tudo da loja.
   *  - Vendedor: vê a própria loja (mantém o ranking), edita só os próprios registros.
   */
  function canEdit(actor, row) {
    if (actor.role === 'Supervisor') return true;
    if (row.store !== actor.store) return false;
    if (actor.role === 'Gerente') return true;
    return row.created_by === actor.id || row.seller === actor.seller_name;
  }

  async function list(actor) {
    const rows = actor.role === 'Supervisor' ? await q.all.all() : await q.byStore.all(actor.store);
    return rows.map((row) => toApi(row, canEdit(actor, row)));
  }

  async function normalize(actor, input) {
    const data = parseRecord({
      ...input,
      seller: actor.role === 'Vendedor' ? actor.seller_name : input.seller,
    });
    let store;
    if (actor.role === 'Supervisor') {
      const row = await q.store.get(String(input.store ?? '').trim());
      if (!row) throw new ApiError(400, 'Selecione uma loja válida.', 'validation');
      store = row.name;
    } else {
      store = actor.store;
    }
    return { ...data, store };
  }

  async function getEditable(actor, id) {
    const row = await q.byId.get(String(id));
    if (!row || !canEdit(actor, row)) throw new ApiError(404, 'Registro não encontrado.', 'not_found');
    return row;
  }

  async function create(actor, input) {
    const d = await normalize(actor, input);
    const t = Date.now();
    const id = randomUUID();
    await q.insert.run(id, d.store, d.seller, d.customer, d.phone, d.callDate, d.callTime, d.outcome,
      d.appointmentDate, d.appointmentTime, d.purchased, d.saleValue, d.notes, actor.id, t, t);
    return { id };
  }

  async function update(actor, id, input) {
    await getEditable(actor, id);
    const d = await normalize(actor, input);
    await q.update.run(d.store, d.seller, d.customer, d.phone, d.callDate, d.callTime, d.outcome,
      d.appointmentDate, d.appointmentTime, d.purchased, d.saleValue, d.notes, Date.now(), String(id));
    return { id };
  }

  async function remove(actor, id) {
    await getEditable(actor, id);
    await q.remove.run(String(id));
    return { ok: true };
  }

  return { list, create, update, remove };
}
