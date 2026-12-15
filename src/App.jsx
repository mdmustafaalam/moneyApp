import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@supabase/supabase-js'

const KEY = 'passbook-v1'
const OWNER_KEY = 'passbook-v1-owner'
const TYPES = { expense: 'Expense', borrow: 'Borrowed', lend: 'Lent', salary: 'Salary' }
const isLoan = (t) => t === 'borrow' || t === 'lend'
const money = (n) => '₹' + n.toLocaleString('en-IN')
const today = () => {
  const d = new Date()
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
const blank = (type) => ({ type, amount: '', date: today(), note: '' })
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY
const supabase = supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch { return [] }
}
const stamp = () => new Date().toISOString()
const newer = (a, b) => Date.parse(a?.updated || 0) > Date.parse(b?.updated || 0) ? a : b
function mergeEntries(...lists) {
  const merged = new Map()
  for (const list of lists) for (const entry of list) {
    if (!entry?.id) continue
    const previous = merged.get(entry.id)
    merged.set(entry.id, previous ? newer(entry, previous) : entry)
  }
  return [...merged.values()]
}

export default function App() {
  const [items, setItems] = useState(load)
  const itemsRef = useRef(items)
  const [form, setForm] = useState(blank('expense'))
  const [month, setMonth] = useState(today().slice(0, 7))
  const [filter, setFilter] = useState('all')
  const [payment, setPayment] = useState(null)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentError, setPaymentError] = useState('')
  const [user, setUser] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authMode, setAuthMode] = useState('sign-in')
  const [authError, setAuthError] = useState('')
  const [authOpen, setAuthOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [activeNav, setActiveNav] = useState('home')
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('money-app-theme') === 'dark')
  const [syncStatus, setSyncStatus] = useState(supabase ? 'Offline ready' : 'Local only · add Supabase settings to enable sync')
  const [busy, setBusy] = useState(false)
  const syncing = useRef(false)
  const syncAgain = useRef(false)
  const syncEpoch = useRef(0)
  const accountMenuRef = useRef(null)

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'
    localStorage.setItem('money-app-theme', darkMode ? 'dark' : 'light')
  }, [darkMode])

  const commit = useCallback((next) => {
    const value = typeof next === 'function' ? next(itemsRef.current) : next
    itemsRef.current = value
    setItems(value)
    try { localStorage.setItem(KEY, JSON.stringify(value)) }
    catch { alert('Could not save. Phone storage may be full or blocked.') }
  }, [])

  const sync = useCallback(async (account = user) => {
    if (!supabase || !account) return
    if (!navigator.onLine) { setSyncStatus('Offline · changes saved on this device'); return }
    if (syncing.current) { syncAgain.current = true; return }
    const epoch = syncEpoch.current
    syncing.current = true
    setSyncStatus('Syncing…')
    try {
      do {
        syncAgain.current = false
        const remote = []
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from('entries').select('id,data').eq('user_id', account.id).order('id').range(from, from + 999)
          if (error) throw error
          remote.push(...data.map((row) => ({ ...row.data, id: row.id })))
          if (data.length < 1000) break
        }
        if (epoch !== syncEpoch.current) return
        const merged = mergeEntries(itemsRef.current, remote)
        if (JSON.stringify(merged) !== JSON.stringify(itemsRef.current)) commit(merged)
        for (let from = 0; from < merged.length; from += 500) {
          const rows = merged.slice(from, from + 500).map((entry) => ({ user_id: account.id, id: entry.id, data: entry }))
          const { error } = await supabase.from('entries').upsert(rows, { onConflict: 'user_id,id' })
          if (error) throw error
        }
        // A local edit during the network round trip schedules another merge/upload.
        if (itemsRef.current.some((item) => !remote.some((row) => row.id === item.id && row.updated === item.updated))) syncAgain.current = true
      } while (syncAgain.current && navigator.onLine)
      if (epoch === syncEpoch.current) setSyncStatus('Synced just now')
    } catch (error) {
      if (epoch === syncEpoch.current) setSyncStatus(`Sync paused · ${error.message || 'check connection'}`)
    } finally {
      syncing.current = false
    }
  }, [user, commit])

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user || null))
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) setUser(null)
      else {
        const owner = localStorage.getItem(OWNER_KEY)
        if (!owner || owner === session.user.id) setUser(session.user)
      }
    })
    return () => listener.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!accountOpen) return
    const closeOutside = (event) => { if (!accountMenuRef.current?.contains(event.target)) setAccountOpen(false) }
    const closeEscape = (event) => { if (event.key === 'Escape') setAccountOpen(false) }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeEscape) }
  }, [accountOpen])
  useEffect(() => { if (user) setAuthOpen(false); else setAccountOpen(false) }, [user])
  useEffect(() => { if (user) sync(user) }, [items, user, sync])
  useEffect(() => {
    if (!user) return
    const retry = () => sync(user)
    window.addEventListener('focus', retry)
    window.addEventListener('online', retry)
    return () => { window.removeEventListener('focus', retry); window.removeEventListener('online', retry) }
  }, [user, sync])

  async function authenticate(e) {
    e.preventDefault()
    if (!supabase) return
    setBusy(true); setAuthError('')
    try {
      const result = authMode === 'sign-up'
        ? await supabase.auth.signUp({ email, password })
        : await supabase.auth.signInWithPassword({ email, password })
      if (result.error) throw result.error
      const account = result.data.user
      if (!account) { setAuthError('Check your email to confirm your account, then sign in.'); return }
      const previous = localStorage.getItem(OWNER_KEY)
      if (previous && previous !== account.id) {
        if (!confirm('This phone has entries for another account. Remove those local entries before using this account?')) {
          await supabase.auth.signOut()
          return
        }
        commit([])
      }
      localStorage.setItem(OWNER_KEY, account.id)
      setUser(account)
    } catch (error) { setAuthError(error.message || 'Could not sign in.') }
    finally { setBusy(false) }
  }
  async function signOut() {
    if (!supabase) return
    setBusy(true)
    try {
      const { error } = await supabase.auth.signOut()
      if (error) throw error
      syncEpoch.current += 1
      syncAgain.current = false
      localStorage.removeItem(KEY)
      localStorage.removeItem(OWNER_KEY)
      itemsRef.current = []
      setItems([])
      setForm(blank('expense'))
      setUser(null)
      setAccountOpen(false)
      setSyncStatus('Signed out · local entries cleared')
    } catch (error) {
      setAuthError(error.message || 'Could not sign out.')
    } finally {
      setBusy(false)
    }
  }

  function requireSignIn() {
    if (user) return false
    setAuthError(supabase ? 'Sign in first to add or change passbook entries.' : 'Sign-in is unavailable until cloud sync is configured.')
    setAuthOpen(true)
    return true
  }

  const visibleItems = items.filter((i) => !i.deleted)
  const sum = (list, type) => list.filter((i) => i.type === type).reduce((s, i) => s + Number(i.amount || 0), 0)
  const open = visibleItems.filter((i) => !i.settled)
  const toPay = sum(open, 'borrow')
  const toGet = sum(open, 'lend')
  const balance = sum(visibleItems, 'salary') - sum(visibleItems, 'expense') + toPay - toGet
  const inMonth = visibleItems.filter((i) => i.date?.startsWith(month))
  const shown = (isLoan(filter) ? visibleItems : inMonth).filter((i) => filter === 'all' || i.type === filter).sort((a, b) => b.date.localeCompare(a.date))
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  function save(e) {
    e.preventDefault()
    if (requireSignIn()) return
    const amount = Number(form.amount)
    if (!(amount > 0)) return
    const entry = { ...form, amount, id: form.id || Date.now().toString(36), updated: stamp() }
    commit((current) => form.id ? current.map((i) => (i.id === form.id ? entry : i)) : [...current, entry])
    setMonth(entry.date.slice(0, 7)); setForm(blank(form.type))
  }
  function recordPayment(e) {
    e.preventDefault()
    if (requireSignIn()) return
    const amount = Number(paymentAmount)
    if (!payment || !Number.isFinite(amount) || amount <= 0 || amount > payment.amount) { setPaymentError(`Enter an amount up to ${money(payment?.amount || 0)}.`); return }
    const remaining = Math.round((payment.amount - amount) * 100) / 100
    commit((current) => current.map((x) => x.id === payment.id ? { ...x, amount: remaining, repaidAmount: (x.repaidAmount || 0) + amount, settled: remaining === 0, updated: stamp() } : x))
    setPayment(null); setPaymentAmount(''); setPaymentError('')
  }
  function openPayment(item) { setPayment(item); setPaymentAmount(''); setPaymentError('') }
  function backup() {
    if (requireSignIn()) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(itemsRef.current, null, 2)], { type: 'application/json' }))
    a.download = `passbook-${today()}.json`; a.click(); URL.revokeObjectURL(a.href)
  }
  async function restore(e) {
    if (requireSignIn()) { e.target.value = ''; return }
    const file = e.target.files[0]; e.target.value = ''
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (!Array.isArray(data) || !data.every((i) => TYPES[i.type] && i.date && Number.isFinite(Number(i.amount)) && Number(i.amount) >= 0 && i.id)) throw 0
      if (confirm('Replace all current entries with this backup?')) {
        const restored = data.map((i) => ({ ...i, updated: i.updated || stamp() }))
        const ids = new Set(restored.map((i) => i.id))
        const removed = itemsRef.current.filter((i) => !ids.has(i.id)).map((i) => ({ ...i, deleted: true, updated: stamp() }))
        commit(mergeEntries(restored, removed))
        if (user) sync(user)
      }
    } catch { alert('That file is not a passbook backup.') }
  }

  return (
    <main>
      <nav className="account-bar" aria-label="Main navigation">
        <a className="app-brand" href="#dashboard" onClick={(e) => { e.preventDefault(); document.getElementById('dashboard')?.scrollIntoView({ behavior: 'smooth' }) }}><span className="app-brand-mark">₹</span><span>Mint<span className="brand-light">Money</span></span></a>
        <div className="account-actions">
        <button type="button" className="theme-toggle" aria-label={`Switch to ${darkMode ? 'light' : 'dark'} mode`} title={`Switch to ${darkMode ? 'light' : 'dark'} mode`} onClick={() => setDarkMode((value) => !value)}><span aria-hidden="true">{darkMode ? '☀' : '☾'}</span></button>
        {supabase && (user ? <div className="account-wrap" ref={accountMenuRef}>
          <button type="button" className="avatar-button" aria-label={`Account for ${user.email}`} aria-expanded={accountOpen} onClick={() => setAccountOpen((open) => !open)}>{(user.email?.trim()[0] || '?').toUpperCase()}</button>
          {accountOpen && <div className="account-menu" role="menu"><b className="account-email">{user.email}</b><span className="account-status">{syncStatus}</span><button role="menuitem" type="button" disabled={busy} onClick={signOut}>Sign out</button></div>}
        </div> : <button type="button" className="signin-trigger" onClick={() => { setAuthOpen(true); setAuthError('') }}>Sign in</button>)}
        </div>
      </nav>
      <div id="dashboard" className="dashboard-content">
      <header className="balance-card"><div className="balance-label"><span className="balance-icon">₹</span><p>Money in hand</p></div><p className="balance-amount-label">Available balance</p><h1>{money(balance)}</h1><div className="balance-foot"><span><i /> Your passbook at a glance</span><span className="balance-decoration">✦</span></div></header>
      <div className="summary-grid" aria-label="Loans summary">
        <button type="button" className="summary-card pay-card" aria-pressed={filter === 'borrow'} onClick={() => { setFilter('borrow'); document.getElementById('activity')?.scrollIntoView({ behavior: 'smooth' }) }}><span className="summary-icon">↗</span><span className="summary-label">You have to pay</span><b>{money(toPay)}</b><small>Outstanding</small></button>
        <button type="button" className="summary-card get-card" aria-pressed={filter === 'lend'} onClick={() => { setFilter('lend'); document.getElementById('activity')?.scrollIntoView({ behavior: 'smooth' }) }}><span className="summary-icon">↙</span><span className="summary-label">You will get</span><b>{money(toGet)}</b><small>Coming your way</small></button>
      </div>
      </div>
      {!user && authOpen && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setAuthOpen(false) }}><section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button type="button" className="modal-close" aria-label="Close" onClick={() => setAuthOpen(false)}>×</button>
        <div className="auth-brand" aria-hidden="true"><span className="brand-mark">₹</span><span className="brand-orbit brand-orbit-one" /><span className="brand-orbit brand-orbit-two" /><span className="brand-spark">✦</span></div>
        <p className="modal-kicker">YOUR MONEY, IN SYNC</p><h2 id="auth-title">{authMode === 'sign-up' ? 'Start your passbook' : 'Welcome back'}</h2><p className="auth-intro">{authMode === 'sign-up' ? 'Create an account to keep your money records close, wherever you go.' : 'Pick up right where you left off. Sign in to see your passbook across devices.'}</p>
        <div className="auth-benefit"><span className="benefit-icon">✓</span><span><b>Always in sync</b><small>Your entries follow you across devices</small></span><span className="benefit-spark">✦</span></div>
        {supabase ? <form className="auth-form" onSubmit={authenticate}>
          <input type="email" autoComplete="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input type="password" autoComplete={authMode === 'sign-up' ? 'new-password' : 'current-password'} minLength="6" required placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {authError && <p className="auth-error" role="alert">{authError}</p>}
          <button className="primary" disabled={busy}>{busy ? 'Please wait…' : authMode === 'sign-up' ? 'Create account' : 'Sign in'}</button>
          <button type="button" className="text-button" onClick={() => { setAuthMode(authMode === 'sign-up' ? 'sign-in' : 'sign-up'); setAuthError('') }}>{authMode === 'sign-up' ? 'Have an account? Sign in' : 'New here? Create account'}</button>
        </form> : <p className="auth-error" role="alert">{authError} Add your Supabase settings to enable sign-in and passbook sync.</p>}
      </section></div>}
      <form id="add-entry" className="entry-form" onSubmit={save}>
        <div className="section-heading"><div><p className="section-eyebrow">YOUR PASSBOOK</p><h2>{form.id ? 'Edit entry' : 'Add an entry'}</h2></div><span className="heading-icon">＋</span></div>
        <div className="tabs">{Object.entries(TYPES).map(([k, v]) => <button type="button" key={k} className={form.type === k ? 'on' : ''} onClick={() => setForm({ ...form, type: k })}>{v}</button>)}</div>
        <input type="number" inputMode="decimal" min="0.01" step="0.01" required placeholder="Amount (₹)" value={form.amount} onChange={set('amount')} />
        <input type="date" required value={form.date} onChange={set('date')} />
        <input placeholder={isLoan(form.type) ? 'Person name' : 'Note (food, rent, travel…)'} required={isLoan(form.type)} value={form.note} onChange={set('note')} />
        <button className="primary" onClick={(e) => { if (requireSignIn()) e.preventDefault() }}>{form.id ? 'Save changes' : `Add ${TYPES[form.type].toLowerCase()}`}</button>
        {form.id && <button type="button" onClick={() => setForm(blank('expense'))}>Cancel</button>}
      </form>
      <section id="activity" className="activity-section">
        <div className="section-heading"><div><p className="section-eyebrow">YOUR MONEY STORY</p><h2>Transactions</h2></div><span className="activity-count">{shown.length} {shown.length === 1 ? 'entry' : 'entries'}</span></div>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value || today().slice(0, 7))} />
        <div className="totals"><span>Salary <b className="in">{money(sum(inMonth, 'salary'))}</b></span><span>Spent <b className="out">{money(sum(inMonth, 'expense'))}</b></span></div>
        <div className="tabs">{Object.entries({ all: 'All', ...TYPES }).map(([k, v]) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{v}</button>)}</div>
        {!shown.length && <p className="empty">No entries yet. Add one above.</p>}
        <ul>{shown.map((i) => {
          const plus = i.type === 'salary' || i.type === 'borrow'
          return <li key={i.id} className={i.settled ? 'done' : ''}>
            <div><b>{i.note || TYPES[i.type]}</b><small>{TYPES[i.type]}, {i.date.split('-').reverse().join('/')}{i.repaidAmount ? ` · ${money(i.repaidAmount)} repaid` : ''}</small></div>
            <strong className={plus ? 'in' : 'out'}>{plus ? '+' : '−'}{money(i.amount)}</strong>
            <div className="actions">
              {isLoan(i.type) && !i.settled && <button onClick={() => { if (!requireSignIn()) openPayment(i) }}>{i.type === 'borrow' ? 'Repay' : 'Record received'}</button>}
              {isLoan(i.type) && i.amount > 0 && <button onClick={() => { if (!requireSignIn()) commit((current) => current.map((x) => x.id === i.id ? { ...x, settled: !x.settled, updated: stamp() } : x)) }}>{i.settled ? 'Mark unpaid' : 'Mark paid'}</button>}
              <button onClick={() => { if (requireSignIn()) return; setForm({ ...i, amount: String(i.amount) }); scrollTo(0, 0) }}>Edit</button>
              <button onClick={() => { if (!requireSignIn() && confirm('Delete this entry?')) commit((current) => current.map((x) => x.id === i.id ? { ...x, deleted: true, updated: stamp() } : x)) }}>Delete</button>
            </div>
          </li>
        })}</ul>
      </section>
      <footer><button onClick={backup}>Download backup</button><label onClick={(e) => { if (requireSignIn()) e.preventDefault() }}>Restore backup<input type="file" accept=".json" hidden onChange={restore} /></label></footer>
      <nav className="bottom-nav" aria-label="Quick navigation"><button type="button" className={`bottom-nav-item ${activeNav === 'home' ? 'active' : ''}`} onClick={() => { setActiveNav('home'); window.scrollTo({ top: 0, behavior: 'smooth' }) }}><span>⌂</span><small>Home</small></button><button type="button" className={`bottom-nav-item ${activeNav === 'activity' ? 'active' : ''}`} onClick={() => { setActiveNav('activity'); document.getElementById('activity')?.scrollIntoView({ behavior: 'smooth' }) }}><span>▤</span><small>Activity</small></button><button type="button" className="bottom-nav-add" aria-label="Add an entry" onClick={() => { setActiveNav('add'); document.getElementById('add-entry')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>＋</button><button type="button" className={`bottom-nav-item ${activeNav === 'income' ? 'active' : ''}`} onClick={() => { setActiveNav('income'); setFilter('salary'); document.getElementById('activity')?.scrollIntoView({ behavior: 'smooth' }) }}><span>↗</span><small>Income</small></button><button type="button" className={`bottom-nav-item ${activeNav === 'spending' ? 'active' : ''}`} onClick={() => { setActiveNav('spending'); setFilter('expense'); document.getElementById('activity')?.scrollIntoView({ behavior: 'smooth' }) }}><span>↘</span><small>Spending</small></button></nav>
      {payment && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setPayment(null) }}><section className="payment-modal" role="dialog" aria-modal="true" aria-labelledby="payment-title">
        <button type="button" className="modal-close" aria-label="Close" onClick={() => setPayment(null)}>×</button><p className="modal-kicker">{payment.type === 'borrow' ? 'Loan repayment' : 'Loan received'}</p><h2 id="payment-title">{payment.type === 'borrow' ? 'Record a repayment' : 'Record money received'}</h2><p className="modal-remaining">Remaining balance <strong>{money(payment.amount)}</strong></p>
        <form className="payment-form" onSubmit={recordPayment}><label htmlFor="payment-amount">Amount</label><input id="payment-amount" type="number" inputMode="decimal" min="0.01" max={payment.amount} step="0.01" required autoFocus placeholder="0.00" value={paymentAmount} onChange={(e) => { setPaymentAmount(e.target.value); setPaymentError('') }} />{paymentError && <p className="payment-error" role="alert">{paymentError}</p>}<div className="modal-actions"><button type="button" onClick={() => setPayment(null)}>Cancel</button><button type="submit" className="primary">{payment.type === 'borrow' ? 'Save repayment' : 'Save received'}</button></div></form>
      </section></div>}
    </main>
  )
}
