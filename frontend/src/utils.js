const brlFormatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = (value) => brlFormatter.format(Number(value) || 0);

export const formatDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

// O banco exige user_id em formato UUID. crypto.randomUUID só existe em contexto
// seguro (HTTPS/localhost), então há um gerador próprio para acesso por HTTP.
const uuidv4 = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
};

export const getUserId = () => {
  const key = 'shopflow_user_id';
  try {
    let id = localStorage.getItem(key);
    if (!id) {
      id = uuidv4();
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return uuidv4();
  }
};

export const STATUS = {
  CREATED: { label: 'Criado', tone: 'info' },
  PENDING_PAYMENT: { label: 'Aguardando pagamento', tone: 'warn' },
  PAID: { label: 'Pago', tone: 'ok' },
  PROCESSING: { label: 'Em processamento', tone: 'info' },
  CANCELLED: { label: 'Cancelado', tone: 'bad' },
};
