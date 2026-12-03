import React, { useState } from 'react';
import api, { errorText } from '../services/api';
import { brl, maskCard, maskCep, maskCpf, maskExpiry, maskPhone } from '../utils';

const initial = {
  fullName: '', email: '', cpf: '', phone: '',
  zip: '', street: '', number: '', complement: '', district: '', city: '', state: '',
  method: 'PIX', cardNumber: '', holder: '', expiry: '', cvv: '', installments: 1,
};

export default function Checkout({ cart, onQty, onDone, onBack }) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lines = Object.values(cart);
  const total = lines.reduce((s, l) => s + l.product.price * l.quantity, 0);
  const set = (k, mask) => (e) => setF((x) => ({ ...x, [k]: mask ? mask(e.target.value) : e.target.value }));

  if (lines.length === 0) {
    return (
      <section className="panel center-panel">
        <h2 className="section-title">Seu carrinho está vazio</h2>
        <p className="muted">Escolha um produto na loja para continuar.</p>
        <button className="btn btn--primary btn--auto" onClick={onBack}>Voltar à loja</button>
      </section>
    );
  }

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const res = await api.post('/orders', {
        items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
        customer: { fullName: f.fullName, email: f.email, cpf: f.cpf, phone: f.phone },
        address: { zip: f.zip, street: f.street, number: f.number, complement: f.complement, district: f.district, city: f.city, state: f.state },
        payment: { method: f.method, cardNumber: f.cardNumber, holder: f.holder, expiry: f.expiry, cvv: f.cvv, installments: f.installments },
      });
      onDone(res.data);
    } catch (err) {
      setError(errorText(err));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally { setBusy(false); }
  };

  return (
    <form className="checkout" onSubmit={submit}>
      <div className="checkout__main">
        <h2 className="section-title">Finalizar compra</h2>
        {error && <p className="notice notice--bad" role="alert">{error}</p>}

        <fieldset className="panel">
          <legend>1. Seus dados</legend>
          <label className="field">Nome completo<input value={f.fullName} onChange={set('fullName')} autoComplete="name" required /></label>
          <div className="two">
            <label className="field">E-mail<input type="email" value={f.email} onChange={set('email')} autoComplete="email" required /></label>
            <label className="field">Telefone<input value={f.phone} onChange={set('phone', maskPhone)} inputMode="tel" placeholder="(51) 99999-0000" required /></label>
          </div>
          <label className="field">CPF<input value={f.cpf} onChange={set('cpf', maskCpf)} inputMode="numeric" placeholder="000.000.000-00" required /></label>
        </fieldset>

        <fieldset className="panel">
          <legend>2. Endereço de entrega</legend>
          <div className="two">
            <label className="field">CEP<input value={f.zip} onChange={set('zip', maskCep)} inputMode="numeric" placeholder="00000-000" required /></label>
            <label className="field">UF<input value={f.state} onChange={(e) => setF((x) => ({ ...x, state: e.target.value.toUpperCase().slice(0, 2) }))} maxLength={2} placeholder="RS" required /></label>
          </div>
          <label className="field">Rua<input value={f.street} onChange={set('street')} autoComplete="address-line1" required /></label>
          <div className="two">
            <label className="field">Número<input value={f.number} onChange={set('number')} required /></label>
            <label className="field">Complemento<input value={f.complement} onChange={set('complement')} /></label>
          </div>
          <div className="two">
            <label className="field">Bairro<input value={f.district} onChange={set('district')} required /></label>
            <label className="field">Cidade<input value={f.city} onChange={set('city')} required /></label>
          </div>
        </fieldset>

        <fieldset className="panel">
          <legend>3. Forma de pagamento</legend>
          <div className="methods" role="radiogroup" aria-label="Forma de pagamento">
            {[['PIX', 'PIX'], ['CARTAO', 'Cartão de crédito'], ['BOLETO', 'Boleto']].map(([id, label]) => (
              <label key={id} className={`method ${f.method === id ? 'is-active' : ''}`}>
                <input type="radio" name="method" value={id} checked={f.method === id} onChange={set('method')} /> {label}
              </label>
            ))}
          </div>
          {f.method === 'CARTAO' && (
            <>
              <label className="field">Número do cartão<input value={f.cardNumber} onChange={set('cardNumber', maskCard)} inputMode="numeric" autoComplete="cc-number" placeholder="4111 1111 1111 1111" required /></label>
              <label className="field">Nome impresso no cartão<input value={f.holder} onChange={set('holder')} autoComplete="cc-name" required /></label>
              <div className="three">
                <label className="field">Validade<input value={f.expiry} onChange={set('expiry', maskExpiry)} inputMode="numeric" placeholder="MM/AA" required /></label>
                <label className="field">CVV<input value={f.cvv} onChange={(e) => setF((x) => ({ ...x, cvv: e.target.value.replace(/\D/g, '').slice(0, 4) }))} inputMode="numeric" required /></label>
                <label className="field">Parcelas
                  <select value={f.installments} onChange={set('installments')}>
                    {[1, 2, 3, 4, 5, 6, 10, 12].map((n) => <option key={n} value={n}>{n}x de {brl(total / n)}</option>)}
                  </select>
                </label>
              </div>
              <p className="muted">Ambiente de demonstração: pagamento simulado. Use o cartão de teste 4111 1111 1111 1111 (qualquer validade futura e CVV). Apenas os 4 últimos dígitos são guardados.</p>
            </>
          )}
          {f.method === 'PIX' && <p className="muted">Pagamento simulado: o PIX é aprovado na hora e o pedido já sai como pago.</p>}
          {f.method === 'BOLETO' && <p className="muted">Pagamento simulado: o pedido fica como "Aguardando pagamento".</p>}
        </fieldset>
      </div>

      <aside className="checkout__side">
        <section className="panel">
          <h2 className="section-title">Resumo do pedido</h2>
          <ul className="cart">
            {lines.map(({ product, quantity }) => (
              <li key={product.id} className="cart__row">
                <div className="cart__info"><span className="cart__name">{product.name}</span><span className="muted">{brl(product.price)} · {product.sellerName}</span></div>
                <div className="qty">
                  <button type="button" className="qty__btn" onClick={() => onQty(product.id, -1)} aria-label={`Remover uma unidade de ${product.name}`}>−</button>
                  <span className="qty__value" aria-live="polite">{quantity}</span>
                  <button type="button" className="qty__btn" onClick={() => onQty(product.id, 1)} aria-label={`Adicionar uma unidade de ${product.name}`} disabled={quantity >= product.stock}>+</button>
                </div>
              </li>
            ))}
          </ul>
          <div className="total"><span>Total</span><strong>{brl(total)}</strong></div>
          <button className="btn btn--primary" disabled={busy}>{busy ? 'Processando…' : 'Confirmar compra'}</button>
          <button type="button" className="link" onClick={onBack}>Continuar comprando</button>
        </section>
      </aside>
    </form>
  );
}
