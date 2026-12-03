import React, { useEffect, useState } from 'react';
import api, { errorText } from '../services/api';
import { brl } from '../utils';

export default function Shop({ cart, onAdd, onGoCart }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [state, setState] = useState('loading');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setState('loading');
    const t = setTimeout(() => {
      api.get('/products', { params: { q } })
        .then((r) => { if (alive) { setItems(r.data); setState('ready'); } })
        .catch((e) => { if (alive) { setError(errorText(e)); setState('error'); } });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q, tick]);

  const inCart = (id) => cart[id]?.quantity || 0;
  const isNew = (p) => Date.now() - new Date(p.createdAt).getTime() < 15 * 60 * 1000;

  return (
    <section aria-labelledby="catalogo">
      <div className="toolbar">
        <h2 id="catalogo" className="section-title">Produtos</h2>
        <input className="search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar produto, categoria ou descrição…" aria-label="Buscar produtos" />
        <button className="link" onClick={() => setTick((n) => n + 1)}>Atualizar</button>
      </div>
      {state === 'loading' && <p className="muted">Carregando…</p>}
      {state === 'error' && <p className="notice notice--bad" role="alert">{error}</p>}
      {state === 'ready' && items.length === 0 && <p className="muted">Nenhum produto encontrado{q ? ` para "${q}"` : ''}.</p>}
      <ul className="grid">
        {items.map((p) => (
          <li key={p.id} className="product">
            <div className="product__thumb" aria-hidden="true">{p.name.charAt(0)}</div>
            <p className="product__cat">{p.category}{isNew(p) && <span className="badge badge--ok badge--new">Novo</span>}</p>
            <h3 className="product__name">{p.name}</h3>
            {p.description && <p className="product__desc">{p.description}</p>}
            <p className="muted">Vendido por {p.sellerName || '—'} · {p.stock > 0 ? `${p.stock} em estoque` : 'esgotado'}</p>
            <p className="product__price">{brl(p.price)}</p>
            <button className="btn btn--outline" disabled={p.stock <= inCart(p.id)} onClick={() => onAdd(p)}>
              {p.stock <= 0 ? 'Esgotado' : inCart(p.id) ? `No carrinho (${inCart(p.id)}) · adicionar` : 'Adicionar ao carrinho'}
            </button>
          </li>
        ))}
      </ul>
      {Object.keys(cart).length > 0 && <div className="sticky-cart"><button className="btn btn--primary" onClick={onGoCart}>Ir para o carrinho e finalizar</button></div>}
    </section>
  );
}
