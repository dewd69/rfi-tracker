const STATUS_CLASS_MAP = {
  Draft: 'badge-draft',
  Submitted: 'badge-submitted',
  Scheduled: 'badge-scheduled',
  Inspected: 'badge-inspected',
  Approved: 'badge-approved',
  Rejected: 'badge-rejected',
  'Partly approved': 'badge-partly-approved',
};

export default function StatusBadge({ status }) {
  const cls = STATUS_CLASS_MAP[status] || 'badge-draft';
  return <span className={`badge ${cls}`}>{status}</span>;
}