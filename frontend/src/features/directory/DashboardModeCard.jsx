import { Card } from '../../components/ui.jsx';

export function DashboardModeCard({
  title,
  icon,
  action,
  tabs,
  activeTab,
  onTabChange,
  children,
  className = '',
}) {
  const selected = tabs.find(({ id }) => id === activeTab) ?? tabs[0];
  if (!selected) return null;
  return (
    <Card title={title} icon={icon} action={action} className={className}>
      <div
        className="mb-3 flex min-w-0 gap-0.5 overflow-x-auto border-b border-border"
        role="tablist"
        aria-label={`${title} views`}
      >
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            id={`${title.toLowerCase().replaceAll(' ', '-')}-${id}-tab`}
            type="button"
            role="tab"
            aria-selected={selected.id === id}
            aria-controls={`${title.toLowerCase().replaceAll(' ', '-')}-panel`}
            onClick={() => onTabChange(id)}
            className={`min-h-9 shrink-0 border-b-2 px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-primary sm:text-sm ${selected.id === id ? 'border-primary text-primary' : 'border-transparent text-text-secondary hover:text-text-primary'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        id={`${title.toLowerCase().replaceAll(' ', '-')}-panel`}
        role="tabpanel"
        aria-labelledby={`${title.toLowerCase().replaceAll(' ', '-')}-${selected.id}-tab`}
        tabIndex={0}
      >
        {children(selected.id)}
      </div>
    </Card>
  );
}
