export class ReviewError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function updateReview(record, input, now = new Date().toISOString()) {
  if (input.revision !== record.revision) throw new ReviewError(409, 'This review changed. Refresh it and try again.');
  const updated = { ...record, revision: record.revision + 1, updatedAt: now };
  const open = record.status === 'open';
  switch (input.action) {
    case 'record-check': {
      if (!open || !record.reference) throw new ReviewError(409, 'An open review with an original photo is required.');
      return { ...updated, check: input.check, feedback: {} };
    }
    case 'label-finding': {
      const index = input.index;
      if (!Number.isInteger(index) || !record.check?.alerts[index] || !['confirmed', 'dismissed', 'uncertain'].includes(input.label)) {
        throw new ReviewError(400, 'Choose a finding and a valid feedback label.');
      }
      return { ...updated, feedback: { ...record.feedback, [index]: input.label } };
    }
    case 'attach-reference': {
      if (!open || record.reference) throw new ReviewError(409, 'This review already has an original photo or a decision.');
      return { ...updated, reference: input.reference };
    }
    case 'request-changes':
    case 'approve-original':
    case 'approve-draft': {
      if (!open) throw new ReviewError(409, 'A decision was already recorded. Start a new review for a new draft.');
      const note = typeof input.note === 'string' ? input.note.trim() : '';
      if (note.length > 1000) throw new ReviewError(400, 'Keep the note under 1,000 characters.');
      if (input.action === 'request-changes') {
        if (!note) throw new ReviewError(400, 'Add a clear instruction for the merchant.');
        return { ...updated, status: 'changes', decision: { action: input.action, note, at: now } };
      }
      if (!record.reference) throw new ReviewError(409, 'Add the original photo before approving an image.');
      if (!record.check) throw new ReviewError(409, 'Complete the comparison before approving an image.');
      if (input.action === 'approve-draft' && record.check.status !== 'quiet' && !note) {
        throw new ReviewError(400, 'Record why the draft can be approved with these findings.');
      }
      const source = input.action === 'approve-original' ? 'reference' : 'draft';
      return { ...updated, status: 'approved', decision: { action: input.action, source, note, at: now } };
    }
    default: throw new ReviewError(400, 'Unknown review action.');
  }
}
