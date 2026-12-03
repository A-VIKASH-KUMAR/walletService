import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, ChevronDown, CircleHelp, Copy, CreditCard, LayoutDashboard, LoaderCircle, Plus, RefreshCw, Send, ShieldCheck, Sparkles, Wallet, X } from 'lucide-react';
import './styles.css';

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const money = (paise) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format((paise || 0) / 100);

async function api(path, options = {}) {
  const token = localStorage.getItem('pocket.token');
  const response = await fetch(`${API}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || 'Something went wrong. Please try again.');
  return data;
}

function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try { const result = await api(`/auth/${mode === 'login' ? 'login' : 'register'}`, { method: 'POST', body: JSON.stringify({ email, password }) }); onAuthenticated(result); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <div className="auth-screen"><div className="auth-card"><a className="brand auth-brand" href="#home"><span className="brand-mark"><Wallet size={19}/></span><span>pocket<span className="brand-dot">.</span></span></a><div className="eyebrow"><ShieldCheck size={14}/> YOUR PERSONAL WALLET</div><h1>{mode === 'login' ? 'Welcome back.' : 'Create your account.'}</h1><p className="auth-subtitle">{mode === 'login' ? 'Sign in to manage your wallets and transfers.' : 'One account to keep all your wallets together.'}</p><form onSubmit={submit}><label className="field-label" htmlFor="auth-email">EMAIL ADDRESS</label><input className="text-input auth-field" id="auth-email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com"/><label className="field-label password-label" htmlFor="auth-password">PASSWORD{mode === 'register' && <span>AT LEAST 10 CHARACTERS</span>}</label><input className="text-input auth-field" id="auth-password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 10 : 1} required value={password} onChange={e => setPassword(e.target.value)} placeholder={mode === 'register' ? 'Choose a strong password' : 'Your password'}/>{error && <div className="form-alert error auth-error">{error}</div>}<button className="primary-button auth-submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : <ShieldCheck size={16}/>} {mode === 'login' ? 'Sign in securely' : 'Create account'}</button></form><div className="auth-switch">{mode === 'login' ? 'New to Pocket?' : 'Already have an account?'} <button onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</button></div><div className="modal-security"><ShieldCheck size={14}/> Your password is securely hashed</div></div><div className="auth-foot">POCKET WALLET <span>·</span> SIMPLE MONEY, CLEARLY</div></div>;
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem('pocket.token'));
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [recipients, setRecipients] = useState([]);
  const [active, setActive] = useState('');
  const [balance, setBalance] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [amount, setAmount] = useState('');
  const [recipient, setRecipient] = useState('');
  const [copied, setCopied] = useState(false);

  const refreshAccounts = async () => {
    const live = await api('/accounts');
    const destinations = await api('/accounts/recipients');
    setAccounts(live);
    setRecipients(destinations);
    const selected = live.find((a) => a.account_id === active) || live[0];
    if (selected) { setActive(selected.account_id); setBalance(selected.balance_paise); }
    else { setActive(''); setBalance(0); }
  };

  useEffect(() => {
    if (!token) { setAuthReady(true); return; }
    api('/auth/me').then(setUser).catch(() => { localStorage.removeItem('pocket.token'); setToken(null); setUser(null); }).finally(() => setAuthReady(true));
  }, []);
  useEffect(() => { if (user) refreshAccounts().catch(() => setNotice({ kind: 'error', text: 'Could not load your wallets.' })); }, [user]);
  const onAuthenticated = (result) => { localStorage.setItem('pocket.token', result.access_token); setToken(result.access_token); setUser(result.user); };
  const signOut = () => { localStorage.removeItem('pocket.token'); setToken(null); setUser(null); setAccounts([]); setRecipients([]); setActive(''); setBalance(0); };
  if (!authReady) return <div className="auth-loading"><LoaderCircle className="spin" size={24}/></div>;
  if (!token || !user) return <AuthScreen onAuthenticated={onAuthenticated}/>;

  const createAccount = async () => {
    setBusy(true);
    try {
      const account = await api('/accounts', { method: 'POST' });
      setActive(account.account_id); setBalance(0); setAccounts((prev) => [...prev, account]);
      setNotice({ kind: 'success', text: 'Your new wallet is ready.' });
    } catch (error) { setNotice({ kind: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  const openDialog = (type) => { setAmount(''); setRecipient(''); setNotice(null); if (type === 'send') api('/accounts/recipients').then(setRecipients).catch(() => setNotice({ kind: 'error', text: 'Could not load recipient wallets.' })); setDialog(type); };
  const submit = async (event) => {
    event.preventDefault();
    const rupees = Number(amount);
    if (!Number.isFinite(rupees) || rupees <= 0 || !Number.isInteger(rupees * 100)) {
      setNotice({ kind: 'error', text: 'Enter a valid amount with up to two decimal places.' }); return;
    }
    setBusy(true);
    try {
      if (dialog === 'deposit') {
        const result = await api(`/accounts/${active}/deposit`, { method: 'POST', body: JSON.stringify({ amount_paise: Math.round(rupees * 100) }) });
        setBalance(result.balance_paise);
        setNotice({ kind: 'success', text: `${money(Math.round(rupees * 100))} added to your wallet.` });
      } else {
        const result = await api('/transfers', { method: 'POST', body: JSON.stringify({ from_account_id: active, to_account_id: recipient.trim(), amount_paise: Math.round(rupees * 100) }) });
        setBalance(result.from_balance_paise);
        setNotice({ kind: 'success', text: `${money(Math.round(rupees * 100))} sent successfully.` });
      }
      setDialog(null); setAmount(''); setRecipient(''); await refreshAccounts();
    } catch (error) { setNotice({ kind: 'error', text: error.message }); }
    finally { setBusy(false); }
  };

  const copyId = async () => { await navigator.clipboard.writeText(active); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  const activeAccount = accounts.find((account) => account.account_id === active);

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#home"><span className="brand-mark"><Wallet size={19} strokeWidth={2.5}/></span><span>pocket<span className="brand-dot">.</span></span></a>
      <div className="workspace-label">YOUR SPACE</div>
      <button className="nav-item active"><LayoutDashboard size={18}/><span>Overview</span></button>
      <button className="nav-item" onClick={() => openDialog('send')} disabled={!active}><ArrowLeftRight size={18}/><span>Transfers</span></button>
      <div className="side-divider"/>
      <div className="workspace-label wallet-heading"><span>MY WALLETS</span><button className="icon-button plus-mini" onClick={createAccount} title="Create wallet" disabled={busy}><Plus size={16}/></button></div>
      {accounts.map((account, i) => <button className={`wallet-item ${active === account.account_id ? 'selected' : ''}`} key={account.account_id} onClick={() => { setActive(account.account_id); setBalance(account.balance_paise); }}><span className={`wallet-avatar avatar-${i % 4}`}><Wallet size={15}/></span><span className="wallet-label">Wallet {String(i + 1).padStart(2, '0')}</span>{active === account.account_id && <span className="selection-dot"/>}</button>)}
      {!accounts.length && <p className="empty-sidebar">No wallets yet</p>}
      <div className="sidebar-spacer"/>
      <div className="help-card"><span className="help-icon"><CircleHelp size={18}/></span><div><b>Need a hand?</b><span>Your wallets, all in one place.</span></div></div>
      <div className="profile"><div className="profile-avatar">P</div><div className="profile-copy"><b>Personal space</b><span>My account</span></div><ChevronDown size={16} className="profile-chevron"/></div>
    </aside>

    <main className="main-content">
      <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <b>Overview</b></div><div className="topbar-right"><span className="secure-pill"><ShieldCheck size={15}/> Secure wallet</span><span className="topbar-separator"/><span className="signed-in-email">{user.email}</span><button className="signout-button" onClick={signOut}>Sign out</button></div></header>
      <div className="page-wrap">
        <div className="welcome-row"><div><div className="eyebrow"><Sparkles size={14}/> YOUR MONEY, AT A GLANCE</div><h1>Good things, in balance.</h1><p className="page-subtitle">A clear view of your money, right where you need it.</p></div><button className="outline-button refresh-button" onClick={() => refreshAccounts().catch(() => setNotice({ kind: 'error', text: 'Could not refresh your wallet.' }))}><RefreshCw size={15}/> Refresh</button></div>
        {notice && !dialog && <div className={`toast ${notice.kind}`}><span>{notice.kind === 'success' ? <Check size={17}/> : <CircleHelp size={17}/>}</span>{notice.text}<button onClick={() => setNotice(null)}><X size={15}/></button></div>}
        {!active ? <section className="welcome-empty"><div className="empty-art"><div className="empty-orb"><Wallet size={34}/></div><span className="spark spark-one">✦</span><span className="spark spark-two">✧</span><span className="spark spark-three">·</span></div><div className="empty-eyebrow">A FRESH START</div><h2>Your wallet starts here.</h2><p>Create a wallet to get started. Add money when you're ready, and see your balance update right away.</p><button className="primary-button" onClick={createAccount} disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : <Plus size={17}/>} Create your wallet</button><span className="empty-footnote"><ShieldCheck size={14}/> Your wallet is ready in a moment.</span></section> : <>
          <section className="balance-card"><div className="balance-glow glow-one"/><div className="balance-glow glow-two"/><div className="balance-card-top"><div className="balance-wallet-label"><span className="balance-icon"><Wallet size={19}/></span><span><b>Available balance</b><small>Your selected wallet</small></span></div><span className="live-pill"><i/> LIVE BALANCE</span></div><div className="balance-amount">{money(balance)}<span>INR</span></div><div className="balance-card-footer"><div className="account-id"><span>ACCOUNT ID</span><button onClick={copyId} title="Copy account ID">{active.slice(0, 8)}…{active.slice(-4)}{copied ? <Check size={13}/> : <Copy size={13}/>}</button></div><span className="balance-card-note"><ShieldCheck size={13}/> Held securely</span></div></section>
          <section className="actions-row"><button className="action-card deposit-action" onClick={() => openDialog('deposit')}><span className="action-icon"><ArrowDownLeft size={20}/></span><span className="action-copy"><b>Add money</b><small>Top up your wallet</small></span><span className="action-arrow">↗</span></button><button className="action-card send-action" onClick={() => openDialog('send')}><span className="action-icon"><Send size={19}/></span><span className="action-copy"><b>Send money</b><small>Transfer between wallets</small></span><span className="action-arrow">↗</span></button></section>
          <section className="details-panel"><div className="section-heading"><div><h2>Wallet details</h2><p>Information about this account</p></div><span className="account-status"><i/> Active</span></div><div className="detail-grid"><div className="detail-cell"><span>ACCOUNT NAME</span><b>Wallet {String(accounts.findIndex((a) => a.account_id === active) + 1).padStart(2, '0')}</b></div><div className="detail-cell"><span>ACCOUNT ID</span><b className="detail-id">{active}</b></div><div className="detail-cell"><span>ACCOUNT TYPE</span><b><span className="type-icon"><CreditCard size={14}/></span> Personal wallet</b></div><div className="detail-cell"><span>CURRENCY</span><b><span className="currency-badge">₹</span> Indian Rupee (INR)</b></div></div></section>
          <div className="reassurance"><ShieldCheck size={15}/><span>Your wallet balance is stored securely. Transactions between your wallets are instant.</span><button title="Wallet information"><CircleHelp size={15}/></button></div>
        </>}
        <footer className="footer"><span>POCKET WALLET</span><span>Made for peace of mind <span className="footer-heart">♥</span></span></footer>
      </div>
    </main>
    {dialog && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setDialog(null); }}><section className="modal" role="dialog" aria-modal="true"><button className="modal-close" onClick={() => { setDialog(null); setNotice(null); }}><X size={18}/></button><span className={`modal-icon ${dialog === 'deposit' ? 'deposit-icon' : 'send-icon'}`}>{dialog === 'deposit' ? <ArrowDownLeft size={21}/> : <ArrowUpRight size={21}/>}</span><div className="modal-eyebrow">{dialog === 'deposit' ? 'ADD TO YOUR BALANCE' : 'MOVE MONEY INSTANTLY'}</div><h2>{dialog === 'deposit' ? 'Add money' : 'Send money'}</h2><p className="modal-description">{dialog === 'deposit' ? 'Top up your wallet with an amount in Indian rupees.' : 'Choose a wallet from the available recipients.'}</p>{notice && <div className={`form-alert ${notice.kind}`}>{notice.text}</div>}<form onSubmit={submit}><label className="field-label">{dialog === 'deposit' ? 'AMOUNT' : 'AMOUNT TO SEND'} <span>IN INR</span></label><div className="amount-input-wrap"><span className="rupee-sign">₹</span><input autoFocus inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /><span className="input-currency">INR</span></div>{dialog === 'send' && <><label className="field-label recipient-label" htmlFor="recipient">RECIPIENT WALLET</label><select id="recipient" className="text-input recipient-select" value={recipient} onChange={(e) => setRecipient(e.target.value)} required><option value="">Choose a wallet to send to</option>{recipients.map((item) => <option key={item.account_id} value={item.account_id}>{item.account_id}</option>)}</select>{recipients.length === 0 && <span className="no-recipients">No other wallets are available yet. Another user needs to create a wallet first.</span>}</>}<div className="available-note"><span>Available balance</span><b>{money(balance)}</b></div><button type="submit" className="primary-button submit-button" disabled={busy || !amount || (dialog === 'send' && !recipient)}>{busy ? <LoaderCircle className="spin" size={17}/> : dialog === 'deposit' ? <Plus size={17}/> : <Send size={16}/>} {dialog === 'deposit' ? 'Add to wallet' : 'Confirm transfer'}</button></form><div className="modal-security"><ShieldCheck size={14}/> Secure and encrypted transaction</div></section></div>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
