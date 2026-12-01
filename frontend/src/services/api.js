import axios from 'axios';

// Sem VITE_GATEWAY_URL, a API é chamada no mesmo endereço da página (/api/v1).
// O Nginx do frontend (e o Ingress no Kubernetes) encaminham /api para o backend.
const api = axios.create({
  baseURL: import.meta.env.VITE_GATEWAY_URL || '/api/v1',
  timeout: 10000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

export default api;
