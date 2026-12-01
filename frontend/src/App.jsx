import React, { useCallback, useEffect, useMemo, useState } from 'react';
import api from './services/api';
import { PRODUCTS } from './data/products';
import { brl, formatDate, getUserId, STATUS } from './utils';
import './styles.css';

const userId = getUserId();

export default function App() {
  const [cart, setCart] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState(null);
  const [orders, setOrders] = useState([]);
  const [ordersState, setOrdersState] = useState('loading');

  const items = useMemo(
    () => PRODUCTS.filter((p) => cart[p.id]).map((p) => ({ ...p, quantity: cart[p.id] })),
    [cart]
  );
  const total = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const count = items.reduce((sum, i) => sum + i.quantity, 0);

  const loadOrders = useCallback(async () => {
    setOrdersState('loading');
    try {
      const res = await api.get('/orders');
      setOrders(Array.isArray(res.data) ? res.data.slice(0, 6) : []);
      setOrdersState('ready');
    } catch {
      setOrdersState('error');
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const add = (id) => setCart((c) => ({ ...c, [id]: (c[id] || 0) + 1 }));
  const change = (id, delta) =>
    setCart((c) => {
      const next = { ...c };
      const qty = (next[id] || 0) + delta;
      if (qty <= 0) delete next[id];
      else next[id] = qty;
      return next;
    });

  const checkout = async () => {
    setSubmitting(true);
    setNotice(null);
    try {
      const res = await api.post('/orders', {
        userId,
        totalAmount: Number(total.toFixed(2)),
        items: items.map((i) => ({
          productId: i.id,
          productName: i.name,
          unitPrice: i.price,
          quantity: i.quantity,
        })),
      });
      const code = String(res.data?.id || '').slice(0, 8);
      setNotice({ type: 'ok', text: `Pedido ${code ? `#${code} ` : ''}registrado com sucesso.` });
      setCart({});
      loadOrders();
    } catch (err) {
      const detail = err.response?.data?.error;
      setNotice({
        type: 'bad',
        text: detail
          ? `A API recusou o pedido: ${detail}`
          : 'Não foi possível falar com a API. Verifique a conexão e tente de novo.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__inner">
          <div>
            <h1 className="brand">ShopFlow</h1>
            <p className="tagline">E-commerce em microsserviços na nuvem</p>
          </div>
          <a className="cart-chip" href="#carrinho" aria-label={`Carrinho com ${count} itens`}>
            Carrinho <span className="cart-chip__count">{count}</span>
          </a>
        </div>
      </header>

      <main className="layout">
        <section aria-labelledby="catalogo">
          <h2 id="catalogo" className="section-title">Produtos</h2>
          <ul className="grid">
            {PRODUCTS.map((p) => (
              <li key={p.id} className="product">
                <div className="product__thumb" aria-hidden="true">{p.name.charAt(0)}</div>
                <p className="product__cat">{p.category}</p>
                <h3 className="product__name">{p.name}</h3>
                <p className="product__price">{brl(p.price)}</p>
                <button className="btn btn--outline" onClick={() => add(p.id)}>
                  Adicionar ao carrinho
                </button>
              </li>
            ))}
          </ul>
        </section>

        <aside className="side">
          <section id="carrinho" className="panel" aria-labelledby="carrinho-titulo">
            <h2 id="carrinho-titulo" className="section-title">Carrinho</h2>
            {items.length === 0 ? (
              <p className="muted">Seu carrinho está vazio. Escolha um produto ao lado.</p>
            ) : (
              <ul className="cart">
                {items.map((i) => (
                  <li key={i.id} className="cart__row">
                    <div className="cart__info">
                      <span className="cart__name">{i.name}</span>
                      <span className="muted">{brl(i.price)}</span>
                    </div>
                    <div className="qty">
                      <button className="qty__btn" onClick={() => change(i.id, -1)} aria-label={`Remover uma unidade de ${i.name}`}>−</button>
                      <span className="qty__value" aria-live="polite">{i.quantity}</span>
                      <button className="qty__btn" onClick={() => change(i.id, 1)} aria-label={`Adicionar uma unidade de ${i.name}`}>+</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="total">
              <span>Total</span>
              <strong>{brl(total)}</strong>
            </div>
            <button className="btn btn--primary" onClick={checkout} disabled={submitting || items.length === 0}>
              {submitting ? 'Enviando pedido…' : 'Finalizar pedido'}
            </button>
            {notice && (
              <p className={`notice notice--${notice.type}`} role={notice.type === 'bad' ? 'alert' : 'status'}>
                {notice.text}
              </p>
            )}
          </section>

          <section className="panel" aria-labelledby="pedidos-titulo">
            <div className="panel__head">
              <h2 id="pedidos-titulo" className="section-title">Pedidos recentes</h2>
              <button className="link" onClick={loadOrders} disabled={ordersState === 'loading'}>
                Atualizar
              </button>
            </div>
            {ordersState === 'loading' && <p className="muted">Carregando…</p>}
            {ordersState === 'error' && (
              <p className="notice notice--bad" role="alert">Não foi possível carregar os pedidos.</p>
            )}
            {ordersState === 'ready' && orders.length === 0 && <p className="muted">Nenhum pedido ainda.</p>}
            {ordersState === 'ready' && orders.length > 0 && (
              <ul className="orders">
                {orders.map((o) => {
                  const st = STATUS[o.status] || { label: o.status, tone: 'info' };
                  return (
                    <li key={o.id} className="orders__row">
                      <div>
                        <span className="orders__id">#{String(o.id).slice(0, 8)}</span>
                        <span className="muted"> · {formatDate(o.created_at)}</span>
                        <div className="orders__total">{brl(o.total_amount)}</div>
                      </div>
                      <span className={`badge badge--${st.tone}`}>{st.label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </main>

      <footer className="footer">ShopFlow · projeto de Arquiteturas de Computação em Nuvem · UniSenac</footer>
    </div>
  );
}
