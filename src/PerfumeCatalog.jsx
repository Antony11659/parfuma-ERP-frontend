import { useCallback, useEffect, useRef, useState } from 'react'
import { Archive, ArchiveRestore, Pencil, Plus, Trash2, X } from 'lucide-react'
import { erpApi } from './auth'
import PerfumeEditor, { BrandEditor, BrandSelector } from './PerfumeEditor'
import PerfumeDeleteDialog from './PerfumeDeleteDialog'
import PerfumeArchiveDialog from './PerfumeArchiveDialog'
import { ReadState, Table, useCatalogRead } from './catalogState'
import { SkuDialog } from './SkuEditor'
import './catalog.css'

export const perfumeTabs = {
  general: 'General', 'variants-skus': 'Variants & SKUs', gtin: 'GTIN', inventory: 'Inventory (Oil)',
  pricing: 'Pricing', orders: 'Orders & Sales', images: 'Images', history: 'History',
}
const managementTabs = { variants: 'Variants', skus: 'SKUs' }
const genders = { M: 'Men', W: 'Women', U: 'Unisex' }
const dateTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })

function genderLabel(gender) {
  return genders[gender] ?? gender ?? '—'
}

function ImagePreview({ url, alt, className }) {
  const [failedUrl, setFailedUrl] = useState(null)
  return url && failedUrl !== url && /^https?:\/\//i.test(url)
    ? <img className={className} src={url} alt={alt} loading="lazy" referrerPolicy="no-referrer"
        onError={() => setFailedUrl(url)} />
    : <span className={`${className} missing-thumb`} role="img" aria-label="Image unavailable">—</span>
}

function PerfumeStatus({ perfume }) {
  return <span className={`perfume-status ${perfume.is_archived ? 'is-archived' : ''}`}>
    {perfume.is_archived ? 'Archived' : 'Active'}
  </span>
}

function CatalogSearch({ applied, query, change }) {
  const input = useRef(null)
  const [draft, setDraft] = useState({ query, value: applied })
  // Restore the URL's value on navigation without remounting the focused input.
  const value = draft.query === query ? draft.value : applied
  if (draft.query !== query) setDraft({ query, value: applied })

  useEffect(() => {
    const q = value.trim()
    if (!q || q === applied) return
    const hash = query ? `#perfumes?${query}` : '#perfumes'
    const timer = window.setTimeout(() => {
      if (window.location.hash === hash) change({ q })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [applied, change, query, value])

  function update(value) {
    const empty = !value.trim()
    setDraft({ query, value: empty ? '' : value })
    if (empty) change({ q: '' })
  }

  return (
    <div className="catalog-search">
      <label htmlFor="catalog-search">Search perfumes, brands or SKUs</label>
      <div className="catalog-search-field">
        <input id="catalog-search" ref={input} type="search" value={value} maxLength={100} placeholder="Enter a name or SKU"
          onChange={event => update(event.target.value)} />
        {value && <button type="button" aria-label="Clear search" onClick={() => {
          update('')
          input.current.focus()
        }}><X size={16} aria-hidden="true" /></button>}
      </div>
    </div>
  )
}

const sorts = [
  ['name:asc', 'Name A–Z'], ['name:desc', 'Name Z–A'], ['brand:asc', 'Brand A–Z'],
  ['brand:desc', 'Brand Z–A'], ['updated:desc', 'Recently updated'], ['updated:asc', 'Oldest updated'],
]

export function Catalog({ query }) {
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState(null)
  const [archiving, setArchiving] = useState(null)
  const [selection, setSelection] = useState(null)
  const [notice, setNotice] = useState('')
  const params = new URLSearchParams(query)
  const page = Math.max(1, Number(params.get('page')) || 1)
  const search = params.get('q') ?? ''
  const brands = useCatalogRead('/erp/brands')
  const shops = useCatalogRead('/erp/shops')
  const list = useCatalogRead(`/erp/perfumes?${params}`)
  const volumes = useCatalogRead(adding ? '/erp/volumes' : null)
  const listSuffix = query ? `?${query}` : ''
  const status = params.get('status') ?? 'active'
  const selectedIds = selection?.data === list.data ? selection?.ids : undefined
  const selected = list.data?.items.filter(perfume => !perfume.is_archived && selectedIds?.has(perfume.id)) ?? []

  function toggleSelection(id) {
    const ids = new Set(selectedIds)
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    setSelection({ data: list.data, ids })
  }

  const change = useCallback((values, targetPage = 1) => {
    const [path, currentQuery] = window.location.hash.split('?')
    if (path !== '#perfumes') return
    const next = new URLSearchParams(currentQuery)
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (targetPage > 1) next.set('page', String(targetPage))
    else next.delete('page')
    window.location.hash = next.size ? `perfumes?${next}` : 'perfumes'
  }, [])

  const totalPages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1

  return (
    <>
      <header className="catalog-heading">
        <div>
          <h1>All perfumes</h1>
          {list.data && <p role="status">{list.data.total.toLocaleString('en')} matching {list.data.total === 1 ? 'perfume' : 'perfumes'}</p>}
        </div>
        <button className="catalog-add primary" disabled={!brands.data || adding} onClick={() => {
          setNotice('')
          setAdding(true)
        }}><Plus size={18} aria-hidden="true" /> Add perfume</button>
      </header>
      {notice && <p className="catalog-note" role="status">{notice}</p>}
      {adding && !volumes.data && (
        <>
          <ReadState read={volumes} loading="Loading registered volumes…" />
          <button type="button" onClick={() => setAdding(false)}>Cancel</button>
        </>
      )}
      {adding && volumes.data && (
        <PerfumeEditor brands={brands.data} volumes={volumes.data} onClose={() => setAdding(false)}
          onBrandSaved={brands.retry} onSaved={() => {
            setAdding(false)
            setNotice('Perfume added.')
            list.retry()
          }} />
      )}
      {deleting && (
        <PerfumeDeleteDialog perfume={deleting} onClose={() => setDeleting(null)} onDeleted={() => {
          setDeleting(null)
          setNotice('Perfume deleted.')
          const remainingPage = Math.max(1, Math.ceil((list.data.total - 1) / list.data.pageSize))
          if (remainingPage < page) change({}, remainingPage)
          else list.retry()
        }} />
      )}
      {archiving && <PerfumeArchiveDialog perfumes={archiving} onClose={() => setArchiving(null)} onSaved={(message, changed) => {
        setArchiving(null)
        setSelection(null)
        setNotice(message)
        const removed = status !== 'all' ? changed : 0
        const lastPage = Math.max(1, Math.ceil((list.data.total - removed) / list.data.pageSize))
        if (lastPage < page) change({}, lastPage)
        else list.retry()
      }} />}
      {list.data?.counts && <dl className="catalog-summary">
        {[
          ['Total perfumes', list.data.counts.active + list.data.counts.archived],
          ['Active', list.data.counts.active],
          ['Archived', list.data.counts.archived],
        ].map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count.toLocaleString('en')}</dd></div>)}
      </dl>}
      <div className="catalog-controls">
        <div className="catalog-tabs" role="group" aria-label="Perfume status filter">
          {[
            ['active', 'Active'],
            ['archived', 'Archived'],
            ['all', 'All'],
          ].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={status === value}
              onClick={() => change({ status: value === 'active' ? '' : value })}>
              {label}
            </button>
          ))}
        </div>
        <CatalogSearch applied={search} query={query} change={change} />
        <div className="catalog-filters">
          <label>Brand
            <select value={params.get('brandId') ?? ''} onChange={event => change({ brandId: event.target.value })} disabled={!brands.data}>
              <option value="">All brands</option>
              {brands.data?.map(brand => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
            </select>
          </label>
          <label>Gender
            <select value={params.get('gender') ?? ''} onChange={event => change({ gender: event.target.value })}>
              <option value="">All genders</option>
              {Object.entries(genders).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Shop
            <select value={params.get('shopId') ?? ''} onChange={event => change({ shopId: event.target.value })} disabled={!shops.data}>
              <option value="">All shops</option>
              {shops.data?.map(shop => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
            </select>
          </label>
          <label>Sort by
            <select value={`${params.get('sort') ?? 'name'}:${params.get('direction') ?? 'asc'}`} onChange={event => {
              const [sort, direction] = event.target.value.split(':')
              change({ sort, direction })
            }}>
              {sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {brands.error && <ReadState read={brands} />}
        {shops.error && <ReadState read={shops} />}
      </div>
      <ReadState read={list} loading="Loading perfumes…" />
      {list.data && (
        <>
          {list.data.items.length === 0 ? (
            <p role="status">{list.data.total ? 'This page is empty.' : 'No perfumes match your search and filters.'}</p>
          ) : (
            <>
              {status !== 'archived' && <div className="catalog-bulk">
                <button type="button" disabled={!selected.length} onClick={() => setArchiving(selected)}>
                  Archive selected{selected.length ? ` (${selected.length})` : ''}
                </button>
              </div>}
              <p className="catalog-note">Oil inventory and sales modules are not connected. Unavailable values are shown as —.</p>
              <Table label="Perfume catalog" className={`perfume-catalog ${status === 'archived' ? '' : 'has-selection'}`} headings={[
                ...(status !== 'archived' ? ['Select'] : []), 'Perfume', 'Gender', 'Status', 'Variants', 'SKUs', 'Oil inventory', 'Orders (30 days)', 'Actions',
              ]}>
                {list.data.items.map(perfume => {
                  const href = `#perfumes/${perfume.id}/general${listSuffix}`
                  return (
                    <tr key={perfume.id} role="row" onClick={event => {
                      if (!event.target.closest('a, button, input')) window.location.hash = href
                    }}>
                      {status !== 'archived' && <td className="perfume-select" role="cell">{!perfume.is_archived && <input type="checkbox"
                        aria-label={`Select ${perfume.name}`} checked={selectedIds?.has(perfume.id) ?? false}
                        onChange={() => toggleSelection(perfume.id)} />}</td>}
                      <th className="perfume-title" role="rowheader" scope="row">
                        <a className="catalog-name" href={href}>
                          <ImagePreview className="catalog-thumb" url={perfume.primary_master_image?.image_url} alt="" />
                          <span className="perfume-identity">
                            <span>{perfume.name}</span>
                            <span className="perfume-brand">{perfume.brand.name}</span>
                          </span>
                        </a>
                      </th>
                      <td className="perfume-gender" role="cell"><span className="perfume-card-label" aria-hidden="true">Gender</span>{genderLabel(perfume.gender)}</td>
                      <td className="perfume-status-cell" role="cell"><PerfumeStatus perfume={perfume} /></td>
                      <td className="perfume-variants" role="cell"><span className="perfume-card-label" aria-hidden="true">Variants</span>{perfume.variant_count}</td>
                      <td className="perfume-skus" role="cell"><span className="perfume-card-label" aria-hidden="true">SKUs</span>{perfume.sku_count}</td>
                      <td className="perfume-oil" role="cell"><span className="perfume-card-label" aria-hidden="true">Oil inventory</span>—</td>
                      <td className="perfume-orders" role="cell"><span className="perfume-card-label" aria-hidden="true">Orders (30 days)</span>—</td>
                      <td className="perfume-actions-cell" role="cell">
                        <div className="catalog-actions">
                          <button type="button" aria-label={`${perfume.is_archived ? 'Restore' : 'Archive'} ${perfume.name}`}
                            title={perfume.is_archived ? 'Restore perfume' : 'Archive perfume'} onClick={() => setArchiving([perfume])}>
                            {perfume.is_archived ? <ArchiveRestore size={18} aria-hidden="true" /> : <Archive size={18} aria-hidden="true" />}
                          </button>
                          <button className="perfume-delete-action" type="button" aria-label={`Delete ${perfume.name}`} title="Check deletion dependencies" onClick={() => {
                            setNotice('')
                            setDeleting(perfume)
                          }}>
                            <Trash2 size={18} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </Table>
            </>
          )}
          {(list.data.total > 0 || page > 1) && (
            <nav className="catalog-pagination" aria-label="Perfume pagination">
              <button disabled={page <= 1} onClick={() => change({}, page > totalPages ? totalPages : page - 1)}>Previous</button>
              <span>Page {page} of {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => change({}, page + 1)}>Next</button>
            </nav>
          )}
        </>
      )}
    </>
  )
}

function VariantDialog({ path, action, options, onClose, onSaved }) {
  const variant = action.variant
  const remove = action.kind === 'delete'
  const title = { add: 'Add variant', edit: 'Edit variant', delete: 'Delete variant' }[action.kind]
  const [volume, setVolume] = useState(String(variant?.volume_ml ?? ''))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const dialog = useRef(null)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (pending.current) return
    const selectedVolume = Number(volume)
    if (!remove && (!options.includes(selectedVolume) || selectedVolume === variant?.volume_ml)) {
      setError('Select a different available volume.')
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    const method = remove ? 'DELETE' : variant ? 'PATCH' : 'POST'
    try {
      await erpApi.request(variant ? `${path}/${variant.id}` : path, {
        method, body: remove ? undefined : { volume_ml: selectedVolume },
      })
    } catch (failure) {
      setError(failure.message)
      return
    } finally {
      pending.current = false
      setBusy(false)
    }
    onSaved({ add: 'Variant added.', edit: 'Variant updated.', delete: 'Variant deleted.' }[action.kind])
  }

  return (
    <dialog ref={dialog} className="perfume-editor variant-dialog" aria-labelledby="variant-dialog-title" onCancel={event => {
      event.preventDefault()
      if (!pending.current) onClose()
    }}>
      <h2 id="variant-dialog-title">{title}</h2>
      <form onSubmit={submit}>
        {remove ? <p>Delete the {variant.volume_ml} ml variant? This action cannot be undone.</p> : (
          <label>Registered volume
            <select required value={volume} disabled={busy} onChange={event => {
              setVolume(event.target.value)
              setError('')
            }}>
              <option value="">Select a volume</option>
              {options.map(option => <option key={option} value={option}>{option} ml</option>)}
            </select>
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="editor-actions">
          <button type="button" onClick={onClose} disabled={busy} autoFocus={remove}>Cancel</button>
          <button className={remove ? 'variant-delete' : 'primary'}
            disabled={busy || (!remove && (!volume || Number(volume) === variant?.volume_ml))}>
            {busy ? (remove ? 'Deleting…' : 'Saving…') : (remove ? 'Delete variant' : 'Save variant')}
          </button>
        </div>
      </form>
    </dialog>
  )
}

function Variants({ items, path, onSaved }) {
  const volumes = useCatalogRead('/erp/volumes')
  const [action, setAction] = useState(null)
  const registered = volumes.data?.map(item => item.volume_ml) ?? []
  const used = new Set(items.map(item => item.volume_ml))
  const available = registered.filter(volume => !used.has(volume))
  const activeVolume = action?.variant?.volume_ml
  const options = activeVolume === undefined ? available : [...available, activeVolume].sort((a, b) => a - b)

  return (
    <>
      <div className="variant-toolbar">
        <p>Variants used by historical orders or marketplace SKU mappings cannot be changed or deleted.</p>
        <button className="catalog-add primary" type="button" disabled={!available.length}
          onClick={() => setAction({ kind: 'add' })}><Plus size={18} aria-hidden="true" /> Add variant</button>
      </div>
      <ReadState read={volumes} loading="Loading registered volumes…" />
      {volumes.data && !available.length && <p className="catalog-note">All registered volumes are already in use for this perfume.</p>}
      {items.length ? (
        <Table label="Volume variants" headings={['Variant ID', 'Volume', 'Actions']}>
          {items.map(variant => (
            <tr key={variant.id}>
              <th scope="row">{variant.id}</th><td>{variant.volume_ml} ml</td>
              <td><div className="catalog-actions">
                <button type="button" disabled={!available.length} onClick={() => setAction({ kind: 'edit', variant })}
                  aria-label={`Edit ${variant.volume_ml} ml variant`} title="Edit"><Pencil size={18} aria-hidden="true" /></button>
                <button type="button" onClick={() => setAction({ kind: 'delete', variant })}
                  aria-label={`Delete ${variant.volume_ml} ml variant`} title="Delete"><Trash2 size={18} aria-hidden="true" /></button>
              </div></td>
            </tr>
          ))}
        </Table>
      ) : <p>No volume variants are registered.</p>}
      {action && <VariantDialog path={path} action={action} options={options} onClose={() => setAction(null)}
        onSaved={message => { setAction(null); onSaved(message) }} />}
    </>
  )
}

function SkuMappings({ items, perfume, onSaved }) {
  const [shopId, setShop] = useState('')
  const [volume, setVolume] = useState('')
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState(null)
  const shops = useCatalogRead('/erp/shops')
  const shopOptions = shops.data ?? [...new Map(items.map(item => [item.shop.id, item.shop])).values()]
  const volumes = [...new Set(items.map(item => item.volume_ml))].sort((a, b) => a - b)
  const filtered = items.filter(item => (
    (!shopId || item.shop.id === shopId)
    && (!volume || item.volume_ml === Number(volume))
    && (!status || (status === 'archived' ? item.is_archived : !item.is_archived && item.is_active === (status === 'active')))
    && item.sku.toLowerCase().includes(query.trim().toLowerCase())
  ))

  return (
    <>
      <div className="variant-toolbar">
        <p>Add, correct, reassign or unlink internal SKU mappings.</p>
        <button className="catalog-add primary" type="button" onClick={() => setEditor({})}><Plus size={18} aria-hidden="true" /> Add SKU</button>
      </div>
      <div className="catalog-filters sku-filters">
        <label>Search SKU<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label>Shop
          <select value={shopId} onChange={event => setShop(event.target.value)}>
            <option value="">All shops</option>
            {shopOptions.map(shop => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
          </select>
        </label>
        <label>Volume
          <select value={volume} onChange={event => setVolume(event.target.value)}>
            <option value="">All volumes</option>
            {volumes.map(value => <option key={value} value={value}>{value} ml</option>)}
          </select>
        </label>
        <label>Status
          <select value={status} onChange={event => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            <option value="active">Active</option><option value="inactive">Inactive</option><option value="archived">Archived</option>
          </select>
        </label>
      </div>
      {shops.error && <ReadState read={shops} />}
      {filtered.some(item => item.ambiguous) && (
        <p className="mapping-warning">Mapping ambiguity. Multiple active, non-archived SKUs share a shop and volume for this perfume.</p>
      )}
      {items.some(item => item.shop.code.toLowerCase() === 'raspiv') && (
        <p className="catalog-note">Existing Raspiv mappings are locked for website fulfillment.</p>
      )}
      {filtered.length ? (
        <Table label="Marketplace SKU mappings" headings={['Marketplace', 'Shop', 'SKU', 'Volume', 'Active', 'Archived', 'Mapping', 'Actions']}>
          {filtered.map(item => (
            <tr key={item.id}>
              <td>{item.shop.marketplace}</td><td>{item.shop.name}</td><th scope="row">{item.sku}</th>
              <td>{item.volume_ml} ml</td><td>{item.is_active ? 'Yes' : 'No'}</td><td>{item.is_archived ? 'Yes' : 'No'}</td>
              <td>{item.ambiguous ? <span className="mapping-warning">Ambiguous</span> : '—'}</td>
              <td><div className="catalog-actions">
                <button type="button" aria-label={`Edit SKU ${item.sku}`} title={item.shop.code.toLowerCase() === 'raspiv' ? 'View Ozon evidence and fulfillment restrictions' : 'Correct or reassign this mapping'}
                  disabled={item.shop.marketplace.toLowerCase() !== 'ozon'}
                  onClick={() => setEditor({ mapping: item })}><Pencil size={18} aria-hidden="true" /></button>
              </div></td>
            </tr>
          ))}
        </Table>
      ) : <p role="status">{items.length ? 'No SKU mappings match these filters.' : 'No SKU mappings are registered.'}</p>}
      {editor && <SkuDialog perfume={perfume} mapping={editor.mapping} defaultShopId={shopId} onClose={() => setEditor(null)}
        onSaved={message => { setEditor(null); onSaved(message) }} />}
    </>
  )
}

function RegisteredImages({ items, perfumeName }) {
  if (!items.length) return <p>No master images are registered for this perfume.</p>

  return (
    <div className="catalog-images">
      {items.map(image => (
        <article key={image.id} className="catalog-image">
          <ImagePreview className="master-preview" url={image.image_url} alt={`Master image for ${perfumeName}`} />
          <dl className="catalog-fields">
            <div><dt>Image ID</dt><dd>{image.id}</dd></div>
            <div><dt>Type</dt><dd>{image.image_type}</dd></div>
            <div><dt>Primary</dt><dd>{image.is_primary ? 'Yes' : 'No'}</dd></div>
            <div><dt>Sort order</dt><dd>{image.sort_order}</dd></div>
            <div><dt>Dimensions</dt><dd>{image.width_px} × {image.height_px} px</dd></div>
            <div><dt>Size</dt><dd>{image.size_bytes.toLocaleString('en')} bytes</dd></div>
            <div><dt>MIME type</dt><dd>{image.mime_type}</dd></div>
            <div><dt>Storage key</dt><dd>{image.storage_key}</dd></div>
          </dl>
        </article>
      ))}
    </div>
  )
}

function generalFields(perfume) {
  return {
    name: perfume.name,
    brand_id: perfume.brand_id ?? perfume.brand.id,
    gender: perfume.gender ?? '',
    fragrance_family: perfume.fragrance_family ?? '',
  }
}

function useWorkspaceExitWarning(id, dirty, pending, exitApproved) {
  useEffect(() => {
    const prefix = `#perfumes/${id}`
    let acceptedHash = window.location.hash
    const staysInWorkspace = hash => hash.split('?')[0] === prefix || hash.startsWith(`${prefix}/`)
    const allowExit = () => exitApproved.current || !pending && (!dirty || window.confirm('Discard unsaved perfume changes?'))

    function click(event) {
      const link = event.target.closest('a[href^="#"]')
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
        || staysInWorkspace(link.hash)) return
      if (!allowExit()) event.preventDefault()
      else acceptedHash = link.hash
    }

    function hashChange() {
      const hash = window.location.hash
      if (hash === acceptedHash) return
      if (staysInWorkspace(hash) || allowExit()) acceptedHash = hash
      else window.history.replaceState(window.history.state, '', acceptedHash)
    }

    function beforeUnload(event) {
      if (!dirty && !pending) return
      event.preventDefault()
      event.returnValue = ''
    }

    function signOut(event) {
      if (!allowExit()) event.preventDefault()
    }

    document.addEventListener('click', click)
    window.addEventListener('erp:sign-out', signOut)
    window.addEventListener('hashchange', hashChange, true)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      document.removeEventListener('click', click)
      window.removeEventListener('erp:sign-out', signOut)
      window.removeEventListener('hashchange', hashChange, true)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [id, dirty, pending, exitApproved])
}

function PerfumeWorkspace({ perfume: initial, path, tab, suffix }) {
  const id = initial.id
  const [saved, setSaved] = useState(() => generalFields(initial))
  const [draft, setDraft] = useState(saved)
  const [savedAt, setSavedAt] = useState(null)
  const [archived, setArchived] = useState(initial.is_archived)
  const [localBrands, setLocalBrands] = useState([])
  const [brandMode, setBrandMode] = useState('')
  const [busy, setBusy] = useState('')
  const [feedback, setFeedback] = useState(null)
  const [action, setAction] = useState('')
  const exitApproved = useRef(false)
  const brands = useCatalogRead('/erp/brands', true)
  const variants = useCatalogRead(`${path}/variants`, true)
  const skus = useCatalogRead(`${path}/skus`, true)
  const images = useCatalogRead(`${path}/images`, true)
  const primaryImage = images.data?.find(image => image.is_primary)
  const choices = [...new Map([initial.brand, ...(brands.data ?? []), ...localBrands]
    .map(brand => [brand.id, brand])).values()].sort((a, b) => a.name.localeCompare(b.name))
  const selectedBrand = choices.find(brand => brand.id === draft.brand_id)
  const savedBrand = choices.find(brand => brand.id === saved.brand_id)
  const perfume = { ...initial, name: saved.name, brand: savedBrand, is_archived: archived }
  const values = { ...draft, name: draft.name.trim(), fragrance_family: draft.fragrance_family.trim() }
  const changes = Object.fromEntries(Object.entries(values)
    .filter(([field, value]) => value !== saved[field])
    .map(([field, value]) => [field, value || null]))
  const dirty = Object.keys(changes).length > 0
  useWorkspaceExitWarning(id, dirty || Boolean(brandMode), Boolean(busy), exitApproved)
  const href = key => `#perfumes/${id}/${key}${suffix}`
  const inManagement = tab === 'variants-skus' || Object.hasOwn(managementTabs, tab)
  const catalogHref = `#perfumes${suffix}`

  function change(field, value) {
    setDraft(current => ({ ...current, [field]: value }))
    setFeedback(null)
  }

  async function save(event) {
    event.preventDefault()
    if (!dirty || busy || brandMode) return
    if (!values.name || !values.brand_id) {
      setFeedback({ error: true, message: 'Enter a perfume name and select a brand.' })
      return
    }
    setBusy('general')
    setFeedback(null)
    try {
      const updated = await erpApi.request(path, { method: 'PATCH', body: changes })
      const fields = generalFields(updated)
      setSaved(fields)
      setDraft(fields)
      setSavedAt(updated.updated_at)
      setFeedback({ message: 'Perfume changes saved.' })
    } catch (error) {
      setFeedback({ error: true, message: error.message })
    } finally {
      setBusy('')
    }
  }

  async function saveBrand(body) {
    if (busy) return
    const editing = brandMode === 'edit'
    setBusy('brand')
    setFeedback(null)
    try {
      const brand = await erpApi.request(editing ? `/erp/brands/${draft.brand_id}` : '/erp/brands', {
        method: editing ? 'PATCH' : 'POST', body,
      })
      setLocalBrands(current => [...current, brand])
      change('brand_id', brand.id)
      setBrandMode('')
      setFeedback({ message: editing ? 'Shared brand updated.' : 'Brand created. Save changes to assign it to this perfume.' })
      brands.retry()
    } catch (error) {
      setFeedback({ error: true, message: error.message })
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      <header className="perfume-workspace-header">
        <a className="catalog-link" href={catalogHref}>← Back to catalog</a>
        <div className="perfume-workspace-title">
          <ImagePreview className="workspace-thumb" url={primaryImage?.image_url} alt={`Primary image for ${saved.name}`} />
          <div className="workspace-identity">
            <h1>{saved.name}</h1>
            <p>{savedBrand?.name} <span>· Internal ID {id}</span></p>
            <PerfumeStatus perfume={perfume} />
          </div>
          <div className="workspace-save">
            <span className={dirty || brandMode ? 'workspace-dirty' : ''} role="status">
              {dirty || brandMode ? 'Unsaved changes' : 'No unsaved changes'}
            </span>
            <button type="submit" form="perfume-general-form" className="primary" disabled={!dirty || Boolean(busy || brandMode)}>
              {busy === 'general' ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </header>
      {feedback && <p className="workspace-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
      <nav className="catalog-tabs workspace-tabs" aria-label="Perfume workspace">
        {Object.entries(perfumeTabs).map(([key, label]) => (
          <a key={key} href={href(key)} aria-current={(key === tab || (key === 'variants-skus' && inManagement)) ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
      <section hidden={tab !== 'general'} className="workspace-general" aria-label="General">
        <form id="perfume-general-form" onSubmit={save} noValidate>
          <h2>General</h2>
          <fieldset className="workspace-fields" disabled={Boolean(busy)}>
            <label>Perfume name<input required maxLength={200} value={draft.name} onChange={event => change('name', event.target.value)} /></label>
            <BrandSelector key={localBrands.length} choices={choices} brandId={draft.brand_id}
              onChange={value => change('brand_id', value)} disabled={Boolean(brandMode)} />
            <ReadState read={brands} loading="Loading brands…" />
            <div className="workspace-brand-actions">
              <button type="button" disabled={Boolean(brandMode)} onClick={() => setBrandMode('add')}>Add brand</button>
              <button type="button" disabled={!selectedBrand || Boolean(brandMode)} onClick={() => setBrandMode('edit')}>Edit shared brand</button>
            </div>
            {brandMode && <BrandEditor brand={brandMode === 'edit' ? selectedBrand : null} busy={busy === 'brand'}
              onClose={() => { setBrandMode(''); setFeedback(null) }} onSave={saveBrand} />}
            <div className="editor-grid">
              <label>Gender<select value={draft.gender} onChange={event => change('gender', event.target.value)}>
                <option value="">Unspecified</option>
                {draft.gender && !Object.hasOwn(genders, draft.gender) && <option value={draft.gender}>{draft.gender}</option>}
                {Object.entries(genders).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label>Fragrance family<input maxLength={200} value={draft.fragrance_family} onChange={event => change('fragrance_family', event.target.value)} /></label>
            </div>
            <label>Season<input disabled placeholder="Unavailable in the catalog API" /></label>
            <label>Description<textarea disabled placeholder="Unavailable in the catalog API" rows={3} /></label>
          </fieldset>
        </form>
        <aside className="workspace-record">
          <h2>Catalog record</h2>
          <dl className="catalog-fields">
            {[
              ['Variants', variants.data?.length ?? '—'],
              ['SKUs', skus.data?.length ?? '—'],
              ['Registered images', images.data?.length ?? '—'],
              ['Updated', dateTime.format(new Date(savedAt ?? perfume.updated_at))],
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          <a className="catalog-link" href={href('images')}>View registered images</a>
          <div className="workspace-record-actions">
            <button type="button" disabled={Boolean(busy)} onClick={() => setAction('archive')}>
              {perfume.is_archived ? 'Restore perfume' : 'Archive perfume'}
            </button>
            <button type="button" className="variant-delete" disabled={Boolean(busy)} onClick={() => setAction('delete')}>Delete perfume</button>
          </div>
        </aside>
      </section>
      {action === 'archive' && <PerfumeArchiveDialog perfumes={[perfume]} onClose={() => setAction('')} onSaved={message => {
        setAction('')
        setFeedback({ message })
        setArchived(!archived)
      }} />}
      {action === 'delete' && <PerfumeDeleteDialog perfume={perfume} onClose={() => setAction('')}
        onDeleted={() => {
          exitApproved.current = true
          window.location.hash = catalogHref
        }} />}
      {inManagement && (
        <>
          <nav className="workspace-subtabs" aria-label="Variants and SKUs">
            {Object.entries(managementTabs).map(([key, label]) => (
              <a className="catalog-link" key={key} href={href(key)}
                aria-current={(key === tab || (key === 'skus' && tab === 'variants-skus')) ? 'page' : undefined}>{label}</a>
            ))}
          </nav>
          {tab !== 'variants' ? (
            <>
              <ReadState read={skus} loading="Loading SKUs…" />
              {skus.data && <SkuMappings items={skus.data} perfume={perfume} onSaved={message => {
                setFeedback({ message })
                skus.retry()
              }} />}
            </>
          ) : (
            <>
              <ReadState read={variants} loading="Loading variants…" />
              {variants.data && <Variants items={variants.data} path={`${path}/variants`} onSaved={message => {
                setFeedback({ message })
                variants.retry()
                skus.retry()
              }} />}
            </>
          )}
        </>
      )}
      {tab === 'images' && (
        <>
          <a className="catalog-link" href="#image-library">Open Image library</a>
          <ReadState read={images} loading="Loading images…" />
          {images.data && <RegisteredImages items={images.data} perfumeName={saved.name} />}
        </>
      )}
      {!inManagement && tab !== 'general' && tab !== 'images' && (
        <section className="workspace-placeholder">
          <h2>{perfumeTabs[tab]}</h2>
          <p>This section will be available when its module is connected.</p>
        </section>
      )}
    </>
  )
}

export function PerfumeDetails({ id, tab, listQuery }) {
  const path = `/erp/perfumes/${id}`
  const details = useCatalogRead(path)
  const suffix = listQuery ? `?${listQuery}` : ''
  return (
    <>
      <ReadState read={details} loading="Loading perfume…" />
      {details.data
        ? <PerfumeWorkspace perfume={details.data} path={path} tab={tab} suffix={suffix} />
        : <a className="catalog-link" href={`#perfumes${suffix}`}>← Back to catalog</a>}
    </>
  )
}
