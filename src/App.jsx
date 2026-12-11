import { useEffect, useState } from 'react'

const KEY = 'passbook-v1'
const TYPES = { expense: 'Expense', borrow: 'Borrowed', lend: 'Lent', salary: 'Salary' }
const isLoan = (t) => t === 'borrow' || t === 'lend'
const money = (n) => '₹' + n.toLocaleString('en-IN')
const today = () => {
  const d = new Date()
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
const blank = (type) => ({ type, amount: '', date: today(), note: '' })

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch { return [] }
}

export default function App() {
  const [items, setItems] = useState(load)
  const [form, setForm] = useState(blank('expense'))
  const [month, setMonth] = useState(today().slice(0, 7))
  const [filter, setFilter] = useState('all')
  const [payment, setPayment] = useState(null)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentError, setPaymentError] = useState('')

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(items)) }
    catch { alert('Could not save. Phone storage may be full or blocked.') }
  }, [items])

  const sum = (list, type) => list.filter((i) => i.type === type).reduce((s, i) => s + i.amount, 0)
  const open = items.filter((i) => !i.settled)
  const toPay = sum(open, 'borrow')
  const toGet = sum(open, 'lend')
  const balance = sum(items, 'salary') - sum(items, 'expense') + toPay - toGet
  const inMonth = items.filter((i) => i.date.startsWith(month))
  // Unpaid loans stay visible in their tab whatever the month
  const shown = (isLoan(filter) ? items : inMonth)
    .filter((i) => filter === 'all' || i.type === filter)
    .sort((a, b) => b.date.localeCompare(a.date))

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  function save(e) {
    e.preventDefault()
    const amount = Number(form.amount)
    if (!(amount > 0)) return
    const entry = { ...form, amount, id: form.id || Date.now().toString(36) }
    setItems(form.id ? items.map((i) => (i.id === form.id ? entry : i)) : [...items, entry])
    setMonth(entry.date.slice(0, 7))
    setForm(blank(form.type))
  }

  function recordPayment(e) {
    e.preventDefault()
    const amount = Number(paymentAmount)
    if (!payment || !Number.isFinite(amount) || amount <= 0 || amount > payment.amount) {
      setPaymentError(`Enter an amount up to ${money(payment?.amount || 0)}.`)
      return
    }
    const remaining = Math.round((payment.amount - amount) * 100) / 100
    setItems(items.map((x) => x.id === payment.id
      ? { ...x, amount: remaining, repaidAmount: (x.repaidAmount || 0) + amount, settled: remaining === 0 }
      : x))
    setPayment(null)
    setPaymentAmount('')
    setPaymentError('')
  }

  function openPayment(item) {
    setPayment(item)
    setPaymentAmount('')
    setPaymentError('')
  }

  function backup() {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(items)], { type: 'application/json' }))
    a.download = `passbook-${today()}.json`
    a.click()
  }

  async function restore(e) {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (!Array.isArray(data) || !data.every((i) => TYPES[i.type] && i.date && i.amount > 0)) throw 0
      if (confirm('Replace all current entries with this backup?')) setItems(data)
    } catch { alert('That file is not a passbook backup.') }
  }

  return (
    <main>
      <header>
        <p>Money in hand</p>
        <h1>{money(balance)}</h1>
        <div className="owe">
          <span>You have to pay <b>{money(toPay)}</b></span>
          <span>You will get <b>{money(toGet)}</b></span>
        </div>
      </header>

      <form onSubmit={save}>
        <div className="tabs">
          {Object.entries(TYPES).map(([k, v]) => (
            <button type="button" key={k} className={form.type === k ? 'on' : ''}
              onClick={() => setForm({ ...form, type: k })}>{v}</button>
          ))}
        </div>
        <input type="number" inputMode="decimal" min="0.01" step="0.01" required placeholder="Amount (₹)" value={form.amount} onChange={set('amount')} />
        <input type="date" required value={form.date} onChange={set('date')} />
        <input placeholder={isLoan(form.type) ? 'Person name' : 'Note (food, rent, travel…)'} required={isLoan(form.type)} value={form.note} onChange={set('note')} />
        <button className="primary">{form.id ? 'Save changes' : `Add ${TYPES[form.type].toLowerCase()}`}</button>
        {form.id && <button type="button" onClick={() => setForm(blank('expense'))}>Cancel</button>}
      </form>

      <section>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value || today().slice(0, 7))} />
        <div className="totals">
          <span>Salary <b className="in">{money(sum(inMonth, 'salary'))}</b></span>
          <span>Spent <b className="out">{money(sum(inMonth, 'expense'))}</b></span>
        </div>
        <div className="tabs">
          {Object.entries({ all: 'All', ...TYPES }).map(([k, v]) => (
            <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{v}</button>
          ))}
        </div>
        {!shown.length && <p className="empty">No entries yet. Add one above.</p>}
        <ul>
          {shown.map((i) => {
            const plus = i.type === 'salary' || i.type === 'borrow'
            return (
              <li key={i.id} className={i.settled ? 'done' : ''}>
                <div><b>{i.note || TYPES[i.type]}</b><small>{TYPES[i.type]}, {i.date.split('-').reverse().join('/')}{i.repaidAmount ? ` · ${money(i.repaidAmount)} repaid` : ''}</small></div>
                <strong className={plus ? 'in' : 'out'}>{plus ? '+' : '−'}{money(i.amount)}</strong>
                <div className="actions">
                  {isLoan(i.type) && !i.settled && (
                    <button onClick={() => openPayment(i)}>{i.type === 'borrow' ? 'Repay' : 'Record received'}</button>
                  )}
                  {isLoan(i.type) && i.amount > 0 && (
                    <button onClick={() => setItems(items.map((x) => (x.id === i.id ? { ...x, settled: !x.settled } : x)))}>
                      {i.settled ? 'Mark unpaid' : 'Mark paid'}
                    </button>
                  )}
                  <button onClick={() => { setForm({ ...i, amount: String(i.amount) }); scrollTo(0, 0) }}>Edit</button>
                  <button onClick={() => confirm('Delete this entry?') && setItems(items.filter((x) => x.id !== i.id))}>Delete</button>
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      <footer>
        <button onClick={backup}>Download backup</button>
        <label>Restore backup<input type="file" accept=".json" hidden onChange={restore} /></label>
      </footer>

      {payment && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setPayment(null) }}>
          <section className="payment-modal" role="dialog" aria-modal="true" aria-labelledby="payment-title">
            <button type="button" className="modal-close" aria-label="Close" onClick={() => setPayment(null)}>×</button>
            <p className="modal-kicker">{payment.type === 'borrow' ? 'Loan repayment' : 'Loan received'}</p>
            <h2 id="payment-title">{payment.type === 'borrow' ? 'Record a repayment' : 'Record money received'}</h2>
            <p className="modal-remaining">Remaining balance <strong>{money(payment.amount)}</strong></p>
            <form className="payment-form" onSubmit={recordPayment}>
              <label htmlFor="payment-amount">Amount</label>
              <input id="payment-amount" type="number" inputMode="decimal" min="0.01" max={payment.amount} step="0.01" required autoFocus placeholder="0.00" value={paymentAmount} onChange={(e) => { setPaymentAmount(e.target.value); setPaymentError('') }} />
              {paymentError && <p className="payment-error" role="alert">{paymentError}</p>}
              <div className="modal-actions">
                <button type="button" onClick={() => setPayment(null)}>Cancel</button>
                <button type="submit" className="primary">{payment.type === 'borrow' ? 'Save repayment' : 'Save received'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  )
}
