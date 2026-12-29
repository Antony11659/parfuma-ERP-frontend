import { useEffect, useState } from 'react'
import { erpApi } from './auth'
import { ReadState, useCatalogRead } from './catalogState'

export const gtinPendingMessage = 'GTIN pending — manual assignment required'
const markingEvidence = identity => identity.gtin ?? (identity.markingExempt ? '1 ml sample exemption' : gtinPendingMessage)

const path = shopId => '/erp/marketplaces/shops/' + shopId + '/publication'
const post = (url, body) => erpApi.request(url, { method: 'POST', body, timeoutMs: 540000 })

function jobStatus(job) {
  if (job.state === 'completed') return 'Completed'
  if (job.rejected) return 'Rejected'
  if (job.state === 'preflight_failed') return 'Not submitted'
  if (job.state === 'submission_uncertain') return 'Submission uncertain'
  if (['failed', 'mapping_pending'].includes(job.state) || job.bindingError) return 'Review required'
  if (job.state === 'cleanup_pending') return 'Cleanup pending'
  if (job.state === 'product_created' || job.state === 'gtin_pending') return 'Product created'
  return 'Processing'
}

function Job({ job }) {
  const fields = {
    Task: job.taskId, 'Task status': job.taskStatus,
    'Retry after': job.retryAt ? new Date(job.retryAt).toLocaleString('en-GB') : undefined,
    Product: job.productId, SKU: job.sku,
    GTIN: job.identity?.gtinPending && !job.manualGtinVerified ? gtinPendingMessage
      : job.gtin ? job.gtin + ' · verified' : job.identity?.markingExempt ? 'Exempt sample' : job.gtinAttempted ? 'Awaiting readback' : job.identity ? 'Pending' : '—',
    Barcode: job.barcodes?.join(', ') || job.barcode, Declaration: job.bindingStatus || (job.identity ? 'Pending' : '—'),
    Coverage: job.coverage, Gallery: job.gallery, Moderation: job.moderation, 'ERP mapping': job.mapping, Cleanup: job.cleanup,
  }
  return <>
    <strong>{job.offerId}</strong>
    <dl className="draft-fields">{Object.entries(fields).map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
    {job.errors.map(message => <p role={jobStatus(job) === 'Processing' ? 'status' : 'alert'} key={message}>{message}</p>)}
    {job.unconfirmedProductId && <p>Unconfirmed product · {job.unconfirmedProductId}</p>}
  </>
}

const volumes = [1, 3, 5, 10, 20, 30, 50]
const pageSize = 8
const missingGtin = job => job.identity?.gtinPending && !job.manualGtinVerified
const created = job => job.created || job.identityVerified || job.state === 'completed'

function VolumeIndicator({ volume, job }) {
  const review = job && ['Review required', 'Rejected', 'Submission uncertain', 'Not submitted'].includes(jobStatus(job))
  const state = !job ? 'empty' : review ? 'review' : job.state === 'completed' ? 'verified'
    : created(job) ? 'created' : 'processing'
  const label = volume + ' ml · ' + (job ? jobStatus(job) : 'No publication job')
  return <span className="volume-indicator" data-state={state} title={label} aria-label={label} role="img">
    {volume}<b aria-hidden="true">{{ verified: '✓', review: '!', created: '●', processing: '◌', empty: '–' }[state]}</b>
  </span>
}

export function PublicationStatus({ shopId, refresh }) {
  const read = useCatalogRead(path(shopId), true)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('All')
  const [page, setPage] = useState(0)
  const [resuming, setResuming] = useState([])
  const [error, setError] = useState('')
  async function recover({ perfumeId, volume, offerId, jobId, mapping }) {
    setResuming(ids => [...ids, jobId])
    setError('')
    try {
      const { job } = await post(path(shopId) + '/recover', { perfumeId, volume, offerId, jobId })
      if (job.mapping === 'verified' && mapping !== 'verified') refresh()
    } catch (failure) { setError(failure.message) }
    finally { setResuming(ids => ids.filter(id => id !== jobId)); read.retry() }
  }
  const jobs = read.data?.jobs ?? []
  useEffect(() => {
    if (read.loading || !jobs.some(job => job.verifying)) return
    const timer = window.setTimeout(read.retry, 2500)
    return () => window.clearTimeout(timer)
  }, [read.data, read.loading])
  if (!jobs.length) return <ReadState read={read} loading="Checking publication history…" />
  const groups = new Map()
  for (const job of jobs) {
    const name = job.offerId.replace(/\s+\d+\s*ml$/i, '')
    const key = job.perfumeId ?? name
    if (!groups.has(key)) groups.set(key, { key, name, jobs: [] })
    groups.get(key).jobs.push(job)
  }
  const fragrances = Array.from(groups.values(), group => {
    group.jobs.sort((a, b) => a.volume - b.volume)
    const pending = group.jobs.filter(missingGtin).map(j => j.volume)
    const verified = group.jobs.filter(j => j.state === 'completed').length
    return { ...group, pending, verified, count: group.jobs.filter(created).length, complete: verified === group.jobs.length }
  }).sort((a, b) => Number(a.complete) - Number(b.complete) || a.name.localeCompare(b.name, 'en'))
  const active = jobs.filter(job => job.state !== 'completed').length
  const term = query.trim().toLowerCase()
  const matches = fragrances.filter(g => g.name.toLowerCase().includes(term) &&
    (filter === 'All' || (filter === 'Active' && !g.complete) || (filter === 'Completed' && g.complete) ||
      (filter === 'GTIN pending' && g.pending.length)))
  const pages = Math.ceil(matches.length / pageSize)
  const current = Math.min(page, Math.max(0, pages - 1))
  const start = current * pageSize
  function row(job) {
    return <div key={job.jobId} className="manager-row">
      <details>
        <summary>
          <strong>{job.volume} ml</strong>
          <span className="job-label" data-state={job.rejected ? 'failed' : job.state}>{jobStatus(job)}</span>
        </summary>
        <Job job={job} />
      </details>
      {job.canResume && !['completed', 'failed', 'preflight_failed'].includes(job.state) &&
        <button disabled={resuming.includes(job.jobId)} aria-label={'Resume existing job · ' + job.offerId} onClick={() => recover(job)}>Resume</button>}
    </div>
  }
  return <details className="publication-manager">
    <summary>Publication manager <span>{groups.size} fragrances · {active} active · {jobs.length - active} completed</span></summary>
    <div className="manager-tools">
      <input type="search" placeholder="Find fragrance" aria-label="Find fragrance" value={query}
        onChange={event => { setQuery(event.target.value); setPage(0) }} />
      <select aria-label="Filter fragrances" value={filter} onChange={event => { setFilter(event.target.value); setPage(0) }}>
        {['All', 'Active', 'GTIN pending', 'Completed'].map(label => <option key={label}>{label}</option>)}
      </select>
      <button disabled={read.loading} onClick={read.retry}>Refresh status</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {matches.slice(start, start + pageSize).map(group => <details className="fragrance-jobs" key={group.key}>
      <summary>
        <span className="manager-name">{group.name}</span>
        <span className="manager-count">{group.count}/7 created <span>·</span> <em>{group.verified} verified</em></span>
        <span className="manager-volumes">{volumes.map(volume =>
          <VolumeIndicator key={volume} volume={volume} job={group.jobs.find(j => j.volume === volume)} />)}</span>
        {!!group.pending.length && <span className="manager-warning" title={gtinPendingMessage}>GTIN pending · {group.pending.join(', ')} ml</span>}
      </summary>
      {group.jobs.map(row)}
    </details>)}
    {!matches.length && <p>No matching fragrances.</p>}
    {pages > 1 && <div className="manager-pages">
      <span>{start + 1}–{Math.min(start + pageSize, matches.length)} of {matches.length}</span>
      <button disabled={!current} onClick={() => setPage(current - 1)}>Previous</button>
      <button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Next</button>
    </div>}
  </details>
}

export default function ProductPublication({ back, drafts, images, description, registry, locked, setLocked, onChange }) {
  const base = path(drafts[0].shop.id)
  const [plans, setPlans] = useState(null)
  const [progress, setProgress] = useState({})
  const [started, setStarted] = useState(false)
  const [canRecheck, setCanRecheck] = useState(false)
  const checking = Object.values(progress).some(job => job?.verifying)
  useEffect(() => {
    if (!checking) return
    const controller = new AbortController()
    let timer
    async function check() {
      try {
        const { jobs } = await erpApi.request(base, { signal: controller.signal })
        if (controller.signal.aborted) return
        setProgress(current => {
          const next = { ...current }
          for (const job of jobs) {
            if (current[job.volume]?.jobId === job.jobId) next[job.volume] = job
          }
          return next
        })
      } catch { /* The journal remains accessible from publication history. */ }
      if (!controller.signal.aborted) timer = window.setTimeout(check, 2500)
    }
    timer = window.setTimeout(check, 1500)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [base, checking])
  const [attempt, setAttempt] = useState(0)
  // A single immutable snapshot for this review. Each authorized payload checksum
  // then pins the same grouping through staging and submission.
  const first = drafts[0]
  const batch = JSON.stringify([first?.perfume.id, first?.categoryId, first?.typeId,
    first?.attributes.find(a => a.id === 85)?.dictionaryId, first?.grouping])
  const request = JSON.stringify(drafts.map(d => ({
    perfumeId: d.perfume.id, volume: d.volumeMl, offerId: d.offerId, description: d.description,
    stagingJobId: images.proof.rows[d.volumeMl]?.staging?.jobId,
  })))
  const ready = description.validation?.valid && !description.busy && registry.approved &&
    drafts.every(d => d.description && images.proof.rows[d.volumeMl]?.staging?.jobId)
  useEffect(() => {
    if (!ready || started) return
    setPlans(null)
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      const rows = []
      for (const body of JSON.parse(request)) {
        if (signal.aborted) return
        try {
          const plan = await erpApi.request(base + '/preflight', { method: 'POST', body, signal, timeoutMs: 180000 })
          const item = plan.payload?.items[0]
          const selected = registry.entries[body.volume]
          const draft = drafts.find(d => d.volumeMl === body.volume)
          const values = id => item?.attributes?.filter(a => a.id === id).flatMap(a => a.values) ?? []
          const brands = values(85)
          const groups = values(9048)
          if (plan.technicalPassed !== false && (groups.length !== 1 || brands.length !== 1 ||
              draft.grouping !== first.grouping || JSON.stringify([body.perfumeId, item.description_category_id,
                item.type_id, brands[0].dictionary_value_id, groups[0].value]) !== batch)) {
            plan.technicalPassed = false
            plan.canPrepare = false
            plan.blockers.push('Grouping changed. Prepare the selected volumes together again.')
          }
          if (plan.technicalPassed !== false && (plan.identity?.variantId !== selected.variantId || plan.identity?.gtin !== selected.gtin ||
              plan.identity?.markingExempt !== selected.markingExempt || plan.identity?.gtinPending !== selected.gtinPending ||
              item?.offer_id !== body.offerId || item?.price !== String(draft.price) ||
              plan.identity?.certificateId !== registry.certificateId)) {
            plan.technicalPassed = false
            plan.canPrepare = false
            plan.blockers.push('Product or registry verification incomplete.')
          }
          rows.push({ body, plan })
        } catch (error) {
          rows.push({ body, plan: { blockers: [error.message] } })
        }
        if (!signal.aborted) setPlans({ request, batch, rows: [...rows] })
      }
    }, 400)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [base, ready, request, batch, started, registry, attempt])
  const rows = plans?.request === request && plans.batch === batch ? plans.rows : []
  const allowed = ready && rows.length === drafts.length && rows.every(r => r.plan.canPrepare)
  async function publish() {
    if (!allowed || started || locked) return
    const summary = rows.map(({ body, plan }) => body.offerId + ' · ' + plan.identity.price + ' RUB · ' + markingEvidence(plan.identity))
    if (!window.confirm(['Publish these products to Motive Parfuma?', ...summary,
      'I confirm VAT 0, shelf life 1800 days, customs 3303001000, applicable GTINs and sample exemptions, declaration coverage, disclosures, image rights and accurate product depiction.',
      registry.registration, 'Pending checks continue independently. Failed or uncertain submissions stop the queue.'].join('\n'))) return
    setLocked(true)
    setStarted(true)
    const update = (v, value) => setProgress(p => ({ ...p, [v]: value }))
    try {
      for (const { body, plan } of rows) {
        const { volume } = body
        let submitting = false
        try {
          const reviewed = { ...body, checksum: plan.checksum, galleryChecksum: plan.galleryChecksum }
          update(volume, 'Staging and verifying images…')
          const staged = await post(base + '/prepare', { ...reviewed, complianceConfirmed: true, evidence: {
            vat: 'Owner confirmed VAT 0', shelfLife: 'Owner confirmed 1800 days', customs: 'Owner confirmed 3303001000',
            marking: markingEvidence(plan.identity), disclosures: registry.registration + ' · scope and disclosures confirmed',
            imageRights: 'Owner confirmed depiction accuracy and rights for ' + plan.galleryChecksum,
          } })
          submitting = true
          update(volume, 'Submitting and matching SKU…')
          const { job } = await post(base + '/submit', { ...reviewed, ticket: staged.ticket, confirmation: staged.confirmation })
          update(volume, job)
          if (!job.taskId || job.rejected || ['failed', 'preflight_failed', 'submission_uncertain'].includes(job.state)) break
        } catch (error) {
          update(volume, submitting ? error.message + ' Check publication history before continuing.'
            : 'No import sent for this volume. ' + error.message)
          if (!submitting && body === rows[0].body) setCanRecheck(true)
          break
        }
      }
    } finally { setLocked(false); onChange() }
  }
  const status = locked ? 'Publishing…' : started ? checking ? 'Verifying products' : 'Review results'
    : !registry.approved ? 'Declaration unverified' : !ready ? 'Preparing cards' : allowed ? 'Ready to publish'
      : rows.length < drafts.length ? 'Checking ' + (rows.length + 1) + ' of ' + drafts.length : 'Review checks'
  return <>
    <section className="product-summary">
      <div className="catalog-heading">
        <h3>Product summary</h3>
        <button disabled={description.busy || locked} onClick={back}>Change volumes</button>
      </div>
      <table>
        <thead><tr><th>Volume</th><th>Price</th><th>GTIN</th><th>Status</th></tr></thead>
        <tbody>
          {drafts.map(({ volumeMl: v, price }) => {
            const plan = rows.find(row => row.body.volume === v)?.plan
            const result = progress[v]
            const image = images.proof.rows[v]
            const entry = registry.entries[v]
            const label = typeof result === 'object' ? jobStatus(result) : result ||
              (started ? locked ? 'Queued' : 'Not submitted' : image?.error ? 'Image failed' :
                image?.gallery && !image.staging ? 'Staging unavailable' : !ready ? 'Preparing' :
                  !plan ? 'Checking…' : plan.canPrepare ? entry.gtinPending ? 'Can publish' : 'Ready' : plan.technicalPassed ? 'Locked' : 'Blocked')
            return <tr key={v}>
              <th>{v} ml</th><td>{price.toLocaleString('en')} ₽</td>
              <td>{entry.gtin || (entry.markingExempt ? 'Optional' : gtinPendingMessage)}</td>
              <td><span className="job-label" data-state={label === 'Ready' ? 'completed' : result?.state}>{label}</span></td>
            </tr>
          })}
        </tbody>
      </table>
      {!!rows.length && <details>
        <summary>Publication checks and details</summary>
        {rows.map(({ body, plan }) => <section key={body.volume}>
          <strong>{body.offerId}</strong>
          {plan.blockers.map(message => <p key={message}>{message}</p>)}
          {plan.documentation && <p>Raspiv declaration · {plan.documentation.sourceAssociation}</p>}
          {plan.checksum && <p>Payload · {plan.checksum}</p>}
          {plan.galleryChecksum && <p>Gallery · {plan.galleryChecksum}</p>}
          {progress[body.volume]?.jobId && <Job job={progress[body.volume]} />}
        </section>)}
      </details>}
    {ready && (canRecheck || (!started && rows.length === drafts.length && !allowed)) &&
      <button onClick={() => {
        setPlans(null)
        setProgress({})
        setStarted(false)
        setCanRecheck(false)
        setAttempt(n => n + 1)
      }}>Recheck availability</button>}
    </section>
    <footer className="publish-bar">
      <div role="status"><strong>{drafts.length} {drafts.length === 1 ? 'product' : 'products'} selected</strong>
        <span>{status}</span></div>
      <button className="primary" disabled={!allowed || locked || started} onClick={publish}>Publish to Ozon</button>
    </footer>
  </>
}
