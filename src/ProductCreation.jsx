import { useEffect, useRef, useState } from 'react'
import { ImagePreview, ReadState, useCatalogRead } from './catalogState'

const filters = { missing: 'Completely missing', partial: 'Missing volumes', unknown: 'Unknown coverage' }
const day = 24 * 60 * 60 * 1000

function volumeLabel(item, volume) {
  if (item.existing.includes(volume)) return 'Listed'
  if (item.unavailable.includes(volume)) return 'No master variant'
  if (!item.eligible.includes(volume)) return 'Unknown'
  return 'Missing'
}

function Preparation({ item, shop, targets, close }) {
  const panel = useRef(null)
  const [selected, setSelected] = useState(item.eligible)
  const allSelected = selected.length > 0 && selected.length === item.eligible.length
  useEffect(() => {
    const dialog = panel.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog className="preparation" ref={panel} aria-labelledby="prepare-title" onCancel={close}>
      <p>{shop.name} · {item.brandName}</p>
      <h2 id="prepare-title">{item.name}</h2>
      <p>Select missing volumes for preparation only.</p>
      <fieldset>
        <legend>Master variants</legend>
        <label>
          <input type="checkbox" checked={allSelected} disabled={!item.eligible.length}
            ref={input => { if (input) input.indeterminate = selected.length > 0 && !allSelected }}
            onChange={event => setSelected(event.target.checked ? item.eligible : [])} />
          Select all
        </label>
        {targets.map(v => (
          <label key={v}>
            <input type="checkbox" disabled={!item.eligible.includes(v)} checked={selected.includes(v)}
              onChange={event => setSelected(event.target.checked ? [...selected, v] : selected.filter(n => n !== v))} />
            {v} ml <span>{volumeLabel(item, v)}</span>
          </label>
        ))}
      </fieldset>
      <div className="catalog-heading">
        <p>{selected.length} selected · Preview only</p>
        <button onClick={close}>Close</button>
      </div>
    </dialog>
  )
}

function FragranceList({ data, shop, blocked }) {
  const [filter, setFilter] = useState('missing')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const search = query.trim().toLowerCase()
  const items = data.items.filter(item => item.status === filter &&
    [item.name, item.brandName].some(value => value?.toLowerCase().includes(search)))
  return (
    <>
      {data.unassigned.length > 0 && <p className="catalog-note" role="status">
        {data.unassigned.length} unresolved SKUs prevent confirmation of absent volumes. Review SKU matching before preparation.
      </p>}
      <div className="catalog-controls">
        <label className="catalog-search">Search fragrances
          <input type="search" placeholder="Perfume name or brand" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <div className="match-actions">
          {Object.entries(filters).map(([key, label]) => (
            <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
          ))}
        </div>
      </div>
      <p role="status" className="catalog-note">{items.length} {items.length === 1 ? 'fragrance' : 'fragrances'}
        {filter === 'partial' && ' · Partially listed fragrances include volumes awaiting verification.'}</p>
      {!items.length && <p>{search ? 'No matching fragrances.' : `No fragrances in “${filters[filter]}”.`}</p>}
      <ul className="creation-list">
        {items.map(item => (
          <li key={item.perfumeId}>
            <ImagePreview className="catalog-thumb" url={item.imageUrl} alt={item.name} />
            <div><p>{item.brandName || 'Brand unavailable'}</p><strong>{item.name}</strong></div>
            <div>
              <div className="volume-tags">
                {data.targetVolumes.filter(v => !item.existing.includes(v)).map(v => (
                  <span key={v} className={item.eligible.includes(v) ? 'eligible' : ''}>
                    {v} ml{!item.eligible.includes(v) && ' · ' + volumeLabel(item, v)}
                  </span>
                ))}
              </div>
              {item.conflicts.length > 0 && <p>Check SKU mapping · {item.conflicts.map(c => c.sku).join(', ')}</p>}
            </div>
            <button disabled={blocked || item.status === 'unknown' || !item.eligible.length}
              onClick={() => setSelected(item)}>Create</button>
          </li>
        ))}
      </ul>
      {selected && !blocked && <Preparation key={selected.perfumeId} item={selected} shop={shop} targets={data.targetVolumes} close={() => setSelected(null)} />}
    </>
  )
}

export default function ProductCreation({ shop, refresh, busy }) {
  const ready = shop.state === 'ready'
  const read = useCatalogRead(ready ? `/erp/marketplaces/shops/${shop.id}/coverage` : null)
  const data = ready ? read.data : null
  const coverage = data?.coverage ?? shop.coverage
  const stamp = data?.lastSync ?? shop.lastSync
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  const stale = !Number.isFinite(Date.parse(stamp)) || now - Date.parse(stamp) >= day
  const syncing = shop.state === 'syncing'
  const available = ready && coverage?.listed != null
  return (
    <section>
      <div className="catalog-heading">
        <div><h2>{shop.name}</h2>
          <p>Last successful sync · {stamp ? new Date(stamp).toLocaleString('en-GB', { timeZoneName: 'short' }) : '—'}</p>
        </div>
        <button className="primary" disabled={busy || syncing} onClick={refresh}>{syncing ? 'Synchronizing…' : 'Refresh'}</button>
      </div>
      <dl className="creation-stats">
        {[['Listed', coverage?.listed], ['Confirmed missing', coverage?.missing], ['Unknown', coverage?.unknown],
          ['Potential new cards', data?.potentialCards]].map(([label, count]) => (
          <div key={label}><dt>{label}</dt><dd>{count?.toLocaleString('en') ?? '—'}</dd></div>
        ))}
      </dl>
      {!available && <p role="status">{syncing ? 'Checking Ozon listings…' : (shop.message || 'Coverage unavailable.') + ' Refresh to verify listings.'}</p>}
      {ready && <ReadState read={read} loading="Loading fragrance coverage…" />}
      {available && stale && <p className="catalog-error" role="alert">Sync is over 24 hours old or undated. Refresh before preparing volumes.</p>}
      {available && data && <FragranceList key={stamp} data={data} shop={shop} blocked={stale || busy} />}
    </section>
  )
}
