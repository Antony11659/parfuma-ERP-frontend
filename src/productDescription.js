// Retain the immutable preparation result so clearing text restores its original blockers.
export function withDescription(drafts, text, valid) {
  if (!valid || !text.trim()) return drafts
  return drafts.map(draft => ({
    ...draft,
    description: text,
    attributes: [...draft.attributes.filter(a => a.id !== 4191), { id: 4191, value: text }],
    validation: {
      ...draft.validation,
      publishable: false,
      blockers: draft.validation.blockers.filter(b => b.category !== 'Description required'),
    },
  }))
}

export function descriptionFragment(draft) {
  return {
    items: [{
      offer_id: draft.offerId,
      attributes: draft.attributes.filter(a => a.id === 4191).map(a => ({
        complex_id: 0, id: a.id, values: [{ value: a.value }],
      })),
    }],
  }
}

// Reuse the server's item allowlist. Only validated description text can change locally.
export function importPayload(preview, drafts) {
  if (!preview || preview.payload.items.length !== drafts.length) return null
  const byOffer = new Map(drafts.map(draft => [draft.offerId, draft]))
  if (preview.payload.items.some(item => !byOffer.has(item.offer_id))) return null
  return {
    items: preview.payload.items.map(item => ({
      ...item,
      attributes: [
        ...item.attributes.filter(a => a.id !== 4191),
        ...descriptionFragment(byOffer.get(item.offer_id)).items[0].attributes,
      ],
    })),
  }
}
