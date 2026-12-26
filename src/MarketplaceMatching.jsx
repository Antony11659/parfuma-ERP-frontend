import { useEffect, useRef, useState } from 'react'
import { erpApi } from './auth'
import { ReadState, useCatalogRead } from './catalogState'
import { MappingVolume, PerfumePicker } from './SkuEditor'
import ProductCreation from './ProductCreation'
import PerfumeEditor from './PerfumeEditor'

const shopPath = '/erp/marketplaces/shops'
const labels = {
  matched: 'Matched', unmatched: 'Unmatched', otherShop: 'Registered under another shop',
  inactive: 'Inactive mapping', archived: 'Archived mapping', ambiguous: 'Ambiguous mapping',
  catalogConflict: 'Duplicate marketplace SKU', ignored: 'Ignored',
}
const states = { notSynced: 'Not synchronized', syncing: 'Synchronizing…', error: 'Sync failed',
  unsupported: 'Unsupported marketplace', ready: 'Synchronized' }
const formatNumber = value => value.toLocaleString('en')

function useShopStatus() {
  const [shops, setShops] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const version = useRef(0)
  const syncing = shops?.some(shop => shop.state === 'syncing')

  useEffect(() => {
    if (shops && !syncing) return
    const controller = new AbortController()
    const before = version.current
    async function poll() {
      try {
        const data = await erpApi.request(shopPath, { signal: controller.signal })
        if (before === version.current && !controller.signal.aborted) {
          setShops(data)
          setError('')
          if (data.some(shop => shop.state === 'syncing')) timer = window.setTimeout(poll, 1500)
        }
      } catch (failure) {
        if (!controller.signal.aborted && before === version.current) {
          setError(failure.message)
          if (syncing) timer = window.setTimeout(poll, 3000)
        }
      }
    }
    let timer = window.setTimeout(poll, shops ? 1500 : 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [shops, syncing])

  async function request(path, options) {
    const current = ++version.current
    setBusy(true)
    setError('')
    try {
      const data = await erpApi.request(path, options)
      if (current === version.current) {
        // The queue acknowledgement contains status only. Keep the catalog
        // total and unaffected shops visible until the next status poll.
        setShops(previous => data.map(shop => {
          if (shop.coverage || !options) return shop
          const prior = previous?.find(item => item.id === shop.id)?.coverage
          if (!prior) return shop
          const coverage = shop.state === 'ready' ? prior : { total: prior.total, unknown: prior.total }
          return { ...shop, coverage }
        }))
      }
    } catch (failure) {
      if (current === version.current) {
        setError(failure.message)
        // Restart polling if a failed request invalidated an in-flight poll.
        setShops(list => list ? [...list] : list)
      }
    } finally {
      if (current === version.current) setBusy(false)
    }
  }

  return {
    shops, error, busy, refreshing: syncing,
    refresh: () => request(shopPath),
    sync: shopId => request('/erp/marketplaces/sync', { method: 'POST', body: shopId ? { shopId } : {} }),
  }
}

function ShopMetrics({ shop }) {
  const metrics = shop.stats
  return (
    <>
      <p>{states[shop.state]}{shop.message ? ` · ${shop.message}` : ''}</p>
      <dl className="shop-metrics">
        {[['Total eligible SKUs', metrics?.total], ['Matched', metrics?.matched], ['Unmatched', metrics?.unmatched],
          ['Mapping conflicts', metrics?.conflicts], ['Ignored', metrics?.ignored], ['Completion', metrics ? `${metrics.completion}%` : undefined]]
          .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{typeof value === 'number' ? formatNumber(value) : value ?? '—'}</dd></div>)}
      </dl>
      <p>Last successful sync {shop.lastSync ? new Date(shop.lastSync).toLocaleString('en-GB', { timeZoneName: 'short' }) : '—'}</p>
    </>
  )
}

function FragranceMetrics({ coverage }) {
  const { total, listed, missing, unknown, unresolvedSkus } = coverage ?? {}
  const percent = total && listed != null ? listed / total * 100 : null
  return (
    <div className="fragrance-summary">
      <dl>
        {[['Listed', listed], ['Confirmed missing', missing], ['Unknown', unknown],
          ['Coverage', percent == null ? null : `${percent.toFixed(1)}%`]].map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>
        ))}
      </dl>
      <div className="fragrance-track"><span style={{ width: `${percent ?? 0}%` }} /></div>
      {unresolvedSkus > 0 && <p>{formatNumber(unresolvedSkus)} unresolved {unresolvedSkus === 1 ? 'SKU' : 'SKUs'} · Coverage is a minimum.</p>}
    </div>
  )
}

function MarketplaceOverview({ model }) {
  const shops = model.shops?.filter(shop => shop.state !== 'unsupported')
  const total = shops?.[0]?.coverage?.total
  return (
    <>
      <header className="catalog-heading">
        <div><h1>Marketplace overview</h1>
          <p><strong>{total == null ? '—' : formatNumber(total)}</strong> active fragrances in the master catalog</p>
        </div>
        <button className="primary" disabled={model.busy || model.refreshing || !model.shops?.some(shop => shop.state !== 'unsupported')}
          onClick={() => model.sync()}>Synchronize all shops</button>
      </header>
      <p className="catalog-note">Each fragrance counts once across all volumes. Out-of-stock listings count. Archived, removed and ignored products are excluded. Unknown means synchronization or SKU mapping is incomplete.</p>
      <div className="shop-overview">
        {shops?.map(shop => (
          <section key={shop.id} className="shop-card">
            <h2><a href={`#marketplaces/creation?shop=${shop.id}`} aria-label={`Product creation for ${shop.name}`}>{shop.name} ↗</a></h2>
            {!shop.is_active && <p>Inactive shop</p>}
            <FragranceMetrics coverage={shop.coverage} />
            <ShopMetrics shop={shop} />
            <div className="editor-actions">
              <button type="button" disabled={model.busy || ['syncing', 'unsupported'].includes(shop.state)} onClick={() => model.sync(shop.id)}>Refresh</button>
              <a className="catalog-link" href={`#marketplaces/matching?shop=${shop.id}`}>Open SKU matching</a>
            </div>
          </section>
        ))}
      </div>
      {shops?.length === 0 && <p>No marketplace shops are configured.</p>}
    </>
  )
}

function ProductPhoto({ row }) {
  const [failed, setFailed] = useState(false)
  return row.imageUrl && !failed
    ? <img className="matching-photo" src={row.imageUrl} alt="Ozon primary product photo" loading="lazy"
        referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : <span className="matching-photo missing-thumb">Photo unavailable</span>
}

function catalogChoice(candidate) {
  return { id: candidate.perfumeId, name: candidate.perfumeName,
    brand: { id: candidate.brandId, name: candidate.brandName } }
}

function MatchForm({ row, shop, busy, setBusy, onLink, draft, update }) {
  const suggestion = row.suggestion?.confidence ? row.suggestion : null
  const warnings = suggestion?.warnings ?? []
  const conflict = warnings.includes('volume_conflict')
  const missing = warnings.includes('variant_not_registered')
  const unknown = warnings.includes('perfume_not_found')
  const exact = suggestion?.confidence === 'exact' && !conflict && !missing && !warnings.includes('ambiguous_perfume')
  const { mode = 'existing', created, selection } = draft
  const perfume = selection ? selection.perfume : (exact || missing) && suggestion.perfumeId
    && !warnings.includes('ambiguous_perfume') ? catalogChoice(suggestion) : null
  const volume = selection ? selection.volume : exact ? String(suggestion.registeredVariant?.volumeMl ?? '') : ''
  const variants = useCatalogRead(mode === 'existing' && perfume ? `/erp/perfumes/${perfume.id}/variants` : null)
  const registered = variants.data?.some(item => String(item.volume_ml) === volume)
  const selectPerfume = next => update({ selection: { perfume: next, volume: '' } })
  const createDraft = draft.create ?? {
    name: unknown ? suggestion.extractedPerfumeName ?? '' : '',
    selectedVolumes: unknown && !conflict && suggestion.extractedVolume != null ? [suggestion.extractedVolume] : [],
  }
  const brands = useCatalogRead(mode === 'create' ? '/erp/brands' : null, true)
  const volumes = useCatalogRead(mode === 'create' ? '/erp/volumes' : null)
  const confirmed = (name, ml, create = false) => window.confirm(
    `${create ? 'Create' : 'Link to'} ${name} · ${ml} ml for ${shop.name} SKU ${row.sku}?`,
  )

  return (
    <div className="match-form workspace-fields">
      {created ? (
        <div>
          <p>{created.name} · {created.volume} ml was created. Retry linking this SKU to the same perfume.</p>
          <button type="button" className="primary" disabled={busy} onClick={() => {
            if (confirmed(created.name, created.volume)) onLink(created.id, created.volume)
          }}>{busy ? 'Linking…' : 'Retry link'}</button>
        </div>
      ) : (
        <>
          {suggestion && <div className="match-suggestion">
            <div className="match-actions">
              <strong className={exact ? 'exact' : ''}>{exact ? 'Exact match' : unknown ? 'No catalog match'
                : warnings.includes('ambiguous_perfume') ? 'Ambiguous match' : 'Possible match'}</strong>
              <span>{suggestion.perfumeName || suggestion.extractedPerfumeName}
                {suggestion.brandName && ` · ${suggestion.brandName}`}
                {suggestion.extractedVolume != null && ` · ${suggestion.extractedVolume} ml`}</span>
            </div>
            {missing && <p>Volume not registered for this perfume. Register it or select a registered volume.</p>}
            {unknown && <p>Use Create perfume and select the brand manually.</p>}
            {conflict && <p>Conflicting volumes — {(suggestion.evidence ?? []).filter(line => /^(offerId|title|attribute): [\d.]+ ml$/.test(line))
              .map(line => line.replace('offerId:', 'Offer ID:').replace('attribute:', 'Ozon attribute:').replace('title:', 'Title:')).join(' · ')}. Select a volume manually.</p>}
            {warnings.includes('perfume_conflict') && <p>Offer ID and product title disagree. Check the perfume.</p>}
            {mode === 'existing' && suggestion.perfumeId && !exact && !missing && (
              <button type="button" disabled={busy} onClick={() => selectPerfume(catalogChoice(suggestion))}>Select {suggestion.perfumeName} · {suggestion.brandName}</button>
            )}
            {mode === 'existing' && suggestion.alternatives?.length > 0 && <div className="match-actions">
              Alternatives
              {suggestion.alternatives.map(item => <button key={item.perfumeId} type="button" disabled={busy}
                onClick={() => selectPerfume(catalogChoice(item))}>{item.perfumeName} · {item.brandName}</button>)}
            </div>}
          </div>}
          <div className="match-actions" role="group" aria-label="Matching method">
            <button type="button" aria-pressed={mode === 'existing'} disabled={busy} onClick={() => update({ mode: 'existing' })}>Existing perfume</button>
            <button type="button" aria-pressed={mode === 'create'} disabled={busy} onClick={() => update({ mode: 'create' })}>Create perfume</button>
          </div>
          {mode === 'existing' ? (
            <form onSubmit={event => event.preventDefault()}>
              <fieldset disabled={busy} className="workspace-fields">
                <PerfumePicker value={perfume} onChange={selectPerfume} />
                <MappingVolume perfumeId={perfume?.id} read={variants} value={volume} onChange={next => update({ selection: { perfume, volume: next } })} />
                <div className="match-actions">
                  <button type="button" className="primary" disabled={!perfume || !registered} onClick={() => {
                    if (!busy && registered && ((exact && !selection) || confirmed(perfume.name, volume))) {
                      onLink(perfume.id, Number(volume))
                    }
                  }}>{busy ? 'Linking…' : 'Link SKU'}</button>
                </div>
              </fieldset>
            </form>
          ) : (
            <>
              <ReadState read={brands} loading="Loading brands…" />
              <ReadState read={volumes} loading="Loading volumes…" />
              {brands.data && volumes.data && (
                <PerfumeEditor inline draft={createDraft} onDraftChange={create => update({ create })} brands={brands.data} volumes={volumes.data} onBrandSaved={brands.retry}
                  onSavingChange={setBusy} onBeforeSave={fields => confirmed(fields.name, fields.volumes[0], true)}
                  onSaved={(value, selectedVolumes) => {
                    const target = { id: value.id, name: value.name, volume: selectedVolumes[0] }
                    update({ created: target })
                    onLink(target.id, target.volume)
                  }} />
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

function MatchingWorkspace({ shop, refresh, refreshing }) {
  const [drafts, setDrafts] = useState(new Map())
  const [status, setStatus] = useState('unmatched')
  const [sale, setSale] = useState('eligible')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const path = `${shopPath}/${shop.id}`
  const params = new URLSearchParams({ page: String(page), q: query, status, sale, includeAttributes: 'true' })
  const results = useCatalogRead(shop.state === 'ready' ? `${path}/matching?${params}` : null)
  const rows = results.data?.items ?? []
  const expandedSku = typeof selected === 'number' ? rows[Math.min(selected, rows.length - 1)]?.sku : selected

  function resetQueue() {
    setSelected(null)
    setPage(1)
    setFeedback(null)
  }

  function advance(row, removed) {
    const index = rows.findIndex(item => item.sku === row.sku)
    if (removed) {
      const remainingPages = Math.max(1, Math.ceil((results.data.total - 1) / results.data.pageSize))
      if (page > remainingPages) setPage(remainingPages)
      setSelected(status === 'unmatched' ? index : null)
      results.retry()
    } else if (rows[index + 1]) {
      setSelected(rows[index + 1].sku)
      setFeedback(null)
    } else if (page * results.data.pageSize < results.data.total) {
      setPage(page + 1)
      setSelected(0)
      setFeedback(null)
    } else {
      setSelected(null)
      setFeedback(null)
    }
  }

  async function copySku(sku) {
    try {
      await window.navigator.clipboard.writeText(sku)
      setFeedback({ message: `SKU ${sku} copied.` })
    } catch {
      setFeedback({ message: `Clipboard unavailable. Select SKU ${sku} to copy it manually.` })
    }
  }

  async function link(row, perfumeId, volumeMl) {
    setBusy(true)
    setFeedback(null)
    try {
      const response = await erpApi.request(`${path}/mappings/batch`, {
        method: 'POST', body: { records: [{ sku: row.sku, perfume_id: perfumeId, volume_ml: volumeMl }] },
      })
      const result = response.results[0]
      if (!['registered', 'alreadyRegistered'].includes(result?.status)) {
        throw new Error(result?.message || 'Could not link this SKU.')
      }
      setDrafts(current => {
        const next = new Map(current)
        next.delete(row.sku)
        return next
      })
      setFeedback({ message: `SKU ${row.sku} linked.` })
      advance(row, true)
    } catch (error) {
      setFeedback({ error: true, sku: row.sku, message: error.message })
    } finally {
      setBusy(false)
    }
  }

  async function setIgnored(row) {
    const ignored = !row.ignored
    setBusy(true)
    setFeedback(null)
    try {
      await erpApi.request(`${path}/ignored/${encodeURIComponent(row.sku)}`, { method: 'PUT', body: { ignored } })
      setFeedback({ message: ignored ? `SKU ${row.sku} ignored.` : `SKU ${row.sku} restored to the queue.` })
      advance(row, true)
    } catch (error) {
      setFeedback({ error: true, sku: row.sku, message: error.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="matching-workspace">
      <section className="shop-card" aria-label="Shop statistics">
        <div className="variant-toolbar">
          <h2>{shop.name}</h2>
          <button disabled={busy || refreshing || ['syncing', 'unsupported'].includes(shop.state)} onClick={refresh}>Refresh shop</button>
        </div>
        <ShopMetrics shop={{ ...shop, stats: results.data?.stats ?? shop.stats }} />
      </section>
      <div className="catalog-controls">
        <div className="catalog-filters">
          <label>Search products<input type="search" value={query} maxLength={100} placeholder="Name, offer ID or SKU"
            disabled={busy} onChange={event => { setQuery(event.target.value); resetQueue() }} /></label>
          <label>Matching status<select value={status} disabled={busy} onChange={event => {
            setStatus(event.target.value)
            resetQueue()
          }}>
            <option value="unmatched">Unmatched</option><option value="matched">Matched</option>
            <option value="conflicts">Conflicts</option><option value="ignored">Ignored</option>
          </select></label>
          <label>Marketplace availability<select value={sale} disabled={busy || status === 'ignored'} onChange={event => {
            setSale(event.target.value)
            resetQueue()
          }}>
            <option value="eligible">Eligible products</option><option value="removed">Removed from sale</option>
          </select></label>
        </div>
      </div>
      {feedback && !feedback.sku && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
      {shop.state !== 'ready' ? <p>Refresh the shop to load its matching queue.</p> : (
        <>
          <ReadState read={results} loading="Loading marketplace products…" />
          {results.data?.ignoreAvailable === false && <p>Ignore and restore require the queue preference migration.</p>}
          {results.data && !rows.length && <p>No products match these filters.</p>}
          {rows.map(row => {
            const expanded = expandedSku === row.sku
            return (
              <article key={row.sku} className="match-row">
                <div className="match-summary">
                  <ProductPhoto row={row} />
                  <div className="match-product-details">
                    <button className="match-title" type="button" disabled={busy} aria-expanded={expanded} onClick={() => {
                      setSelected(expanded ? null : row.sku)
                      setFeedback(null)
                    }}>{row.name}</button>
                    <p>Offer ID {row.offerId || 'unavailable'} · SKU {row.sku}</p>
                    <p>Ozon status: {[row.productStatus, row.statusDescription].filter(Boolean).join(' · ') || 'Unavailable'}</p>
                    <p>Brand: {row.attributes?.brands.join(', ') || 'Unavailable'} · Volume: {row.attributes?.volumesMl.map(value => `${value} ml`).join(', ') || 'Unavailable'}</p>
                    <p>Current mapping: {row.mapping
                      ? `${row.mapping.perfumeName || `Perfume ${row.mapping.perfumeId}`} · ${row.mapping.volumeMl} ml${row.mapping.shopName ? ` · ${row.mapping.shopName}` : ''}`
                      : 'Unassigned'}</p>
                  </div>
                  <div className="match-actions">
                    <span className="perfume-status">{labels[row.ignored ? 'ignored' : row.status]}</span>
                    {row.removedFromSale && <span className="mapping-warning">Removed from sale</span>}
                    <button type="button" onClick={() => copySku(row.sku)}>Copy SKU</button>
                    <button type="button" disabled={busy} onClick={() => {
                      setSelected(expanded ? null : row.sku)
                      setFeedback(null)
                    }}>{expanded ? 'Collapse' : 'Expand'}</button>
                  </div>
                </div>
                {expanded && (
                  <div className="match-expanded">
                    {row.status === 'unmatched' && !row.ignored && <MatchForm row={row} shop={shop} busy={busy} setBusy={setBusy}
                      draft={drafts.get(row.sku) ?? {}}
                      update={patch => setDrafts(current => new Map(current).set(row.sku, { ...current.get(row.sku), ...patch }))}
                      onLink={(perfume, volume) => link(row, perfume, volume)} />}
                    {feedback?.sku === row.sku && <p role="alert">{feedback.message}</p>}
                    <div className="match-actions">
                      <button type="button" disabled={busy} onClick={() => advance(row, false)}>Skip</button>
                      <button type="button" disabled={busy || results.data?.ignoreAvailable !== true} onClick={() => setIgnored(row)}>
                        {row.ignored ? 'Restore to queue' : 'Ignore product'}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </>
      )}
      {results.data && results.data.total > results.data.pageSize && (
        <nav className="catalog-pagination" aria-label="Marketplace result pages">
          <button disabled={busy || page <= 1} onClick={() => { setPage(page - 1); setSelected(null) }}>Previous</button>
          <span>Page {page} of {Math.ceil(results.data.total / results.data.pageSize)}</span>
          <button disabled={busy || page * results.data.pageSize >= results.data.total}
            onClick={() => { setPage(page + 1); setSelected(null) }}>Next</button>
        </nav>
      )}
    </div>
  )
}

export default function MarketplaceMatching({ matching, creation, shopId }) {
  const model = useShopStatus()
  const shops = model.shops?.filter(item => item.state !== 'unsupported') ?? []
  const shop = shops.find(item => item.id === shopId) ?? shops[0]
  return (
    <>
      {!model.shops && !model.error && <p role="status">Loading marketplace shops…</p>}
      {model.error && <div className="catalog-error"><p role="alert">{model.error}</p><button onClick={model.refresh}>Retry</button></div>}
      {matching || creation ? (
        <>
          {creation && <a className="catalog-link" href="#marketplaces">← Back to Marketplace Overview</a>}
          <header className="catalog-heading"><h1>{creation ? 'Product creation' : 'SKU matching'}</h1></header>
          {shops.length > 0 && (
            <nav className="match-shop-picker match-actions" aria-label="Marketplace shop">
              {shops.map(item => <a className="catalog-link" key={item.id} href={`#marketplaces/${creation ? 'creation' : 'matching'}?shop=${item.id}`}
                aria-current={item.id === shop.id ? 'page' : undefined}>{item.name}</a>)}
            </nav>
          )}
          {creation && shop && <ProductCreation key={shop.id + shop.state + shop.lastSync} shop={shop} busy={model.busy}
            refresh={() => model.sync(shop.id)} />}
          {matching && shop && <MatchingWorkspace key={shop.id} shop={shop} refresh={() => model.sync(shop.id)} refreshing={model.busy} />}
          {model.shops && !shops.length && <p>No Ozon shops are configured.</p>}
        </>
      ) : <MarketplaceOverview model={model} />}
    </>
  )
}
