import React, { useEffect, useState } from 'react';
import api, { errorText } from '../services/api';
import { brl, formatDateTime, STATUS } from '../utils';

export function OrderList({ orders, onOpen, onCancel, showBuyer }) {
  if (!orders.length) return <p className="muted">Nenhum pedido ainda.</p>;
  return (
    <table className="table">
      <thead><tr><th>Recibo</th><th>Data</th>{showBuyer && <th>Cliente</th>}<th className="num">Total</th><th>Status</th><th /></tr></thead>
      <tbody>
        {orders.map((o) => {
          const st = STATUS[o.status] || { label: o.status, tone: 'info' };
          return (
            <tr key={o.id}>
              <td><code>{o.receiptNo || o.id.slice(0, 8)}</code></td><td>{formatDateTime(o.createdAt)}</td>
              {showBuyer && <td>{o.buyerName || o.buyerUsername || '—'}<br /><span className="muted">{o.buyerUsername}</span></td>}
              <td className="num">{brl(o.totalAmount)}</td>
              <td><span className={`badge badge--${st.tone}`}>{st.label}</span></td>
              <td className="actions">
                <button className="link" onClick={() => onOpen(o.id)}>Ver recibo</button>
                {onCancel && o.status !== 'CANCELLED' && <button className="link link--bad" onClick={() => onCancel(o)}>Cancelar</button>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function useOrders() {
  const [orders, setOrders] = useState([]);
  const [state, setState] = useState('loading');
  const [error, setError] = useState('');
  const load = () => {
    setState('loading');
    api.get('/orders').then((r) => { setOrders(r.data); setState('ready'); }).catch((e) => { setError(errorText(e)); setState('error'); });
  };
  useEffect(load, []);
  return { orders, state, error, reload: load };
}

export const openReceipt = (onOpen, setError) => async (id) => {
  try { onOpen((await api.get(`/orders/${id}`)).data); } catch (e) { setError(errorText(e)); }
};

export default function MyOrders({ onOpen }) {
  const { orders, state, error, reload } = useOrders();
  const [err2, setErr2] = useState('');
  return (
    <section className="panel">
      <div className="toolbar"><h2 className="section-title">Meus pedidos</h2><button className="link" onClick={reload}>Atualizar</button></div>
      {state === 'loading' && <p className="muted">Carregando…</p>}
      {(state === 'error' || err2) && <p className="notice notice--bad" role="alert">{error || err2}</p>}
      {state === 'ready' && <OrderList orders={orders} onOpen={openReceipt(onOpen, setErr2)} />}
    </section>
  );
}
