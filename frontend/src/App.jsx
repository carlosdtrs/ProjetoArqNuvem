import React, { useCallback, useEffect, useState } from 'react';
import api, { getLastPod, onPod } from './services/api';
import { ROLE_LABEL } from './utils';
import Login from './pages/Login';
import Shop from './pages/Shop';
import Checkout from './pages/Checkout';
import Receipt from './pages/Receipt';
import MyOrders from './pages/MyOrders';
import Seller from './pages/Seller';
import Supervisor from './pages/Supervisor';
import './styles.css';

const loadCart = (uid) => { try { return JSON.parse(localStorage.getItem(`cart:${uid}`)) || {}; } catch { return {}; } };

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(!!sessionStorage.getItem('token'));
  const [view, setView] = useState('loja');
  const [cart, setCart] = useState({}); // { productId: { product, quantity } }
  const [receipt, setReceipt] = useState(null);
  const [pod, setPod] = useState(getLastPod());

  useEffect(() => onPod(setPod), []);

  const logout = useCallback(() => {
    sessionStorage.removeItem('token');
    setUser(null); setCart({}); setReceipt(null); setView('loja');
  }, []);

  useEffect(() => {
    window.addEventListener('shopflow:logout', logout);
    return () => window.removeEventListener('shopflow:logout', logout);
  }, [logout]);

  useEffect(() => {
    if (!sessionStorage.getItem('token')) return;
    api.get('/auth/me').then((r) => enter(r.data.user)).catch(() => {}).finally(() => setBooting(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cada pod é identificado por uma chamada leve a cada 5 s: ao derrubar um pod, o painel mostra a troca.
  useEffect(() => {
    const t = setInterval(() => api.get('/info').catch(() => {}), 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => { if (user?.role === 'cliente') localStorage.setItem(`cart:${user.id}`, JSON.stringify(cart)); }, [cart, user]);

  function enter(u) {
    setUser(u);
    setCart(u.role === 'cliente' ? loadCart(u.id) : {});
    setView(u.role === 'vendedor' ? 'anuncios' : u.role === 'supervisor' ? 'resumo' : 'loja');
  }

  const count = Object.values(cart).reduce((s, i) => s + i.quantity, 0);
  const addToCart = (product) => setCart((c) => ({ ...c, [product.id]: { product, quantity: Math.min((c[product.id]?.quantity || 0) + 1, product.stock) } }));
  const changeQty = (id, delta) => setCart((c) => {
    const cur = c[id]; if (!cur) return c;
    const q = cur.quantity + delta;
    const next = { ...c };
    if (q <= 0) delete next[id]; else next[id] = { ...cur, quantity: Math.min(q, cur.product.stock) };
    return next;
  });

  if (booting) return <div className="center muted">Carregando…</div>;
  if (!user) return <><Login onLogin={enter} /><Footer pod={pod} /></>;

  const nav = user.role === 'cliente'
    ? [['loja', 'Loja'], ['pedidos', 'Meus pedidos']]
    : user.role === 'vendedor'
      ? [['anuncios', 'Meus anúncios'], ['vendas', 'Vendas']]
      : [['resumo', 'Resumo'], ['usuarios', 'Usuários'], ['pedidos-todos', 'Pedidos'], ['anuncios-todos', 'Anúncios']];

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__inner">
          <div><h1 className="brand">ShopFlow</h1><p className="tagline">E-commerce em microsserviços na nuvem</p></div>
          <nav className="nav" aria-label="Principal">
            {nav.map(([id, label]) => (
              <button key={id} className={`nav__btn ${view === id ? 'is-active' : ''}`} onClick={() => { setReceipt(null); setView(id); }}>{label}</button>
            ))}
            {user.role === 'cliente' && (
              <button className={`cart-chip ${view === 'carrinho' ? 'is-active' : ''}`} onClick={() => { setReceipt(null); setView('carrinho'); }} aria-label={`Carrinho com ${count} itens`}>
                Carrinho <span className="cart-chip__count">{count}</span>
              </button>
            )}
          </nav>
          <div className="who">
            <span className="who__name">{user.name}</span>
            <span className={`badge badge--role-${user.role}`}>{ROLE_LABEL[user.role]}</span>
            <button className="link link--light" onClick={logout}>Sair</button>
          </div>
        </div>
      </header>

      <main className="main">
        {receipt ? (
          <Receipt receipt={receipt} onClose={() => { setReceipt(null); setView(user.role === 'cliente' ? 'loja' : view); }} />
        ) : (
          <>
            {user.role === 'cliente' && view === 'loja' && <Shop cart={cart} onAdd={addToCart} onGoCart={() => setView('carrinho')} />}
            {user.role === 'cliente' && view === 'carrinho' && (
              <Checkout cart={cart} user={user} onQty={changeQty}
                onDone={(rc) => { setCart({}); setReceipt(rc); }} onBack={() => setView('loja')} />
            )}
            {user.role === 'cliente' && view === 'pedidos' && <MyOrders onOpen={setReceipt} />}
            {user.role === 'vendedor' && (view === 'anuncios' || view === 'vendas') && <Seller tab={view} onOpen={setReceipt} />}
            {user.role === 'supervisor' && <Supervisor tab={view} onOpen={setReceipt} />}
          </>
        )}
      </main>
      <Footer pod={pod} />
    </div>
  );
}

function Footer({ pod }) {
  return (
    <footer className="footer">
      <span>ShopFlow · Arquiteturas de Computação em Nuvem · UniSenac</span>
      {pod && <span className="pod" title="Pod do Kubernetes que respondeu à última requisição">Atendido por: <strong>{pod}</strong></span>}
    </footer>
  );
}
