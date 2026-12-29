import './productCreation.css'
import ProductPublication, { PublicationStatus, gtinPendingMessage } from './ProductPublication'
import { useEffect, useRef, useState } from 'react'
import ProductInfographics, { useInfographics } from './ProductInfographics'
import { withDescription, importPayload } from './productDescription'
import { erpApi } from './auth'
import { ImagePreview, ReadState, useCatalogRead } from './catalogState'

const filters = { missing: 'Completely missing', partial: 'Missing volumes', unknown: 'Unknown coverage' }
const day = 24 * 60 * 60 * 1000

function volumeLabel(item, volume) {
  if (item.existing.includes(volume)) return 'Listed'
  if (item.unavailable.includes(volume)) return 'No master variant'
  if (!item.eligible.includes(volume)) return 'Unknown'
  return 'Missing'
}

function Issues({ issues }) {
  return issues.length > 0 && (
    <ul className="draft-issues">
      {issues.map(({ category, message }) => <li key={message}><strong>{category}</strong> · {message}</li>)}
    </ul>
  )
}

function useDescription(shopId, perfumeId) {
  const path = `/erp/marketplaces/shops/${shopId}/descriptions`
  const [text, setText] = useState('')
  const [manual, setManual] = useState(false)
  const [generated, setGenerated] = useState(null)
  const [validation, setValidation] = useState(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const generation = useRef(null)

  useEffect(() => () => generation.current?.abort(), [])
  useEffect(() => {
    if (!manual || !text.trim()) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      try {
        const response = await erpApi.request(path + '/validate', {
          method: 'POST', body: { perfumeId, description: text }, signal,
        })
        if (!signal.aborted) setValidation(response)
      } catch (error) {
        if (!signal.aborted) setValidation({ valid: false, errors: [error.message] })
      }
    }, 350)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [manual, path, perfumeId, text])

  function edit(value) {
    generation.current?.abort()
    generation.current = null
    setBusy(false)
    setFailure('')
    setManual(true)
    setText(value)
    setValidation(null)
  }

  async function generate() {
    if (generation.current) return
    if (manual && text.trim() && !window.confirm('Replace your manual edits with a new AI description?')) return
    const controller = new AbortController()
    generation.current = controller
    setBusy(true)
    setFailure('')
    try {
      const response = await erpApi.request(path + '/generate', {
        method: 'POST', body: { perfumeId }, signal: controller.signal, timeoutMs: 90000,
      })
      if (controller.signal.aborted) return
      if (!response.validation?.valid || !response.description?.trim()) {
        setFailure('Description validation failed. Existing text was retained.')
        return
      }
      setValidation(response.validation)
      setGenerated(response)
      setText(response.description)
      setManual(false)
    } catch (error) {
      if (!controller.signal.aborted) {
        const invalid = ['ERP_DESCRIPTION_INVALID', 'ERP_DESCRIPTION_IDENTITY', 'ERP_DESCRIPTION_FACTS'].includes(error.code)
        setFailure((invalid ? 'Description validation failed. ' : 'AI service unavailable. ') + error.message)
      }
    } finally {
      if (generation.current === controller) {
        generation.current = null
        setBusy(false)
      }
    }
  }

  return { text, edit, manual, generated, validation, busy, failure, generate }
}

function DescriptionPanel({ state, count }) {
  const { text, edit, manual, generated, validation, busy, failure, generate } = state
  const applied = validation?.valid && text.trim()
  const status = !text.trim() ? 'Description missing' : !validation ? 'Validating manual edits…'
    : !validation.valid ? 'Description validation failed' : manual ? 'Manually edited' : 'Generated'
  return (
    <section className="shared-description" aria-labelledby="description-heading">
      <div className="catalog-heading">
        <h3 id="description-heading">Shared description</h3>
        <button disabled={busy} onClick={generate}>
          {busy ? 'Generating…' : generated ? 'Regenerate' : 'Generate with AI'}
        </button>
      </div>
      <textarea lang="ru" aria-label="Russian product description" rows={5} maxLength={4000}
        placeholder="Write in Russian or generate one description for all volumes." value={text} onChange={e => edit(e.target.value)} />
      <div className="description-status">
        <span role="status">{busy ? 'Generating description…' : status}
          {applied && ` · Applied to ${count} ${count === 1 ? 'draft' : 'drafts'}`}</span>
        <span>{text.length} / 4,000</span>
      </div>
      {failure && <p role="alert">{failure}</p>}
      {validation?.errors.map(message => <p role="alert" key={message}>{message}</p>)}
      {generated && (
        <details>
          <summary>{manual ? 'Previous generation sources' : 'Generation sources'} · {generated.model}</summary>
          {generated.sources.map(source => (
            <p key={source.id}>{source.id === 'master' ? 'Master catalog' :
              [...new Set(source.origins.map(o => o.shop))].join(' / ') + ' · style only'}
              {generated.usedSourceIds.includes(source.id) ? ' · Used' : ' · Available'}</p>
          ))}
          {[...generated.warnings, ...generated.missingInformation].map((message, i) => <p key={i}>{message}</p>)}
          <p>Prompt v{generated.promptVersion} · {new Date(generated.generatedAt).toLocaleString('en-GB')}
            {generated.usage && ` · ${generated.usage.totalTokens} tokens`}</p>
        </details>
      )}

    </section>
  )
}

function DraftPreview({ source, result, description, back, registry, locked, setLocked, onChange }) {
  const [index, setIndex] = useState(0)
  const [copyStatus, setCopyStatus] = useState('')
  const images = useInfographics(result.drafts)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!description.text.trim()) description.generate()
      images.generate(result.drafts.map(draft => draft.volumeMl))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [result])
  const drafts = withDescription(result.drafts, description.text, description.validation?.valid).map(images.attach)
  const draft = drafts[index]
  const preview = result.importPreview
  const payload = importPayload(preview, drafts)
  const json = JSON.stringify(payload, null, 2)
  const issues = checks => checks.map(({ status, message }) => ({ category: status, message }))
  const volumeChecks = preview?.volumes.find(v => v.volumeMl === draft.volumeMl)?.checks ?? []
  useEffect(() => { setCopyStatus('') }, [json])
  async function copy() {
    try {
      await window.navigator.clipboard.writeText(json)
      setCopyStatus('Copied')
    } catch {
      setCopyStatus('Select and copy the JSON manually.')
    }
  }
  return (
    <>
      <div className="card-editors" inert={locked}>
      <DescriptionPanel state={description} count={drafts.length} />
      <ProductInfographics drafts={drafts} state={images} source={source} />
      </div>
      <details><summary>Draft checks and JSON</summary>
      <Issues issues={result.issues} />
      <h3>Initial draft checks · Before image staging</h3>
      {payload ? (
        <>
          <h4>Shared checks · {drafts.length} volumes</h4>
          <Issues issues={issues(preview.shared)} />
          <p>{draft.description ? 'Validated · Shared description included (4191).' : 'Missing · Valid description required (4191).'}</p>
        </>
      ) : <p>Import validation unavailable. Refresh and prepare again.</p>}
      <div className="match-actions" aria-label="Draft volume" role="group">
        {result.drafts.map((d, i) => <button key={d.volumeMl} aria-pressed={i === index}
          onClick={() => { setIndex(i); setCopyStatus('') }}>{d.volumeMl} ml</button>)}
      </div>
      <h3>{draft.volumeMl} ml checks</h3>
      <Issues issues={issues(volumeChecks)} />
      <h3>Configured fields</h3>
      <dl className="draft-fields">
        {[
          ['Product title', draft.title], ['Offer ID', draft.offerId],
          ['Original brand', draft.perfume.originalBrand || 'Missing'], ['Ozon brand', draft.ozonBrand],
          ['Product grouping', draft.grouping], ['Price', draft.price + ' ' + draft.currency],
          ['Width × height × depth', [draft.width, draft.height, draft.depth].join(' × ') + ' ' + draft.dimensionUnit],
          ['Weight', draft.weight + ' ' + draft.weightUnit], ['Shelf life', draft.shelfLifeDays + ' days'],
          ['Customs', draft.customs.code + ' — ' + draft.customs.name], ['VAT', draft.vatPolicy],
          ['Mandatory marking', draft.marking ? 'Yes' : 'No'], ['Barcode', draft.barcodePolicy + ' · After import if needed'],
          ['Description', draft.description || 'Required'], ['Images', draft.validation.imageStatus + (draft.previewGallery ? ' · ' + draft.previewGallery.length + ' attached' : '')],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <details>
        <summary>Internal draft JSON · {draft.volumeMl} ml</summary>
        <pre tabIndex={0}>{JSON.stringify(draft, null, 2)}</pre>
      </details>
      {payload && (
        <details>
          <summary>Initial draft JSON · {payload.items.length} items · Before staging</summary>
          <div className="match-actions"><button onClick={copy}>Copy JSON</button><span role="status">{copyStatus}</span></div>
          <pre tabIndex={0}>{json}</pre>
        </details>
      )}
      </details>
      <ProductPublication back={back} drafts={drafts} images={images} description={description} registry={registry}
        locked={locked} setLocked={setLocked} onChange={onChange} />
    </>
  )
}

function Preparation({ item, shop, targets, canPrepare, close, onChange }) {
  const description = useDescription(shop.id, item.perfumeId)
  const panel = useRef(null)
  const registry = useCatalogRead(canPrepare ? '/erp/marketplaces/shops/' + shop.id + '/publication/registry/' + item.perfumeId : null)
  const eligible = item.eligible.filter(v => {
    const entry = registry.data?.entries[v]
    return entry?.variantId && !entry.error && (entry.gtin || entry.gtinPending === true ||
      (v === 1 && entry.markingExempt === true))
  })
  const [choice, setSelected] = useState(null)
  const selected = choice?.filter(v => eligible.includes(v)) ?? eligible
  const [locked, setLocked] = useState(false)
  function finish() {
    if (locked) return
    close()
  }
  const [result, setResult] = useState(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(null)
  async function prepare() {
    request.current = new AbortController()
    setPending(true)
    setError('')
    setResult(null)
    try {
      const data = await erpApi.request(`/erp/marketplaces/shops/${shop.id}/drafts`, {
        method: 'POST', body: { perfumeId: item.perfumeId, volumes: targets.filter(v => selected.includes(v)) },
        signal: request.current.signal, timeoutMs: 60000,
      })
      if (data.drafts.length !== selected.length) {
        setError(data.issues.map(i => i.message).join(' ') || 'Selection changed. Refresh coverage.')
        return
      }
      setResult(data)
      panel.current?.scrollIntoView({ block: 'start' })
    } catch (failure) {
      setError(failure.message)
    } finally {
      setPending(false)
    }
  }
  const allSelected = selected.length > 0 && selected.length === eligible.length
  useEffect(() => {
    panel.current.scrollIntoView({ block: 'start' })
    return () => request.current?.abort()
  }, [])
  return (
    <section className="card-workspace draft-panel" ref={panel} aria-labelledby="prepare-title">
      <header className="card-identity">
        <div>
          <button disabled={locked} onClick={finish}>← Fragrances</button>
          <span>{shop.name} · {item.brandName}</span>
          <h2 id="prepare-title">{item.name}</h2>
        </div>
        {registry.data && <div className="card-declaration">
          <strong>Declaration {registry.data.certificateId} · {registry.data.approved ? 'Approved' : 'Unverified'}</strong>
          <p>{registry.data.registration} · Exp. 29 Oct 2031</p>
        </div>}
      </header>
      {result?.drafts.length > 0 ? (
        <DraftPreview source={item.imageUrl} result={result} description={description} back={() => setResult(null)} registry={registry.data}
          locked={locked} setLocked={setLocked} onChange={onChange} />
      ) : <>
        <ReadState read={registry} loading="Checking GTINs and declaration…" />

        {registry.data && !registry.data.approved && <button onClick={registry.retry}>Recheck declaration</button>}
        <details className="volume-choice">
          <summary>Master variants <span>{selected.length} selected</span></summary>
          <fieldset aria-label="Master variants" disabled={pending} onChange={() => { setResult(null); setError('') }}>
            <label>
              <input type="checkbox" checked={allSelected} disabled={!eligible.length}
                ref={input => { if (input) input.indeterminate = selected.length > 0 && !allSelected }}
                onChange={event => setSelected(event.target.checked ? eligible : [])} />
              Select all
            </label>
            {targets.map(v => (
              <label key={v}>
                <input type="checkbox" disabled={!eligible.includes(v)} checked={selected.includes(v)}
                  onChange={event => setSelected(event.target.checked ? [...selected, v] : selected.filter(n => n !== v))} />
                {v} ml <span>{item.eligible.includes(v) && registry.data
                    ? registry.data.entries[v]?.gtinPending ? gtinPendingMessage
                      : registry.data.entries[v]?.markingExempt && !registry.data.entries[v]?.gtin ? 'Missing · GTIN optional'
                      : registry.data.entries[v]?.gtin ? 'Missing · GTIN ' + registry.data.entries[v].gtin : registry.data.entries[v]?.error
                    : volumeLabel(item, v)}</span>
              </label>
            ))}
          </fieldset>
        </details>
        {error && <p role="alert">{error}</p>}
        {result && <Issues issues={result.issues} />}
        <footer className="publish-bar"><strong>{selected.length} selected</strong>
        {canPrepare ? (
          <button className="primary" disabled={pending || !selected.length} onClick={prepare}>
            {pending ? 'Checking listings…' : 'Prepare product cards'}
          </button>
        ) : <p>Draft preparation is available for Motive only.</p>}
        </footer>
      </>}
    </section>
  )
}

function FragranceList({ data, shop, blocked, selected, setSelected, onChange }) {
  const [filter, setFilter] = useState('missing')
  const [query, setQuery] = useState('')
  if (selected && !blocked) return <Preparation onChange={onChange} key={selected.perfumeId} item={selected} shop={shop} targets={data.targetVolumes} canPrepare={data.canPrepare} close={() => setSelected(null)} />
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
    </>
  )
}

export default function ProductCreation({ shop, refresh, busy }) {
  const ready = shop.state === 'ready'
  const read = useCatalogRead(ready ? `/erp/marketplaces/shops/${shop.id}/coverage` : null)
  const data = ready ? read.data : null
  const coverage = data?.coverage ?? shop.coverage
  const stamp = data?.lastSync ?? shop.lastSync
  const [selected, setSelected] = useState(null)
  const [revision, setRevision] = useState(0)
  const [refreshPending, setRefreshPending] = useState(false)
  useEffect(() => {
    if (refreshPending && !selected) {
      setRefreshPending(false)
      refresh()
    }
  }, [refreshPending, selected, refresh])
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  const stale = !Number.isFinite(Date.parse(stamp)) || now - Date.parse(stamp) >= day
  const editing = selected && coverage?.listed != null && data && !stale && !busy
  const syncing = shop.state === 'syncing'
  const available = ready && coverage?.listed != null
  return (
    <section className="creation-page">
      {!editing && <div className="catalog-heading">
        <div><h2>{shop.name}</h2>
          <p>Last successful sync · {stamp ? new Date(stamp).toLocaleString('en-GB', { timeZoneName: 'short' }) : '—'}</p>
        </div>
        <button className="primary" disabled={busy || syncing} onClick={refresh}>{syncing ? 'Synchronizing…' : 'Refresh'}</button>
      </div>}
      <PublicationStatus shopId={shop.id} key={stamp + ":" + revision} refresh={() => setRefreshPending(true)} />
      {!editing && <dl className="creation-stats">
        {[['Listed', coverage?.listed], ['Confirmed missing', coverage?.missing], ['Unknown', coverage?.unknown],
          ['Potential new cards', data?.potentialCards]].map(([label, count]) => (
          <div key={label}><dt>{label}</dt><dd>{count?.toLocaleString('en') ?? '—'}</dd></div>
        ))}
      </dl>}
      {!available && <p role="status">{syncing ? 'Checking Ozon listings…' : (shop.message || 'Coverage unavailable.') + ' Refresh to verify listings.'}</p>}
      {ready && <ReadState read={read} loading="Loading fragrance coverage…" />}
      {available && stale && <p className="catalog-error" role="alert">Sync is over 24 hours old or undated. Refresh before preparing volumes.</p>}
      {available && data && <FragranceList selected={selected} setSelected={setSelected}
        onChange={() => { setRefreshPending(true); setRevision(value => value + 1) }} key={shop.id + stamp} data={data} shop={shop} blocked={stale || busy} />}
    </section>
  )
}
