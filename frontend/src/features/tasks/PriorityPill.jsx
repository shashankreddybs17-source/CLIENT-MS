import { ArrowDown, ArrowUp, Minus, TriangleAlert } from 'lucide-react';
import { Badge } from '../../components/ui.jsx';
import { humanize } from '../operations/definitions.js';

const priorityStyle = {
  urgent: { tone: 'danger', Icon: TriangleAlert },
  high: { tone: 'danger', Icon: ArrowUp },
  normal: { tone: 'info', Icon: Minus },
  low: { tone: 'success', Icon: ArrowDown },
};

export function PriorityPill({ priority = 'normal' }) {
  const { tone, Icon } = priorityStyle[priority] ?? priorityStyle.normal;
  return (
    <Badge tone={tone}>
      <span className="inline-flex items-center gap-1">
        <Icon size={12} aria-hidden="true" />
        {humanize(priority)}
      </span>
    </Badge>
  );
}
