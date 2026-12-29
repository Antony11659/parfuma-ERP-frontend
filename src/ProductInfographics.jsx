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

  const path = '/erp/marketplaces/shops/' + shop.id + '/infographics'
  const jobs = path + '/' + perfume.id + '/jobs/'
  const cacheKey = "split-" + jobs + drafts.map(d => d.volumeMl).join('-')
  const [saved, setSaved] = useState(() => {
    try { return window.sessionStorage.getItem(cacheKey) } catch { return null }
  })
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  const job = proof.staging
  const working = sending || job?.status === 'staging'

  const [expiredJob, setExpiredJob] = useState(null)
  useEffect(() => {
    if (!job) return
    const timer = window.setTimeout(() => setExpiredJob(job.expiresAt), Math.max(0, Date.parse(job.expiresAt) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [job?.jobId, job?.expiresAt])
  const expired = job && (job.expired || expiredJob === job.expiresAt)
  const verified = job?.status === 'staged' && !expired && !working

  function update(next) {
    setProof(current => current.staging?.jobId === next.jobId ? { ...current, staging: next } : current)
  }

  useEffect(() => {
    if (!working || !job) return
    const controller = new AbortController()
    let timer
    async function poll() {
      try {
        const next = await erpApi.request(jobs + job.jobId, { signal: controller.signal })
        if (controller.signal.aborted) return
        if (!sending || next.status !== 'generated') update(next)
        if (!sending && next.status !== 'staging') return
      } catch {
        if (controller.signal.aborted) return
        if (!sending) {
          setNotice('Could not refresh upload progress. Retry to check the retained job.')
          setProof(current => ({ ...current, staging: { ...current.staging, status: 'failed' } }))
          return
        }
      }
      timer = window.setTimeout(poll, 1200)
    }
    timer = window.setTimeout(poll, 650)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [jobs, job?.jobId, working, sending])

  async function stage() {
    if (request.current || working || !job) return
    const controller = new AbortController()
    request.current = controller
    setSending(true)
    setNotice('')
    try {
      const next = await erpApi.request(jobs + job.jobId, {
        method: 'POST', signal: controller.signal, timeoutMs: 540000,
      })
      if (!controller.signal.aborted) update(next)
    } catch (error) {
      if (!controller.signal.aborted) setNotice('Check staging status before retrying. ' + error.message)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setSending(false)
    }
  }

  async function generate(volumes, restore = false, masterUrl) {
    if (request.current || working) return
    setNotice('')
    const controller = new AbortController()
    request.current = controller
    const patch = get => Object.fromEntries(volumes.map(v => [v, get(v)]))
    setProof({ ...proof, rows: { ...proof.rows, ...patch(() => ({ busy: true })) } })
    try {
      const data = restore
        ? await erpApi.request(jobs + saved + '/preview', { signal: controller.signal, timeoutMs: 60000 })
        : await erpApi.request(path, {
          method: 'POST', body: { perfumeId: perfume.id, volumes, separateVolumes: true },
          signal: controller.signal, timeoutMs: 360000,
        })
      if (controller.signal.aborted) return
      if (data.errors?.length) throw Error(data.errors.join(' '))
      if (data.shopId !== shop.id || data.perfumeId !== perfume.id || !data.source?.sha256 || data.source.name !== perfume.name ||
          data.source.gender !== perfume.gender || data.templateVersion !== 1 || data.publishable !== false)
        throw Error('Draft identity changed. Prepare again.')
      if (restore && (data.staging.jobId !== saved || data.variants.some(v => !volumes.includes(v.volume))))
        throw Error('This saved gallery belongs to another selection.')
      if (restore && masterUrl && !masterUrl.endsWith('master-v1-' + data.source.sha256 + '.webp'))
        throw Error('The master image has changed. Generate a new gallery.')
      if (data.staging) {
        try { window.sessionStorage.setItem(cacheKey, data.staging.jobId) } catch { /* Optional tab recovery. */ }
        setSaved(null)
      }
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
      if (restore && !controller.signal.aborted) setSaved(null)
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
    const staged = verified && Date.parse(job.expiresAt) > Date.now() &&
      job.volumes.includes(draft.volumeMl) && previewGallery
    return { ...draft, stagingJobId: staged ? job.jobId : undefined, publishable: false, previewGallery, sourceSha256: previewGallery && proof.source.sha256,
      validation: { ...draft.validation, publishable: false, imageStatus: staged ? 'Public URLs verified · Review required' : status(row),
        blockers: [...draft.validation.blockers, ...(proof.blockers ?? []).filter(message => !staged || message !== 'Public S3 image URL required').map(message => ({ category: 'Images', message }))] } }
  }
  return { proof, generate, attach, stage, update, working, notice, saved, expired, verified }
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
  const { proof, generate, stage, working, notice, saved, expired, verified } = state
  const job = proof.staging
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
        <h3>Gallery · {ready}/{volumes.length}</h3>
        <button disabled={!!pending || working} onClick={() => generate(volumes)}>
          {pending ? 'Generating…' : ready ? 'Regenerate all' : 'Generate infographics'}
        </button>
      </div>
      <div className="proof-grid">
        {volumes.map(v => {
          const row = proof.rows[v]
          return <div key={v}>
            {row?.gallery && <button className="proof-thumb" onClick={() => setOpen(v)}>
              <img src={proof.assets[row.gallery[0]].preview} alt={v + ' ml infographic'} />
            </button>}
            <strong>{v} ml</strong>
            {!row?.gallery && <span>{status(row)}</span>}
          </div>
        })}
      </div>
      <details>
        <summary>Image settings and sources</summary>
      <div className="proof-source">
        {master && <img src={master} alt="Source master" />}
        <div>Motive v{proof.templateVersion ?? 1} · {master ? 'Source master' : 'Master image missing'}
          <p role="status">{ready} of {volumes.length} ready · {pending ? 'Generating ' + pending + '…' : 'Temporary previews only'}</p>
          {!!pending && <progress aria-label="Generating infographics" />}
        </div>
      </div>
        {volumes.map(v => {
          const row = proof.rows[v]
          return <div key={v} className="catalog-heading">
            <span>{v} ml · {status(row)}</span>
            <button disabled={!!pending || working} onClick={() => generate([v])}>{row?.error ? 'Retry' : row?.gallery ? 'Regenerate' : 'Generate'}</button>
          </div>
        })}
      </details>
      {errors.map(error => <p role="alert" key={error}>{error}</p>)}
      {saved && !job && !pending && <button onClick={() => generate(volumes, true, source)}>Restore temporary previews</button>}
      {job && !pending && <details><summary>Image staging</summary><div className="proof-staging">
        <div className="catalog-heading">
          <strong role="status">{working ? 'Staging images…' : expired ? 'Expired · Regenerate images'
            : verified ? 'Public URLs verified' : job.status === 'failed' ? 'Staging failed' : 'Local previews available'}</strong>
          {!verified && !expired && <button disabled={working || !job.configured || ready !== volumes.length ||
            job.volumes.length !== volumes.length || !volumes.every(v => job.volumes.includes(v))}
            onClick={stage}>{job.status === 'failed' ? 'Retry failed uploads' : 'Stage images on S3'}</button>}
        </div>
        <p>{job.uniqueImages} unique images · {job.assignments} gallery assignments</p>
        <p>S3 uploads {job.uploaded}/{job.uniqueImages} · Public URLs verified {job.verified}/{job.uniqueImages}</p>
        {working && <progress aria-label="Image transfer" value={job.uploaded + job.verified} max={2 * job.uniqueImages} />}
        <p>Staging deadline {new Date(job.expiresAt).toLocaleString('en-GB', { timeZoneName: 'short' })}</p>
        {!working && job.error && <p role="alert">{job.error}</p>}
        {ready === volumes.length && job.volumes.length !== volumes.length && <p>Regenerate all volumes to stage a complete gallery.</p>}
        {!verified && !expired && !working && <p>Staging makes images accessible to anyone with the link.</p>}
      </div></details>}
      {notice && <p role="alert">{notice}</p>}

      {proof.warnings?.length > 0 && <details>
        <summary>Review warnings ({proof.warnings.length})</summary>
        {proof.warnings.map(w => <p key={w}>{w}</p>)}
      </details>}
      {open && <Gallery volume={open} images={proof.rows[open].gallery} assets={proof.assets} close={() => setOpen(null)} />}
    </section>
  )
}
