import axios from 'axios';

// Sem VITE_GATEWAY_URL, a API é chamada no mesmo endereço da página (/api/v1).
const api = axios.create({ baseURL: import.meta.env.VITE_GATEWAY_URL || '/api/v1', timeout: 15000 });

let lastPod = '';
const listeners = new Set();
export const onPod = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getLastPod = () => lastPod;

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Guarda qual pod respondeu (cabeçalho X-Served-By): usado na demonstração de alta disponibilidade.
const notePod = (res) => {
  const pod = res?.headers?.['x-served-by'];
  if (pod && pod !== lastPod) { lastPod = pod; listeners.forEach((f) => f(pod)); }
};

api.interceptors.response.use(
  (res) => { notePod(res); return res; },
  (err) => {
    notePod(err.response);
    if (err.response?.status === 401 && sessionStorage.getItem('token')) {
      sessionStorage.removeItem('token');
      window.dispatchEvent(new Event('shopflow:logout'));
    }
    return Promise.reject(err);
  }
);

export const errorText = (err, fallback = 'Não foi possível falar com a API. Tente novamente.') =>
  err?.response?.data?.error || fallback;

export default api;
