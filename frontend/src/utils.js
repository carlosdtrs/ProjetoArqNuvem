const brlFormatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = (value) => brlFormatter.format(Number(value) || 0);

export const formatDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

export const STATUS = {
  CREATED: { label: 'Criado', tone: 'info' },
  PENDING_PAYMENT: { label: 'Aguardando pagamento', tone: 'warn' },
  PAID: { label: 'Pago', tone: 'ok' },
  PROCESSING: { label: 'Em processamento', tone: 'info' },
  CANCELLED: { label: 'Cancelado', tone: 'bad' },
};

export const ROLE_LABEL = { cliente: 'Cliente', vendedor: 'Vendedor', supervisor: 'Supervisor' };
export const PAYMENT_LABEL = { CARTAO: 'Cartão de crédito', PIX: 'PIX', BOLETO: 'Boleto' };
export const formatDateTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
};
export const onlyDigits = (s) => String(s || '').replace(/\D/g, '');
export const maskCpf = (s) => { const d = onlyDigits(s).slice(0, 11); return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'); };
export const maskPhone = (s) => { const d = onlyDigits(s).slice(0, 11); return d.length > 10 ? d.replace(/(\d{2})(\d{5})(\d{0,4})/, '($1) $2-$3') : d.replace(/(\d{2})(\d{4})(\d{0,4})/, '($1) $2-$3'); };
export const maskCep = (s) => onlyDigits(s).slice(0, 8).replace(/(\d{5})(\d)/, '$1-$2');
export const maskCard = (s) => onlyDigits(s).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
export const maskExpiry = (s) => onlyDigits(s).slice(0, 4).replace(/(\d{2})(\d)/, '$1/$2');
