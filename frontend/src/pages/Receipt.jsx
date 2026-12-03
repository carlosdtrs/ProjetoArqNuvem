import React from 'react';
import { brl, formatDateTime, PAYMENT_LABEL, STATUS } from '../utils';

export default function Receipt({ receipt: r, onClose }) {
  const st = STATUS[r.status] || { label: r.status, tone: 'info' };
  return (
    <section className="receipt panel" aria-labelledby="recibo-titulo">
      <div className="receipt__head">
        <div>
          <p className="eyebrow">{r.status === 'CANCELLED' ? 'Pedido cancelado' : 'Compra concluída'}</p>
          <h2 id="recibo-titulo" className="section-title">Recibo {r.receiptNo}</h2>
          <p className="muted">{formatDateTime(r.createdAt)}</p>
        </div>
        <span className={`badge badge--${st.tone}`}>{st.label}</span>
      </div>

      <table className="table">
        <thead><tr><th>Produto</th><th>Vendedor</th><th className="num">Qtd.</th><th className="num">Unitário</th><th className="num">Subtotal</th></tr></thead>
        <tbody>
          {r.items.map((i) => (
            <tr key={i.productId}><td>{i.name}</td><td>{i.sellerName || '—'}</td><td className="num">{i.quantity}</td><td className="num">{brl(i.unitPrice)}</td><td className="num">{brl(i.unitPrice * i.quantity)}</td></tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={4}>Total</td><td className="num"><strong>{brl(r.totalAmount)}</strong></td></tr></tfoot>
      </table>

      <div className="receipt__cols">
        <div><h3>Cliente</h3><p>{r.customer.name}</p><p className="muted">{r.customer.email}<br />{r.customer.phone} · CPF {r.customer.cpf}</p></div>
        <div><h3>Entrega</h3><p>{r.address.street}, {r.address.number}{r.address.complement ? ` — ${r.address.complement}` : ''}</p><p className="muted">{r.address.district} · {r.address.city}/{r.address.state}<br />CEP {r.address.zip}</p></div>
        <div><h3>Pagamento</h3><p>{PAYMENT_LABEL[r.payment.method] || r.payment.method}{r.payment.last4 ? ` final ${r.payment.last4}` : ''}</p>{r.payment.method === 'CARTAO' && <p className="muted">{r.payment.installments}x de {brl(r.totalAmount / r.payment.installments)}</p>}</div>
      </div>

      <p className="receipt__pod">Pedido processado pelo pod <strong>{r.servedBy}</strong> · Evento publicado na fila SQS e consumido pela função Lambda.</p>

      <div className="receipt__actions">
        <button className="btn btn--outline btn--auto" onClick={() => window.print()}>Imprimir</button>
        <button className="btn btn--primary btn--auto" onClick={onClose}>Fechar</button>
      </div>
    </section>
  );
}
