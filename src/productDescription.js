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
