import { useEffect, useRef, useState } from 'react'
import { erpApi } from './auth'

const labels = {
  'men.png': 'Men', 'women.png': 'Women', 'bottle-small.png': 'Small bottle',
  'bottle-medium.png': 'Medium bottle', 'bottle-large.png': 'Large bottle',
}
const status = row => row?.busy ? 'Generating' : row?.error ? 'Image preparation failed'
  : row?.gallery ? 'Local preview available' : 'Image missing'

export function useInfographics(drafts) {
  const [{ shop, perfume }] = drafts
  const request = useRef(null)
  const [proof, setProof] = useState({ rows: {}, assets: {} })
  useEffect(() => () => request.current?.abort(), [])

  async function generate(volumes) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    const patch = get => Object.fromEntries(volumes.map(v => [v, get(v)]))
    setProof({ ...proof, rows: { ...proof.rows, ...patch(() => ({ busy: true })) } })
    try {
      const data = await erpApi.request('/erp/marketplaces/shops/' + shop.id + '/infographics', {
        method: 'POST', body: { perfumeId: perfume.id, volumes }, signal: controller.signal, timeoutMs: 360000,
      })
      if (controller.signal.aborted) return
      if (data.errors?.length) throw Error(data.errors.join(' '))
      if (data.shopId !== shop.id || data.perfumeId !== perfume.id || !data.source?.sha256 || data.source.name !== perfume.name ||
          data.source.gender !== perfume.gender || data.templateVersion !== 1 || data.publishable !== false)
        throw Error('Draft identity changed. Prepare again.')
      const same = data.source.sha256 === proof.source?.sha256
      const rows = { ...(same ? proof.rows : {}), ...patch(v => {
        const row = data.variants.find(item => item.volume === v)
        return row?.valid && row.gallery?.length === (perfume.gender === 'U' ? 4 : 3) &&
          row.gallery.every(key => data.assets[key]?.preview)
          ? row : { error: row?.error || 'Incomplete gallery. Retry this volume.' }
      }) }
      const warnings = [...new Set([...(same ? proof.warnings : []), ...data.warnings])]
      setProof({ ...data, warnings, rows, assets: { ...(same ? proof.assets : {}), ...data.assets } })
    } catch (error) {
      if (!controller.signal.aborted)
        setProof({ ...proof, rows: { ...proof.rows, ...patch(() => ({ error: error.message })) } })
    } finally { request.current = null }
  }

  function attach(draft) {
    const row = proof.rows[draft.volumeMl]
    const previewGallery = row?.gallery?.map(key => {
      const { width, height, format } = proof.assets[key]
      return { key, width, height, format }
    })
    return { ...draft, publishable: false, previewGallery, sourceSha256: previewGallery && proof.source.sha256,
      validation: { ...draft.validation, publishable: false, imageStatus: status(row),
        blockers: [...draft.validation.blockers, ...(proof.blockers ?? []).map(message => ({ category: 'Images', message }))] } }
  }
  return { proof, generate, attach }
}

function Gallery({ volume, images, assets, close }) {
  const dialog = useRef(null)
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState(false)
  const image = assets[images[index]]
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  return (
    <dialog className="preparation proof-view" ref={dialog} aria-label="Image gallery"
      onCancel={event => { event.stopPropagation(); close() }}>
      <div className="catalog-heading">
        <strong>{volume} ml · {image.width} × {image.height} · {image.format.toUpperCase()}</strong>
        <button onClick={close}>Close preview</button>
      </div>
      <div className="match-actions">
        {images.map((key, i) => <button key={key} aria-pressed={i === index}
          onClick={() => { setIndex(i); setZoom(false) }}>{labels[key] || 'Primary'}</button>)}
        <button onClick={() => setZoom(!zoom)}>{zoom ? 'Fit image' : 'Actual size'}</button>
      </div>
      <div key={index} className="proof-scroll">
        <img className={zoom ? 'actual' : ''} src={image.preview} alt={labels[images[index]] || 'Primary infographic'} />
      </div>
    </dialog>
  )
}

export default function ProductInfographics({ drafts, source, state }) {
  const { proof, generate } = state
  const [open, setOpen] = useState(null)
  const volumes = drafts.map(d => d.volumeMl)
  const rows = Object.values(proof.rows)
  const ready = rows.filter(r => r.gallery).length
  const pending = rows.filter(r => r.busy).length
  const master = proof.source?.preview || source
  const errors = [...new Set(rows.map(r => r.error).filter(Boolean))]
  return (
    <section className="shared-description proofs" aria-label="Product infographics">
      <div className="catalog-heading">
        <h3>Product infographics</h3>
        <button className="primary" disabled={!!pending} onClick={() => generate(volumes)}>
          {pending ? 'Generating…' : ready ? 'Regenerate all' : 'Generate infographics'}
        </button>
      </div>
      <div className="proof-source">
        {master && <img src={master} alt="Source master" />}
        <div>Motive v{proof.templateVersion ?? 1} · {master ? 'Source master' : 'Master image missing'}
          <p role="status">{ready} of {volumes.length} ready · {pending ? 'Generating ' + pending + '…' : 'Temporary previews only'}</p>
          {!!pending && <progress aria-label="Generating infographics" />}
        </div>
      </div>
      <div className="proof-grid">
        {volumes.map(v => {
          const row = proof.rows[v]
          return <div key={v}>
            {row?.gallery && <button className="proof-thumb" onClick={() => setOpen(v)}>
              <img src={proof.assets[row.gallery[0]].preview} alt={v + ' ml infographic'} />
            </button>}
            <strong>{v} ml</strong>
            <span>{status(row)}</span>
            <button disabled={!!pending} onClick={() => generate([v])}>{row?.error ? 'Retry' : row?.gallery ? 'Regenerate' : 'Generate'}</button>
          </div>
        })}
      </div>
      {errors.map(error => <p role="alert" key={error}>{error}</p>)}
      <p>Public S3 image URL required · Marketplace image review required</p>
      {proof.warnings?.length > 0 && <details>
        <summary>Review warnings ({proof.warnings.length})</summary>
        {proof.warnings.map(w => <p key={w}>{w}</p>)}
      </details>}
      {open && <Gallery volume={open} images={proof.rows[open].gallery} assets={proof.assets} close={() => setOpen(null)} />}
    </section>
  )
}
