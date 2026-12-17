import { useEffect, useState } from 'react'
import { erpApi } from './auth'

const registration = {
  created: 'Shipment registered',
  creating: 'Registering shipment',
  retryable: 'Shipment registration needs a retry',
  unknown: 'Registration outcome unknown',
}

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Moscow', dateStyle: 'medium', timeStyle: 'short',
})
const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'RUB' })
const money = value => value == null ? '—' : currency.format(value)

function delivery(order) {
  return [order.deliveries].flat().filter(Boolean).map(d => registration[d.creation_state] ??
    (d.status === 'calculated' ? 'Delivery cost calculated' : 'Status unknown')).join(', ') || 'No delivery information'
}

function shortOrderNumber(value) {
  const characters = Array.from(String(value ?? ''))
  return characters.length > 8 ? '…' + characters.slice(-8).join('') : characters.join('')
}

function TelegramStatus({ order, refresh }) {
  const [feedback, setFeedback] = useState('')
  const job = order.telegram
  if (!job) return <p>Telegram · No notification record</p>
  const expired = job.state === 'sending' && Date.parse(job.lease_until) < Date.now()
  const uncertain = job.failure_reason === 'SEND_OUTCOME_UNKNOWN'
  const reason = uncertain ? 'Delivery unconfirmed' : job.failure_reason?.replaceAll('_', ' ')
  async function requeue() {
    const question = job.hasMessage
      ? 'Have you checked the staff chat and confirmed that the shipment update is missing for order №' + order.id + '?'
      : 'Have you checked the staff chat and confirmed that order №' + order.id +
        ' is missing? Queuing another alert could create a duplicate.'
    if (!window.confirm(question)) return
    setFeedback('Queuing…')
    try {
      await erpApi.request('/erp/website-orders/' + order.id + '/telegram/retry', {
        method: 'POST', body: { attempts: job.attempts, state: job.state, checkedChat: true, hasMessage: job.hasMessage },
      })
      setFeedback('Queued. Refresh to check delivery.')
      refresh()
    } catch {
      setFeedback('Could not confirm the retry. Refresh the orders and check the staff chat.')
    }
  }
  return <>
    <p>Telegram · {expired ? 'Interrupted' : job.state} · Attempts {job.attempts}
      {reason && job.state !== 'sending' && ' · ' + reason}</p>
    {feedback ? <p role="status">{feedback}</p> : (expired || job.state === 'blocked') &&
      <button onClick={requeue}>{job.hasMessage ? 'Retry shipment update' : 'Retry missing Telegram alert'}</button>}
  </>
}

function OrderBrowser({ orders, refresh }) {
  const [selected, select] = useState(null)
  const order = orders.find(row => row.id === selected) ?? orders[0]
  const finance = order.finance
  return <div className={'order-browser' + (selected != null ? ' showing-detail' : '')}>
    <div className="order-list" aria-label="Confirmed paid orders">
      {orders.map(row => <button key={row.id} className="order-choice" aria-pressed={row.id === order.id}
        onClick={() => select(row.id)}>
        <strong>#{row.id} · {shortOrderNumber(row.order_number)}</strong>
        {row.finance && <b>{money(row.finance.amountPaid)}</b>}
        <small>Created at {row.created_at ? dateFormat.format(new Date(row.created_at)) + ' MSK' : '—'}</small>
        <small>Promo · {row.promo ?? 'Not recorded'}</small>
        {row.telegram?.state === 'blocked' && <strong>Telegram blocked</strong>}
      </button>)}
    </div>
    <section className="order-detail" aria-label="Order details">
      <button className="list-back" onClick={() => select(null)}>← Order list</button>
      <h2>Order {order.order_number}</h2>
      <p>Internal ID · {order.id}</p>
      {[order.deliveries].flat().filter(d => d?.external_posting_number).map(d =>
        <p key={d.external_posting_number}>Ozon · {d.external_posting_number}</p>)}
      <p>Delivery · {delivery(order)}</p>
      <TelegramStatus key={[order.id, order.telegram?.state, order.telegram?.attempts, order.telegram?.failure_reason].join('-')}
        order={order} refresh={refresh} />
      <p>Promo · {order.promo ?? 'Not recorded'}</p>
      <h3>Packing list</h3>
      {order.items.length ? order.items.map((item, i) => <div className="pack-item" key={i}>
        <strong>{[item.variant?.perfume?.brand?.name, item.variant?.perfume?.name].filter(Boolean).join(' ') || 'Unknown perfume'}</strong>
        <span>{item.variant?.volume_ml == null ? 'Size unknown' : item.variant.volume_ml + ' ml'} · Qty {item.quantity}</span>
        {finance && <span>Unit price {money(item.unit_price)} · Line amount {money(item.line_total)}</span>}
      </div>) : <p>No packing list available.</p>}
      {finance && <dl className="order-amounts">
        <dt>Recorded discount</dt><dd>{money(finance.discount)}</dd>
        <dt>Delivery charge</dt><dd>{money(finance.deliveryCharge)}</dd>
        <dt>Amount paid</dt><dd>{money(finance.amountPaid)}</dd>
      </dl>}
    </section>
  </div>
}

function PaidOrders({ page, changePage }) {
  const [result, setResult] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    erpApi.request('/erp/website-orders?page=' + page, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult(data) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [page, attempt])
  return <>
    <p className="order-caption">Confirmed paid orders · Newest first</p>
    {failed ? <div role="alert">Could not load orders. <button onClick={() => { setFailed(false); retry(attempt + 1) }}>Retry</button></div>
      : !result ? <p role="status">Loading orders…</p>
      : result.orders.length ? <OrderBrowser orders={result.orders} refresh={() => retry(value => value + 1)} />
      : <p>No paid orders on this page.</p>}
    <div className="actions">
      {result && !failed && <button onClick={() => retry(value => value + 1)}>Refresh orders</button>}
      {page > 1 && <button onClick={() => changePage(page - 1)}>Previous</button>}
      {result?.hasMore && <button onClick={() => changePage(page + 1)}>Next</button>}
    </div>
  </>
}

export default function WebsiteOrders({ preview }) {
  const [page, changePage] = useState(1)
  return <section className="website-orders" aria-labelledby="website-orders-title">
    <a className="orders-back" href="#orders">← Back to Orders</a>
    <h1 id="website-orders-title">Website Orders</h1>
    {preview ? <p>Sign in as staff to view orders.</p>
      : <PaidOrders key={page} page={page} changePage={changePage} />}
  </section>
}
