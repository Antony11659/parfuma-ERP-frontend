import { useEffect, useRef, useState } from 'react'
import { erpApi } from './auth'
import { ReadState, useCatalogRead } from './catalogState'

const path = shopId => '/erp/marketplaces/shops/' + shopId + '/publication'

function Fields({ entries }) {
  return <dl className="draft-fields">{Object.entries(entries).map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
}

export function PublicationStatus({ shopId, showEmpty = false }) {
  const read = useCatalogRead(path(shopId))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const job = read.data?.job
  async function recover() {
    setBusy(true)
    setError('')
    try {
      await erpApi.request(path(shopId) + '/recover', {
        method: 'POST', timeoutMs: 360000, body: { perfumeId: '27', volume: 10, jobId: job.jobId },
      })
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false); read.retry() }
  }
  if (!job) return read.data && showEmpty ? <p>No publication job for this staff account</p>
    : <ReadState read={read} loading="Checking publication status…" />
  return (
    <section className="shared-description">
      <div className="catalog-heading"><h3>{job.offerId} · {job.state.replaceAll('_', ' ')}</h3>
        <button disabled={busy} onClick={read.retry}>Refresh status</button></div>
      <Fields entries={{ Job: job.jobId, Task: job.taskId, Product: job.productId, SKU: job.sku,
        Barcode: job.barcodes?.join(', ') || job.barcode, Moderation: job.moderation, Validation: job.validation,
        Gallery: job.gallery, Cleanup: job.cleanup, 'Unconfirmed match': job.unconfirmedProductId }} />
      {job.canResume && !['completed', 'failed', 'preflight_failed'].includes(job.state) &&
        <div className="match-actions">
          <button disabled={busy} onClick={recover}>{busy ? 'Checking…' : 'Resume existing job'}</button>
          <span>May generate a missing barcode or clean verified images. Never repeats the import.</span>
        </div>}
      {error && <p role="alert">{error}</p>}
      {job.errors.map(message => <p role="alert" key={message}>{message}</p>)}
    </section>
  )
}

const statement = 'Create exactly one product in Motive Parfuma: Fruits of the Musk 10 ml for 6,888 RUB.'
const requirements = [
  ['vat', 'VAT', 'Not subject · “0”', 'Tax treatment for this sale'],
  ['shelfLife', 'Shelf life', '1,800 days', 'Basis for the declared shelf life'],
  ['customs', 'Customs', '3303001000 · Духи.', 'Classification for this product'],
  ['marking', 'Mandatory marking', null, 'Registered GTIN · Data Matrix codes requested at order time, outside card creation'],
  ['disclosures', 'Product disclosures', 'Russian description · 4191', 'Required product and marketplace disclosures'],
  ['imageRights', 'Image rights', 'Four approved images', 'Usage rights, printed quantities and visible branding'],
]

function Review({ draft, images, description }) {
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [evidence, setEvidence] = useState({})
  const [accepted, setAccepted] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [revision, setRevision] = useState(0)
  const [expired, setExpired] = useState(false)
  const controller = useRef(null)
  const { proof } = images
  const row = proof.rows[10]
  const shop = draft.shop.id
  const status = useCatalogRead(path(shop))
  const ready = result?.ticket && result.publicVerified && result.confirmation === statement && !expired
  const complete = requirements.every(([key]) => evidence[key]?.trim().length >= 8)
  const locked = !!busy || images.working || description.busy
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (!result?.ticket) return
    const timeout = window.setTimeout(() => setExpired(true), Math.max(0, Date.parse(result.expiresAt) - Date.now()))
    return () => window.clearTimeout(timeout)
  }, [result])

  async function run(action) {
    if (controller.current || locked) return
    const request = new AbortController()
    controller.current = request
    setBusy(action)
    setError('')
    const body = { perfumeId: draft.perfume.id, volume: draft.volumeMl, description: draft.description || '',
      stagingJobId: row?.gallery ? proof.staging?.jobId : undefined }
    if (action !== 'preflight') Object.assign(body, { checksum: result.checksum, galleryChecksum: result.galleryChecksum })
    if (action === 'prepare') Object.assign(body, { evidence, complianceConfirmed: accepted })
    if (action === 'submit') Object.assign(body, { ticket: result.ticket, confirmation: statement })
    setConfirmed(false)
    setExpired(false)
    setResult(null)
    try {
      const response = await erpApi.request(path(shop) + '/' + action, {
        method: 'POST', signal: request.signal, timeoutMs: 540000, body,
      })
      if (request.signal.aborted) return
      if (action !== 'submit') {
        setResult(response)
        if (response.stagingStatus) images.update(response.stagingStatus)
      }
    } catch (failure) {
      if (!request.signal.aborted) setError(action === 'submit'
        ? 'Check the existing job before taking any further action. Do not resubmit. ' + failure.message : failure.message)
    } finally {
      if (!request.signal.aborted) {
        controller.current = null
        setBusy('')
        if (action === 'submit') setRevision(n => n + 1)
      }
    }
  }

  return (
    <section className="shared-description publication-review" aria-label="Publication preflight">
      <div className="catalog-heading">
        <h3>Ozon publication · Single product</h3>
        <button className="primary" onClick={() => run('preflight')} disabled={locked}>{busy === 'preflight' ? 'Checking Ozon…' : 'Run preflight'}</button>
      </div>
      <Fields entries={{ 'Product title': draft.title, 'Offer ID': draft.offerId, Price: draft.price + ' RUB', VAT: 'Not subject · “0”' }} />
      <div className="proof-grid">{row?.gallery?.map((key, index) =>
        <div key={key}><img width="66" height="88" src={proof.assets[key].preview} alt="" />
          <p>{index + 1} · {['Primary', 'Small bottle', 'Men', 'Women'][index]}</p></div>)}</div>
      {status.data?.reviewedDescription && status.data.reviewedDescription !== description.text &&
        <button disabled={locked} onClick={() => {
          if (!description.text || window.confirm('Replace current text with the reviewed Russian description?'))
            description.edit(status.data.reviewedDescription)
        }}>Use reviewed pilot description</button>}
      <PublicationStatus key={revision} shopId={shop} showEmpty />
      {error && <p className="catalog-error" role="alert">{error}</p>}
      {result && <div aria-live="polite">
        <p>{result.publicVerified ? '4 of 4 public images verified' : 'Public verification pending'} · {result.technicalPassed ? 'Payload validated' : 'Review technical checks'}</p>
        <details><summary>{result.checks.length} preflight checks and settings</summary>
          {result.checks.map(message => <p key={message}>{message}</p>)}</details>
        <ul className="draft-issues">{result.blockers.map((message, i) => <li key={i}>{message}</li>)}</ul>
        {result.payload && <>
          <details>
            <summary>Final import JSON · {result.publicVerified ? 'Public images verified' :
              result.payload.items[0]?.primary_image ? 'Planned URLs only' : 'Incomplete'}</summary>
            <pre tabIndex={0}>{JSON.stringify(result.payload, null, 2)}</pre>
          </details>
          <div className="pilot-hashes"><p>Payload SHA-256 · {result.checksum}</p><p>Gallery SHA-256 · {result.galleryChecksum || 'Unavailable'}</p></div>
        </>}
        <h3>Compliance review · 10 ml</h3>
        <p>API validation checks the submitted data. Record the evidence or decision for each regulatory and marketplace question.</p>
        <div className="pilot-evidence">{requirements.map(([key, title, value, decision]) =>
          <label key={key}><strong>{title} · {key === 'marking' ? JSON.stringify(String(draft.marking)) : value}</strong>
            <span>{key === 'imageRights' ? (result.publicVerified ? 'Images verified' : 'Verification pending') :
              result.technicalPassed ? 'API format validated' : 'API check incomplete'} · {ready ? 'Owner attested' : 'Review required'}</span>
            <span>{decision}</span>
            <input maxLength={500} value={evidence[key] || ''} disabled={locked || !result.canPrepare}
              placeholder="Decision or evidence reference" onChange={event => {
                setEvidence({ ...evidence, [key]: event.target.value })
                setAccepted(false)
              }} /></label>)}</div>
        <label className="pilot-choice"><input type="checkbox" checked={accepted} disabled={!complete || !result.canPrepare || locked}
          onChange={event => setAccepted(event.target.checked)} />I confirm the applicability of these decisions for this product.</label>
        {!result.ticket && <button disabled={locked || !result.canPrepare || !accepted || !complete}
          onClick={() => run('prepare')}>Prepare confirmation and stage images</button>}
        {ready && <p>Review expires at {new Date(result.expiresAt).toLocaleTimeString('en-GB')}. Ozon may generate a missing barcode after import.</p>}
        {expired && <p role="alert">Review expired. Run preflight again.</p>}
      </div>}
      <div className="pilot-final">
        <h3>Final owner confirmation</h3>
        <label className="pilot-choice"><input type="checkbox" disabled={!ready || locked} checked={confirmed}
          onChange={event => setConfirmed(event.target.checked)} />{statement}</label>
        <button className="primary" disabled={!ready || !confirmed || locked}
          onClick={() => run('submit')}>{busy === 'submit' ? 'Checking submission…' : 'Publish to Ozon'}</button>
        {busy === 'prepare' && <p role="status">Preparing and verifying four public images…</p>}
      </div>
    </section>
  )
}

export default function ProductPublication({ drafts, images, description }) {
  const [draft] = drafts
  if (draft.shop.code !== 'motive' || draft.perfume.id !== '27' || drafts.length !== 1 || draft.volumeMl !== 10)
    return <p>Publication preflight is limited to Motive · Fruits of the Musk · Select only 10 ml.</p>
  const job = images.proof.staging
  return <Review key={JSON.stringify([draft.shop.id, draft.description, job?.jobId, images.working, images.expired])}
    draft={draft} images={images} description={description} />
}
