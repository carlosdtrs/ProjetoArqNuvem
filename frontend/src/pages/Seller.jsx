import React, { useEffect, useState } from 'react';
import api, { errorText } from '../services/api';
import { brl, formatDateTime } from '../utils';
import { OrderList, openReceipt, useOrders } from './MyOrders';

const empty = { name: '', description: '', category: '', price: '', stock: '' };

export function ListingForm({ initial = empty, onSaved, onCancel, editingId }) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    const body = { ...f, price: Number(String(f.price).replace(',', '.')), stock: Number(f.stock) };
    try {
      const res = editingId ? await api.put(`/products/${editingId}`, body) : await api.post('/products', body);
      onSaved(res.data); if (!editingId) setF(empty);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  return (
    <form className="panel" onSubmit={submit}>
      <h2 className="section-title">{editingId ? 'Editar anúncio' : 'Criar anúncio'}</h2>
      {error && <p className="notice notice--bad" role="alert">{error}</p>}
      <label className="field">Nome do produto<input value={f.name} onChange={set('name')} maxLength={120} required /></label>
      <label className="field">Descrição<textarea value={f.description} onChange={set('description')} rows={3} maxLength={1000} /></label>
      <div className="three">
        <label className="field">Categoria<input value={f.category} onChange={set('category')} placeholder="ex.: Prêmios" /></label>
        <label className="field">Preço (R$)<input value={f.price} onChange={set('price')} inputMode="decimal" required /></label>
        <label className="field">Estoque<input value={f.stock} onChange={set('stock')} inputMode="numeric" required /></label>
      </div>
      <div className="form-actions">
        <button className="btn btn--primary btn--auto" disabled={busy}>{busy ? 'Salvando…' : editingId ? 'Salvar alterações' : 'Publicar anúncio'}</button>
        {onCancel && <button type="button" className="btn btn--outline btn--auto" onClick={onCancel}>Cancelar</button>}
      </div>
    </form>
  );
}

export function ListingTable({ items, onEdit, onToggle, showSeller }) {
  if (!items.length) return <p className="muted">Nenhum anúncio.</p>;
  return (
    <table className="table">
      <thead><tr><th>Produto</th>{showSeller && <th>Vendedor</th>}<th>Categoria</th><th className="num">Preço</th><th className="num">Estoque</th><th>Situação</th><th /></tr></thead>
      <tbody>
        {items.map((p) => (
          <tr key={p.id} className={p.active ? '' : 'is-off'}>
            <td><strong>{p.name}</strong><br /><span className="muted">{formatDateTime(p.createdAt)}</span></td>
            {showSeller && <td>{p.sellerName}</td>}
            <td>{p.category}</td><td className="num">{brl(p.price)}</td><td className="num">{p.stock}</td>
            <td><span className={`badge badge--${p.active ? 'ok' : 'bad'}`}>{p.active ? 'Ativo' : 'Desativado'}</span></td>
            <td className="actions">
              {onEdit && <button className="link" onClick={() => onEdit(p)}>Editar</button>}
              <button className={`link ${p.active ? 'link--bad' : ''}`} onClick={() => onToggle(p)}>{p.active ? 'Desativar' : 'Reativar'}</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function useListings() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const load = () => api.get('/products/mine').then((r) => setItems(r.data)).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, []);
  const toggle = async (p) => {
    try {
      if (p.active) await api.delete(`/products/${p.id}`); else await api.put(`/products/${p.id}`, { active: true });
      load();
    } catch (e) { setError(errorText(e)); }
  };
  return { items, error, reload: load, toggle };
}

export default function Seller({ tab, onOpen }) {
  const { items, error, reload, toggle } = useListings();
  const { orders, state, reload: reloadOrders } = useOrders();
  const [editing, setEditing] = useState(null);
  const [saved, setSaved] = useState('');
  const [err2, setErr2] = useState('');

  if (tab === 'vendas') {
    return (
      <section className="panel">
        <div className="toolbar"><h2 className="section-title">Vendas dos meus produtos</h2><button className="link" onClick={reloadOrders}>Atualizar</button></div>
        {err2 && <p className="notice notice--bad" role="alert">{err2}</p>}
        {state === 'loading' ? <p className="muted">Carregando…</p> : <OrderList orders={orders} onOpen={openReceipt(onOpen, setErr2)} showBuyer />}
      </section>
    );
  }
  return (
    <div className="stack">
      {editing ? (
        <ListingForm editingId={editing.id} initial={{ name: editing.name, description: editing.description, category: editing.category, price: String(editing.price), stock: String(editing.stock) }}
          onSaved={() => { setEditing(null); setSaved('Anúncio atualizado.'); reload(); }} onCancel={() => setEditing(null)} />
      ) : (
        <ListingForm onSaved={(p) => { setSaved(`Anúncio "${p.name}" publicado. Já aparece na loja para os clientes.`); reload(); }} />
      )}
      {saved && <p className="notice notice--ok" role="status">{saved}</p>}
      <section className="panel">
        <h2 className="section-title">Meus anúncios</h2>
        {error && <p className="notice notice--bad" role="alert">{error}</p>}
        <ListingTable items={items} onEdit={setEditing} onToggle={toggle} />
      </section>
    </div>
  );
}
