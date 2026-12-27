import ProductPublication, { PublicationStatus } from './ProductPublication'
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
        <h3 id="description-heading">Product description</h3>
        <button className="primary" disabled={busy} onClick={generate}>
          {busy ? 'Generating…' : generated ? 'Regenerate description' : 'Generate description with AI'}
        </button>
      </div>
      <textarea lang="ru" aria-label="Russian product description" rows={5} maxLength={4000}
        placeholder="Write in Russian or generate one description for all volumes." value={text} onChange={e => edit(e.target.value)} />
      <div className="description-status">
        <span role="status">{busy ? 'Generating description…' : status}
          {applied && ` · Automatically applied to ${count} ${count === 1 ? 'draft' : 'drafts'}`}</span>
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
          <p>Prompt v{generated.promptVersion} · {new Date(generated.generatedAt).toLocaleString('en-GB')}
            {generated.usage && ` · ${generated.usage.totalTokens} tokens`}</p>
        </details>
      )}
      {generated && [...generated.warnings, ...generated.missingInformation].map((message, i) => <p key={i}>{message}</p>)}
    </section>
  )
}

function DraftPreview({ source, result, description, back, close }) {
  const [index, setIndex] = useState(0)
  const [copyStatus, setCopyStatus] = useState('')
  const images = useInfographics(result.drafts)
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
      <div className="catalog-heading">
        <p>{result.drafts.length} {result.drafts.length === 1 ? 'draft' : 'drafts'} · {draft.shop.name} template v{draft.templateVersion}</p>
        <button disabled={description.busy} onClick={back}>Change volumes</button>
      </div>
      <Issues issues={result.issues} />
      <DescriptionPanel state={description} count={drafts.length} />
      <ProductInfographics drafts={drafts} state={images} source={source} />
      <ProductPublication drafts={drafts} images={images} description={description} />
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
      <div className="catalog-heading">
        <button onClick={close}>Close</button>
      </div>
    </>
  )
}

function Preparation({ item, shop, targets, canPrepare, close }) {
  const description = useDescription(shop.id, item.perfumeId)
  const panel = useRef(null)
  const [selected, setSelected] = useState(item.eligible)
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
      setResult(data)
      if (panel.current) panel.current.scrollTop = 0
    } catch (failure) {
      setError(failure.message)
    } finally {
      setPending(false)
    }
  }
  const allSelected = selected.length > 0 && selected.length === item.eligible.length
  useEffect(() => {
    const dialog = panel.current
    dialog.showModal()
    return () => { request.current?.abort(); dialog.close() }
  }, [])
  return (
    <dialog className={result?.drafts.length ? 'preparation draft-panel' : 'preparation'} ref={panel} aria-labelledby="prepare-title" onCancel={close}>
      <p>{shop.name} · {item.brandName}</p>
      <h2 id="prepare-title">{item.name}</h2>
      {result?.drafts.length > 0 ? (
        <DraftPreview source={item.imageUrl} result={result} description={description} back={() => setResult(null)} close={close} />
      ) : <>
        <p>Select missing volumes for preparation only.</p>
        <fieldset disabled={pending} onChange={() => { setResult(null); setError('') }}>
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
        {error && <p role="alert">{error}</p>}
        {result && <Issues issues={result.issues} />}
        {canPrepare ? (
          <button className="primary" disabled={pending || !selected.length} onClick={prepare}>
            {pending ? 'Checking listings…' : 'Prepare product cards'}
          </button>
        ) : <p>Draft preparation is available for Motive only.</p>}
        <div className="catalog-heading">
          <p>{selected.length} selected · Preview only</p>
          <button onClick={close}>Close</button>
        </div>
      </>}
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
      {selected && !blocked && <Preparation key={selected.perfumeId} item={selected} shop={shop} targets={data.targetVolumes} canPrepare={data.canPrepare} close={() => setSelected(null)} />}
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
      <PublicationStatus shopId={shop.id} />
      <dl className="creation-stats">
        {[['Listed', coverage?.listed], ['Confirmed missing', coverage?.missing], ['Unknown', coverage?.unknown],
          ['Potential new cards', data?.potentialCards]].map(([label, count]) => (
          <div key={label}><dt>{label}</dt><dd>{count?.toLocaleString('en') ?? '—'}</dd></div>
        ))}
      </dl>
      {!available && <p role="status">{syncing ? 'Checking Ozon listings…' : (shop.message || 'Coverage unavailable.') + ' Refresh to verify listings.'}</p>}
      {ready && <ReadState read={read} loading="Loading fragrance coverage…" />}
      {available && stale && <p className="catalog-error" role="alert">Sync is over 24 hours old or undated. Refresh before preparing volumes.</p>}
      {available && data && <FragranceList key={shop.id + stamp} data={data} shop={shop} blocked={stale || busy} />}
    </section>
  )
}
