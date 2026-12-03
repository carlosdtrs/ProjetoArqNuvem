import React, { useEffect, useState } from 'react';
import api, { errorText } from '../services/api';
import { brl, ROLE_LABEL } from '../utils';
import { OrderList, openReceipt, useOrders } from './MyOrders';
import { ListingTable, useListings } from './Seller';

function Summary() {
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const load = () => api.get('/admin/stats').then((r) => setS(r.data)).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);
  return (
    <section className="panel">
      <div className="toolbar"><h2 className="section-title">Resumo da loja</h2><span className="muted">atualiza a cada 5 s</span></div>
      {error && <p className="notice notice--bad" role="alert">{error}</p>}
      {s && (
        <div className="stats">
          <div className="stat"><span className="stat__n">{s.orders}</span><span className="muted">pedidos</span></div>
          <div className="stat"><span className="stat__n">{brl(s.revenue)}</span><span className="muted">vendido</span></div>
          <div className="stat"><span className="stat__n">{s.clients}</span><span className="muted">clientes ativos</span></div>
          <div className="stat"><span className="stat__n">{s.listings}</span><span className="muted">anúncios ativos</span></div>
          <div className="stat"><span className="stat__n stat__n--pod">{s.servedBy}</span><span className="muted">pod que respondeu</span></div>
        </div>
      )}
    </section>
  );
}

function Users() {
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const load = () => api.get('/admin/users').then((r) => setUsers(r.data)).catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, []);
  const toggle = async (u) => {
    setError('');
    try { await api.patch(`/admin/users/${u.id}`, { active: !u.active }); load(); } catch (e) { setError(errorText(e)); }
  };
  return (
    <section className="panel">
      <div className="toolbar"><h2 className="section-title">Usuários</h2><button className="link" onClick={load}>Atualizar</button></div>
      {error && <p className="notice notice--bad" role="alert">{error}</p>}
      <table className="table">
        <thead><tr><th>Usuário</th><th>Perfil</th><th className="num">Pedidos</th><th className="num">Anúncios</th><th>Situação</th><th /></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className={u.active ? '' : 'is-off'}>
              <td><strong>{u.username}</strong><br /><span className="muted">{u.name}</span></td><td>{ROLE_LABEL[u.role]}</td>
              <td className="num">{u.orders}</td><td className="num">{u.listings}</td>
              <td><span className={`badge badge--${u.active ? 'ok' : 'bad'}`}>{u.active ? 'Ativo' : 'Bloqueado'}</span></td>
              <td className="actions">{u.role !== 'supervisor' && <button className={`link ${u.active ? 'link--bad' : ''}`} onClick={() => toggle(u)}>{u.active ? 'Bloquear' : 'Desbloquear'}</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function AllOrders({ onOpen }) {
  const { orders, state, reload } = useOrders();
  const [error, setError] = useState('');
  const cancel = async (o) => {
    if (!window.confirm(`Cancelar o pedido ${o.receiptNo}? O estoque será devolvido.`)) return;
    try { await api.post(`/admin/orders/${o.id}/cancel`); reload(); } catch (e) { setError(errorText(e)); }
  };
  return (
    <section className="panel">
      <div className="toolbar"><h2 className="section-title">Pedidos de todos os clientes</h2><button className="link" onClick={reload}>Atualizar</button></div>
      {error && <p className="notice notice--bad" role="alert">{error}</p>}
      {state === 'loading' ? <p className="muted">Carregando…</p> : <OrderList orders={orders} onOpen={openReceipt(onOpen, setError)} onCancel={cancel} showBuyer />}
    </section>
  );
}

function AllListings() {
  const { items, error, toggle } = useListings();
  return (
    <section className="panel">
      <h2 className="section-title">Anúncios de todos os vendedores</h2>
      {error && <p className="notice notice--bad" role="alert">{error}</p>}
      <ListingTable items={items} onToggle={toggle} showSeller />
    </section>
  );
}

export default function Supervisor({ tab, onOpen }) {
  if (tab === 'usuarios') return <Users />;
  if (tab === 'pedidos-todos') return <AllOrders onOpen={onOpen} />;
  if (tab === 'anuncios-todos') return <AllListings />;
  return <Summary />;
}
