import { useEffect, useRef, useState } from 'react'
import { erpApi } from './auth'
import { ReadState, useCatalogRead } from './catalogState'

export function PerfumePicker({ value, onChange }) {
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])
  const list = useCatalogRead(`/erp/perfumes?pageSize=25&q=${encodeURIComponent(term)}`)
  const choices = [...new Map([...(value ? [value] : []), ...(list.data?.items ?? [])].map(item => [item.id, item])).values()]
  return (
    <>
      <label>Find perfume by name or brand
        <input type="search" value={search} maxLength={100} onChange={event => setSearch(event.target.value)} />
      </label>
      <label>Perfume
        <select required value={value?.id ?? ''} onChange={event => onChange(choices.find(item => item.id === event.target.value))}>
          <option value="">Select perfume</option>
          {choices.map(item => <option key={item.id} value={item.id}>{item.name}{item.brand?.name ? ` · ${item.brand.name}` : ''}</option>)}
        </select>
      </label>
      <ReadState read={list} loading="Loading perfumes…" />
    </>
  )
}

export function MappingVolume({ perfumeId, value, onChange }) {
  const volumes = useCatalogRead(perfumeId ? `/erp/perfumes/${perfumeId}/variants` : null)
  return (
    <>
      <label>Registered volume
        <select required value={value} disabled={!volumes.data?.length} onChange={event => onChange(event.target.value)}>
          <option value="">Select volume</option>
          {volumes.data?.map(item => <option key={item.id} value={item.volume_ml}>{item.volume_ml} ml</option>)}
        </select>
      </label>
      {perfumeId && <ReadState read={volumes} loading="Loading registered variants…" />}
      {volumes.data?.length === 0 && <p>No volume variants are registered for this perfume.</p>}
    </>
  )
}

function SkuMarketplaceEvidence({ mapping }) {
  const { shop, sku } = mapping
  const path = `/erp/marketplaces/shops/${shop.id}/products/${encodeURIComponent(sku)}`
  const { data, loading, error, retry } = useCatalogRead(path)
  const [failedPhoto, setFailedPhoto] = useState(false)
  const [copyMessage, setCopyMessage] = useState('')

  async function copySku() {
    try {
      await window.navigator.clipboard.writeText(sku)
      setCopyMessage('SKU copied.')
    } catch {
      setCopyMessage('Clipboard unavailable. Select the SKU to copy it manually.')
    }
  }

  return (
    <section className="sku-evidence" aria-label="Ozon product">
      <div className="sku-evidence-heading">
        <h3>Ozon product</h3>
        <button type="button" disabled={loading} onClick={() => { setFailedPhoto(false); retry() }}>Refresh Ozon info</button>
      </div>
      <div className="matching-product">
        {data?.imageUrl && !failedPhoto
          ? <img className="matching-photo" src={data.imageUrl} alt="Ozon primary product photo"
              referrerPolicy="no-referrer" onError={() => setFailedPhoto(true)} />
          : <span className="matching-photo missing-thumb">Photo unavailable</span>}
        <div className="sku-evidence-details">
          {data?.name && <strong>{data.name}</strong>}
          {loading && <p role="status">Loading Ozon product information…</p>}
          {error && <p role="status">Ozon product information is unavailable. You can still edit the mapping.</p>}
          {data && !data.name && <p>Product title unavailable</p>}
          <dl className="matching-attributes">
            <div><dt>SKU</dt><dd>{sku} <button type="button" onClick={copySku}>Copy SKU</button></dd></div>
            {data && <>
              <div><dt>Offer ID</dt><dd>{data.offerId || 'Unavailable'}</dd></div>
              <div><dt>Marketplace status</dt><dd>{[data.productStatus, data.statusDescription].filter(Boolean).join(' · ') || 'Unavailable'}</dd></div>
              <div><dt>Archive status</dt><dd>{data.isArchived == null ? 'Unavailable' : data.isArchived ? 'Archived' : 'Not archived'}</dd></div>
              <div><dt>Ozon brand</dt><dd>{data.attributes?.brands.join(', ') || 'Unavailable'}</dd></div>
              <div><dt>Ozon volume</dt><dd>{data.attributes?.volumesMl.map(value => `${value} ml`).join(', ') || 'Unavailable'}</dd></div>
            </>}
          </dl>
          {copyMessage && <p role="status">{copyMessage}</p>}
        </div>
      </div>
    </section>
  )
}

export function SkuDialog({ perfume, mapping, defaultShopId, onClose, onSaved }) {
  const dialog = useRef(null)
  const pending = useRef(false)
  const shops = useCatalogRead('/erp/shops')
  const [target, setTarget] = useState(perfume)
  const [sku, setSku] = useState(mapping?.sku ?? '')
  const [shop, setShop] = useState(mapping?.shop.id ?? defaultShopId ?? '')
  const [volume, setVolume] = useState(String(mapping?.volume_ml ?? ''))
  const [active, setActive] = useState(mapping?.is_active ?? true)
  const [archived, setArchived] = useState(mapping?.is_archived ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unmatching, setUnmatching] = useState(false)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  const selectedShop = shops.data?.find(item => item.id === shop) ?? mapping?.shop
  const raspiv = selectedShop?.code.toLowerCase() === 'raspiv'
  const mappingLocked = mapping?.shop.code.toLowerCase() === 'raspiv'

  async function save(event) {
    event.preventDefault()
    if (pending.current || mappingLocked) return
    if (!target || !sku.trim() || !shop || !volume) {
      setError('Select a perfume, shop and registered volume, then enter the SKU.')
      return
    }
    const fields = mapping
      ? Object.fromEntries(Object.entries({
        perfume_id: target.id, volume_ml: Number(volume), is_active: active, is_archived: archived,
      }).filter(([key, value]) => value !== (key === 'perfume_id' ? perfume.id : mapping[key])))
      : { sku: sku.trim(), shop_id: shop, volume_ml: Number(volume), is_active: active, is_archived: archived }
    if (mapping && Object.keys(fields).length === 0) {
      onClose()
      return
    }
    const path = `/erp/perfumes/${mapping ? perfume.id : target.id}/skus`
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await erpApi.request(mapping ? `${path}/${mapping.id}` : path, {
        method: mapping ? 'PATCH' : 'POST',
        body: mapping ? { ...fields, expected_updated_at: mapping.updated_at } : fields,
      })
      onSaved(mapping ? 'SKU mapping updated.' : 'SKU registered.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function unmatch() {
    if (pending.current || mappingLocked) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await erpApi.request(`/erp/perfumes/${perfume.id}/skus/${mapping.id}?updated_at=${encodeURIComponent(mapping.updated_at)}`, { method: 'DELETE' })
      onSaved('SKU unlinked and available for rematching.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <dialog className="perfume-editor" ref={dialog} aria-labelledby="sku-dialog-title"
      onCancel={event => { event.preventDefault(); if (!pending.current) onClose() }}>
      <h2 id="sku-dialog-title">{mapping ? 'Edit SKU mapping' : 'Add SKU'}</h2>
      {mapping && <SkuMarketplaceEvidence mapping={mapping} />}
      {mappingLocked && <p className="mapping-warning">Website fulfillment uses this Raspiv mapping. Reassignment, status changes, and unlinking are locked here. You can refresh or copy its Ozon evidence.</p>}
      {unmatching ? (
        <>
          <p>Unlink SKU {mapping.sku} from {perfume.name} · {mapping.volume_ml} ml · {mapping.shop.name}?</p>
          <p>Confirm this SKU is clear of open fulfillment. Packaging and label generation can report it as unknown until it is matched again.</p>
          {error && <p role="alert">{error}</p>}
          <div className="editor-actions">
            <button type="button" disabled={busy} onClick={() => { setUnmatching(false); setError('') }}>Back</button>
            <button type="button" disabled={busy} onClick={unmatch}>Unlink SKU</button>
          </div>
        </>
      ) : <form onSubmit={save}>
        <p>{mapping ? `Current mapping: ${perfume.name} · ${mapping.volume_ml} ml` : `Register a SKU for ${perfume.name}.`}</p>
        <fieldset disabled={busy || mappingLocked}>
          {mapping && <PerfumePicker value={target} onChange={next => { setTarget(next); setVolume('') }} />}
          <div className="editor-grid">
            <label>Shop<select required value={shop} disabled={Boolean(mapping)} onChange={event => {
              setShop(event.target.value)
              setActive(true)
              setArchived(false)
            }}>
              <option value="">Select shop</option>
              {(mapping ? [mapping.shop] : shops.data)?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <label>SKU<input required readOnly={Boolean(mapping)} value={sku} maxLength={200} onChange={event => setSku(event.target.value)} /></label>
          </div>
          <ReadState read={shops} loading="Loading shops…" />
          <MappingVolume perfumeId={target?.id} value={volume} onChange={setVolume} />
          <div className="sku-flags">
            <label><input type="checkbox" checked={active} disabled={raspiv} onChange={event => setActive(event.target.checked)} /> Active</label>
            <label><input type="checkbox" checked={archived} disabled={raspiv} onChange={event => setArchived(event.target.checked)} /> Archived</label>
          </div>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="editor-actions">
          <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
          {mapping && <button type="button" disabled={busy || mappingLocked} onClick={() => setUnmatching(true)}>Unlink SKU</button>}
          <button className="primary" disabled={busy || mappingLocked || !target || !shop || !volume || !sku.trim()}>{busy ? 'Saving…' : 'Save SKU'}</button>
        </div>
      </form>}
    </dialog>
  )
}
