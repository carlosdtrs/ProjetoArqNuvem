import React, { useState } from 'react';
import api, { errorText } from '../services/api';

export default function Login({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const res = await api.post('/auth/login', { username, password });
      sessionStorage.setItem('token', res.data.token);
      onLogin(res.data.user);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <div className="login">
      <form className="panel login__card" onSubmit={submit}>
        <h1 className="brand brand--dark">ShopFlow</h1>
        <p className="muted">Entre com o usuário que recebeu para a aula.</p>
        <label className="field">Usuário
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ex.: cliente.01" autoComplete="username" autoCapitalize="none" required />
        </label>
        <label className="field">Senha
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p className="notice notice--bad" role="alert">{error}</p>}
        <button className="btn btn--primary" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </div>
  );
}
