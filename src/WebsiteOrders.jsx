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

function OrderBrowser({ orders }) {
  const [selected, select] = useState(null)
  const order = orders.find(row => row.id === selected) ?? orders[0]
  const finance = order.finance
  return <div className={'order-browser' + (selected != null ? ' showing-detail' : '')}>
    <div className="order-list" aria-label="Confirmed paid orders">
      {orders.map(row => <button key={row.id} className="order-choice" aria-pressed={row.id === order.id}
        onClick={() => select(row.id)}>
        <strong>Order {shortOrderNumber(row.order_number)}</strong>
        {row.finance && <b>{money(row.finance.amountPaid)}</b>}
        <small>Created at {row.created_at ? dateFormat.format(new Date(row.created_at)) + ' MSK' : '—'}</small>
        <small>Promo · {row.promo ?? 'Not recorded'}</small>
      </button>)}
    </div>
    <section className="order-detail" aria-label="Order details">
      <button className="list-back" onClick={() => select(null)}>← Order list</button>
      <h2>Order {order.order_number}</h2>
      <p>Delivery · {delivery(order)}</p>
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
      : result.orders.length ? <OrderBrowser orders={result.orders} />
      : <p>No paid orders on this page.</p>}
    <div className="actions">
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
