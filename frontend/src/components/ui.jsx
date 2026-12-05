import {
  Children,
  cloneElement,
  forwardRef,
  isValidElement,
  useEffect,
  useRef,
  useState,
  useId,
} from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ChevronDown,
  Eye,
  Info,
  LoaderCircle,
  Pencil,
  Plus,
  Save,
  Trash2,
  Upload,
  Download,
  LogOut,
  RefreshCw,
  Search,
  X,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
} from 'lucide-react';

export function Brand({ dark = false }) {
  return (
    <div
      className={`flex items-center gap-3 font-display font-bold leading-tight tracking-tight ${dark ? 'text-text-primary' : 'text-white'}`}
    >
      <span
        className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-sm font-bold text-white"
        aria-hidden="true"
      >
        CM
      </span>
      <span>
        Client Management
        <small
          className={`mt-1 block font-normal tracking-normal ${dark ? 'text-text-secondary' : 'text-sidebar-muted'}`}
        >
          Admin Panel
        </small>
      </span>
    </div>
  );
}

export function Field({ label, children, hint, error, required = false }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const childItems = Children.toArray(children);
  const controlIndex = childItems.findIndex(isValidElement);
  const primaryChild = childItems[controlIndex];
  let control = primaryChild;
  if (isValidElement(primaryChild)) {
    const Component =
      primaryChild.type === 'select'
        ? Select
        : primaryChild.type === 'textarea'
          ? Textarea
          : primaryChild.type === 'input'
            ? Input
            : null;
    if (Component) {
      const multiple = Boolean(primaryChild.props.multiple);
      control = cloneElement(primaryChild, {
        id: primaryChild.props.id ?? id,
        required: primaryChild.props.required ?? required,
        'aria-invalid': error ? true : primaryChild.props['aria-invalid'],
        'aria-describedby':
          [
            primaryChild.props['aria-describedby'],
            hint ? hintId : null,
            error ? errorId : null,
          ]
            .filter(Boolean)
            .join(' ') || undefined,
        className: `${primaryChild.props.className ?? ''} ${multiple ? 'min-h-28' : ''}`,
      });
      control = <Component {...control.props} />;
    } else {
      control = cloneElement(primaryChild, {
        id: primaryChild.props.id ?? id,
        required: primaryChild.props.required ?? required,
        'aria-invalid': error ? true : primaryChild.props['aria-invalid'],
        'aria-describedby':
          [
            primaryChild.props['aria-describedby'],
            hint ? hintId : null,
            error ? errorId : null,
          ]
            .filter(Boolean)
            .join(' ') || undefined,
      });
    }
  }
  const content =
    controlIndex >= 0 && childItems.length > 1
      ? childItems.map((child, index) =>
          index === controlIndex ? control : child,
        )
      : control;
  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <label
        className={`font-medium text-text-primary ${primaryChild?.props?.required || required ? "after:ml-1 after:text-danger after:content-['*']" : ''}`}
        htmlFor={control?.props?.id ?? id}
      >
        {label}
      </label>
      {content}
      {hint && (
        <small id={hintId} className="text-xs text-text-secondary">
          {hint}
        </small>
      )}
      {error && (
        <p
          id={errorId}
          className="flex items-start gap-1.5 text-xs text-danger"
          role="alert"
        >
          <AlertCircle
            size={14}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export function Notice({ error, children }) {
  if (!error && !children) return null;
  return <Alert tone={error ? 'error' : 'info'}>{error || children}</Alert>;
}

export function PageHeading({ title, description, action, icon: Icon }) {
  return (
    <header className="mb-1 flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        {Icon && (
          <span className="mt-1 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
            <Icon size={20} aria-hidden="true" />
          </span>
        )}
        <div>
          <h1 className="text-[23px] font-semibold tracking-tight sm:text-2xl">
            {title}
          </h1>
          {description && (
            <p className="mt-1 max-w-3xl text-sm text-text-secondary">
              {description}
            </p>
          )}
        </div>
      </div>
      {action}
    </header>
  );
}

export function EmptyState({
  children,
  icon: Icon = CircleHelp,
  action,
  compact = false,
}) {
  return (
    <div
      className={`grid ${compact ? 'min-h-36 px-4 py-5' : 'min-h-52 px-6 py-8'} justify-items-center content-center gap-3 rounded-xl border border-dashed border-border bg-white text-center text-sm text-text-secondary`}
    >
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary-soft text-primary">
        <Icon size={22} aria-hidden="true" />
      </span>
      <p className="max-w-md leading-6">{children}</p>
      {action}
    </div>
  );
}

export function FilterToolbar({
  as: Component = 'section',
  children,
  className = '',
  ...props
}) {
  return (
    <Component
      aria-label="Filters and actions"
      className={`flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${className}`}
      {...props}
    >
      {children}
    </Component>
  );
}

export function SearchInput({
  value,
  onChange,
  onKeyDown,
  placeholder = 'Search…',
  className = '',
  'aria-label': ariaLabel = 'Search',
  ...props
}) {
  return (
    <div className={`relative min-w-52 flex-1 ${className}`}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
        size={16}
      />
      <Input
        {...props}
        aria-label={ariaLabel}
        className="min-h-9 pl-9 pr-9 text-[13px] shadow-none"
        onChange={onChange}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        type="search"
        value={value}
      />
      {value && (
        <button
          aria-label={`Clear ${ariaLabel.toLowerCase()}`}
          className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-page hover:text-text-primary"
          onClick={() => onChange?.({ target: { value: '' } })}
          type="button"
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function DebouncedSearch({
  value = '',
  onSearch,
  delay = 300,
  ...props
}) {
  const [draftState, setDraftState] = useState({ source: value, value });
  const draft = draftState.source === value ? draftState.value : value;
  const callback = useRef(onSearch);
  useEffect(() => {
    callback.current = onSearch;
  }, [onSearch]);
  useEffect(() => {
    if (draft === value) return undefined;
    const timer = window.setTimeout(() => callback.current?.(draft), delay);
    return () => window.clearTimeout(timer);
  }, [draft, delay, value]);
  return (
    <SearchInput
      {...props}
      value={draft}
      onChange={(event) =>
        setDraftState({ source: value, value: event.target.value })
      }
      onKeyDown={(event) => {
        props.onKeyDown?.(event);
        if (event.key === 'Enter') callback.current?.(draft);
      }}
    />
  );
}

export function FilterChip({ label, value, onRemove }) {
  return (
    <span className="inline-flex min-h-7 items-center gap-1.5 rounded-full border border-primary/15 bg-primary-soft px-2.5 text-xs text-primary">
      <span className="font-medium">{label}:</span>
      <span>{value}</span>
      <button
        aria-label={`Remove ${label} filter`}
        className="grid h-4 w-4 place-items-center rounded-full hover:bg-primary/10"
        onClick={onRemove}
        type="button"
      >
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}

const buttonBase =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-[10px] border px-3.5 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-55';
export function Button({
  variant = 'primary',
  className = '',
  icon: Icon,
  iconPosition = 'left',
  children,
  loading = false,
  ...props
}) {
  const label =
    typeof children === 'string' ? children.trim().toLowerCase() : '';
  const inferredIcon = /^(add|new|create|assign|generate)\b/.test(label)
    ? Plus
    : /^save\b|^update\b/.test(label)
      ? Save
      : /^edit\b/.test(label)
        ? Pencil
        : /^archive\b|^delete\b|^remove\b|^deactivate\b/.test(label)
          ? Trash2
          : /^upload\b/.test(label)
            ? Upload
            : /^download\b|^export\b/.test(label)
              ? Download
              : /^sign out\b/.test(label)
                ? LogOut
                : /^reactivate\b|^refresh\b/.test(label)
                  ? RefreshCw
                  : /^approve\b|^mark.*read\b|^confirm\b/.test(label)
                    ? Check
                    : /^reject\b|^cancel\b|^close\b/.test(label)
                      ? X
                      : /^previous\b/.test(label)
                        ? ChevronLeft
                        : /^next\b/.test(label)
                          ? ChevronRight
                          : /^view\b|^preview\b/.test(label)
                            ? Eye
                            : undefined;
  const variants = {
    primary: 'border-transparent bg-primary text-white hover:bg-primary-hover',
    secondary: 'border-border bg-white text-text-primary hover:bg-primary-soft',
    accent:
      'border-transparent bg-accent text-sidebar-active-text hover:bg-accent-hover',
    danger: 'border-transparent bg-danger text-white hover:bg-red-700',
    ghost:
      'border-transparent bg-transparent text-text-secondary hover:bg-slate-100 hover:text-text-primary',
    quiet:
      'border-transparent bg-transparent text-text-secondary hover:bg-slate-100 hover:text-text-primary',
  };
  const Leading = loading ? LoaderCircle : (Icon ?? inferredIcon);
  return (
    <button
      className={`${buttonBase} ${variants[variant] ?? variants.primary} ${className}`}
      {...props}
    >
      {iconPosition === 'left' && Leading && (
        <Leading
          aria-hidden="true"
          className={loading ? 'animate-spin' : ''}
          size={16}
        />
      )}
      {children}
      {iconPosition === 'right' && Icon && (
        <Icon aria-hidden="true" size={16} />
      )}
    </button>
  );
}

const inputClass =
  'min-h-10 w-full rounded-[10px] border border-border bg-white px-3 py-2 text-sm text-text-primary placeholder:text-muted shadow-sm transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-slate-50 disabled:opacity-70';
export const Input = forwardRef(function Input(
  { className = '', type, ...props },
  ref,
) {
  const classes =
    type === 'checkbox'
      ? 'h-4 w-4 rounded border-border accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
      : inputClass;
  return (
    <input
      ref={ref}
      className={`${classes} ${className}`}
      type={type}
      {...props}
    />
  );
});
export function Select({ className = '', ...props }) {
  const {
    children,
    name,
    id,
    value,
    defaultValue,
    onChange,
    multiple = false,
    disabled = false,
    required = false,
    searchable,
    filterLabel,
    compact = false,
    loading = false,
    loadingLabel = 'Loading options…',
    emptyLabel = 'No options available',
    noResultsLabel = 'No matching options',
    clearable = false,
    clearLabel = 'Clear selection',
    'aria-label': ariaLabel,
    ...buttonProps
  } = props;
  const options = Children.toArray(children)
    .filter((child) => isValidElement(child) && child.type === 'option')
    .map((child) => ({
      value: String(child.props.value ?? child.props.children ?? ''),
      label:
        typeof child.props.children === 'string' ||
        typeof child.props.children === 'number'
          ? String(child.props.children)
          : 'Option',
      disabled: child.props.disabled,
    }));
  const controlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(
    defaultValue ?? (multiple ? [] : ''),
  );
  const selectedValue = controlled ? value : internalValue;
  const selectedValues = multiple
    ? (Array.isArray(selectedValue) ? selectedValue : [selectedValue]).map(
        String,
      )
    : [String(selectedValue ?? '')];
  const selectedOptions = options.filter((option) =>
    selectedValues.includes(option.value),
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchRef = useRef(null);
  const selectRef = useRef(null);
  const listboxId = useId();
  const filteredOptions = options.filter((option) =>
    option.label.toLowerCase().includes(query.toLowerCase()),
  );
  const showSearch = searchable ?? options.length > 8;
  const placeholder =
    options.find((option) => option.value === '')?.label ?? 'Select an option';
  const hasSelection = multiple
    ? selectedOptions.some((option) => option.value)
    : Boolean(selectedOptions[0]?.value) &&
      selectedOptions[0]?.label !== filterLabel;
  const selectedText = multiple
    ? `${selectedOptions.filter((option) => option.value).length} selected`
    : (selectedOptions[0]?.label ?? placeholder);

  useEffect(() => {
    if (open && showSearch) searchRef.current?.focus();
  }, [open, showSearch]);
  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (!selectRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  function selectOption(option) {
    if (option.disabled) return;
    let next;
    if (multiple) {
      next = selectedValues.includes(option.value)
        ? selectedValues.filter((item) => item !== option.value)
        : [...selectedValues, option.value];
    } else {
      next = option.value;
      setOpen(false);
      setQuery('');
    }
    if (!controlled) setInternalValue(next);
    onChange?.({ target: { name, value: next } });
  }

  function handleKeyDown(event) {
    buttonProps.onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) =>
        Math.min(
          Math.max(0, filteredOptions.length - 1),
          Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)),
        ),
      );
    } else if (event.key === 'Escape') {
      setOpen(false);
      setQuery('');
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) setOpen(true);
      else if (filteredOptions[activeIndex])
        selectOption(filteredOptions[activeIndex]);
    }
  }

  return (
    <div className="relative min-w-0" ref={selectRef}>
      <select
        aria-hidden="true"
        className="pointer-events-none absolute h-px w-px opacity-0"
        disabled={disabled}
        form={buttonProps.form}
        multiple={multiple}
        name={name}
        onChange={() => {}}
        required={required}
        tabIndex={-1}
        value={multiple ? selectedValues : selectedValues[0]}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <button
        {...buttonProps}
        aria-label={ariaLabel}
        aria-required={required || undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-busy={loading || undefined}
        className={`${inputClass} flex items-center justify-between gap-2 text-left text-[13px] shadow-none ${compact ? 'min-h-9 py-1.5' : 'min-h-10'} ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'} ${className}`}
        disabled={disabled}
        id={id}
        onClick={() => !disabled && setOpen((current) => !current)}
        onKeyDown={handleKeyDown}
        role="combobox"
        type="button"
      >
        <span className="truncate">
          {compact && filterLabel && !hasSelection ? (
            filterLabel
          ) : (
            <>
              {filterLabel && (
                <span className="text-muted">{filterLabel}: </span>
              )}
              {hasSelection ? selectedText : placeholder}
            </>
          )}
        </span>
        <ChevronDown
          size={15}
          className="shrink-0 text-muted"
          aria-hidden="true"
        />
      </button>
      {open && (
        <div className="absolute left-0 top-[calc(100%+4px)] z-30 w-full min-w-48 overflow-hidden rounded-xl border border-border bg-white shadow-xl">
          {showSearch && (
            <div className="border-b border-border p-2">
              <Input
                ref={searchRef}
                aria-label="Search options"
                className="min-h-8 text-xs"
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setOpen(false);
                    setQuery('');
                  }
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    setActiveIndex((index) =>
                      Math.min(
                        Math.max(0, filteredOptions.length - 1),
                        Math.max(
                          0,
                          index + (event.key === 'ArrowDown' ? 1 : -1),
                        ),
                      ),
                    );
                  }
                  if (event.key === 'Home' && filteredOptions.length)
                    setActiveIndex(0);
                  if (event.key === 'End' && filteredOptions.length)
                    setActiveIndex(filteredOptions.length - 1);
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (filteredOptions[activeIndex])
                      selectOption(filteredOptions[activeIndex]);
                  }
                }}
                placeholder="Search options"
                value={query}
                aria-controls={listboxId}
                aria-activedescendant={
                  filteredOptions[activeIndex]
                    ? `${listboxId}-option-${activeIndex}`
                    : undefined
                }
              />
            </div>
          )}
          <ul
            id={listboxId}
            aria-label={ariaLabel ?? 'Options'}
            aria-multiselectable={multiple || undefined}
            className="m-0 max-h-64 list-none overflow-y-auto p-1"
            role="listbox"
            aria-busy={loading || undefined}
          >
            {loading ? (
              <li className="px-3 py-3 text-xs text-muted" role="none">
                <span role="status">{loadingLabel}</span>
              </li>
            ) : !options.length ? (
              <li className="px-3 py-3 text-xs text-muted" role="none">
                <span role="status">{emptyLabel}</span>
              </li>
            ) : !filteredOptions.length ? (
              <li className="px-3 py-3 text-xs text-muted" role="none">
                <span role="status">{noResultsLabel}</span>
              </li>
            ) : (
              filteredOptions.map((option, index) => {
                const selected = selectedValues.includes(option.value);
                return (
                  <li key={option.value} role="none">
                    <button
                      id={`${listboxId}-option-${index}`}
                      aria-selected={selected}
                      role="option"
                      className={`flex min-h-9 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-left text-sm transition-colors ${selected ? 'bg-primary-soft text-primary' : 'text-text-primary hover:bg-page'} ${index === activeIndex ? 'ring-1 ring-primary/30' : ''}`}
                      disabled={option.disabled}
                      onClick={() => selectOption(option)}
                      onMouseEnter={() => setActiveIndex(index)}
                      type="button"
                    >
                      <span className="truncate">{option.label}</span>
                      {selected && <Check size={15} aria-hidden="true" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
          {clearable && selectedValues.some(Boolean) && (
            <div className="border-t border-border p-1">
              <button
                className="min-h-9 w-full rounded-lg px-2.5 text-left text-xs font-medium text-text-secondary hover:bg-page hover:text-text-primary focus-visible:outline-2 focus-visible:outline-primary"
                onClick={() => selectOption({ value: '', label: placeholder })}
                type="button"
              >
                {clearLabel}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function Combobox(props) {
  return <Select searchable {...props} />;
}

export function MultiSelect(props) {
  return <Select multiple searchable {...props} />;
}

export function FilterSelect({ label, ...props }) {
  return (
    <Select
      {...props}
      aria-label={label + ' filter'}
      compact
      filterLabel={label}
    />
  );
}
export function Textarea({ className = '', ...props }) {
  return (
    <textarea
      className={`${inputClass} min-h-24 resize-y ${className}`}
      {...props}
    />
  );
}

export function Modal({
  title,
  subtitle,
  open,
  onClose,
  children,
  footer,
  width = 'max-w-2xl',
  fixedHeight = false,
  layerClass = 'z-40',
}) {
  const dialogRef = useRef(null);
  const restoreFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!open) return undefined;
    restoreFocusRef.current = document.activeElement;
    const focusable = () =>
      [
        ...(dialogRef.current?.querySelectorAll(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ) ?? []),
      ].filter((element) => element.getAttribute('aria-hidden') !== 'true');
    focusable()[0]?.focus();
    const handleKeys = (event) => {
      if (event.key === 'Escape') {
        const activeDialog = event.target.closest?.('[role="dialog"]');
        if (activeDialog && activeDialog !== dialogRef.current) return;
        onCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0];
      const last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeys);
    return () => {
      window.removeEventListener('keydown', handleKeys);
      if (restoreFocusRef.current?.isConnected) restoreFocusRef.current.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div
      className={`fixed inset-0 ${layerClass} grid place-items-center bg-slate-950/45 p-4 backdrop-blur-[2px]`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <section
        ref={dialogRef}
        aria-label={title}
        aria-modal="true"
        className={`flex ${fixedHeight ? 'h-[min(90dvh,56rem)]' : 'max-h-[min(90dvh,56rem)]'} w-full ${width} flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl`}
        role="dialog"
      >
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border bg-white px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="m-0 text-lg font-semibold sm:text-xl">{title}</h2>
            {subtitle && (
              <p className="m-0 mt-1 text-sm text-text-secondary">{subtitle}</p>
            )}
          </div>
          <Button
            aria-label="Close"
            icon={X}
            onClick={onClose}
            type="button"
            variant="ghost"
            className="min-h-9 px-2"
          />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {children}
        </div>
        {footer && (
          <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-white px-5 py-3 sm:px-6">
            {footer}
          </footer>
        )}
      </section>
    </div>
  );
}

export function SideDrawer({
  title,
  open,
  onClose,
  children,
  footer,
  width = 'max-w-2xl',
  trapFocus = false,
}) {
  const drawerRef = useRef(null);
  const restoreFocusRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    restoreFocusRef.current = document.activeElement;
    if (trapFocus) {
      drawerRef.current
        ?.querySelector(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        )
        ?.focus();
    }
    const handleKeys = (event) => {
      if (event.key === 'Escape') {
        const activeDialog = event.target.closest?.('[role="dialog"]');
        if (activeDialog && activeDialog !== drawerRef.current) return;
        onClose?.();
        return;
      }
      if (event.key !== 'Tab' || !trapFocus || !drawerRef.current) return;
      const focusable = drawerRef.current.querySelectorAll(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeys);
    return () => {
      window.removeEventListener('keydown', handleKeys);
      if (trapFocus && restoreFocusRef.current?.isConnected)
        restoreFocusRef.current.focus();
    };
  }, [open, onClose, trapFocus]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/35 backdrop-blur-[1px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <section
        ref={drawerRef}
        aria-label={title}
        aria-modal="true"
        className={`flex h-full w-full ${width} flex-col border-l border-border bg-card shadow-2xl`}
        role="dialog"
      >
        <header className="sticky top-0 z-10 flex min-h-16 items-center justify-between gap-4 border-b border-border bg-white px-5 py-3 sm:px-6">
          <h2 className="text-lg font-semibold">{title}</h2>
          <Button
            aria-label="Close"
            icon={X}
            onClick={onClose}
            type="button"
            variant="ghost"
            className="min-h-9 px-2"
          />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
          {children}
        </div>
        {footer && (
          <footer className="sticky bottom-0 border-t border-border bg-white px-5 py-3.5 sm:px-6">
            {footer}
          </footer>
        )}
      </section>
    </div>
  );
}

export function Table({ children, className = '', ...props }) {
  const { density = 'comfortable', ...tableProps } = props;
  return (
    <div className="w-full overflow-x-auto rounded-2xl border border-border bg-card">
      <table
        className={`w-full min-w-[560px] border-collapse text-left ${density === 'comfortable' ? 'text-sm [&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_th]:py-3' : 'text-[13px] [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3 [&_th]:py-2.5'} ${className}`}
        {...tableProps}
      >
        {children}
      </table>
    </div>
  );
}

export function TableDensityToggle({ value, onChange }) {
  return (
    <div
      className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-slate-50 p-0.5"
      role="group"
      aria-label="Table density"
    >
      {['compact', 'comfortable'].map((density) => (
        <button
          key={density}
          aria-pressed={value === density}
          className={`rounded-md px-2 py-1 text-[11px] capitalize transition-colors ${value === density ? 'bg-white font-medium text-text-primary shadow-sm' : 'text-muted hover:text-text-primary'}`}
          onClick={() => onChange(density)}
          type="button"
        >
          {density}
        </button>
      ))}
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label = 'Sections' }) {
  return (
    <div
      aria-label={label}
      className="flex gap-1 overflow-x-auto border-b border-border"
      role="group"
    >
      {tabs.map((tab) => (
        <Button
          aria-pressed={value === tab.value}
          className="shrink-0 rounded-none border-b-2 border-transparent px-3 aria-pressed:border-primary aria-pressed:bg-transparent aria-pressed:text-primary"
          key={tab.value}
          onClick={() => onChange(tab.value)}
          type="button"
          variant="ghost"
        >
          {tab.label}
        </Button>
      ))}
    </div>
  );
}

export function Badge({ children, tone = 'neutral' }) {
  const tones = {
    neutral: 'bg-slate-100 text-slate-700',
    success: 'bg-success-soft text-success-ink',
    danger: 'bg-danger-soft text-danger-ink',
    warning: 'bg-warning-soft text-warning-ink',
    info: 'bg-info-soft text-sky-800',
    primary: 'bg-primary-soft text-primary',
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${tones[tone] ?? tones.neutral}`}
    >
      {children}
    </span>
  );
}

const statusTones = {
  active: 'success',
  complete: 'success',
  completed: 'success',
  healthy: 'success',
  onboarding: 'info',
  in_progress: 'info',
  paused: 'warning',
  needs_attention: 'warning',
  at_risk: 'danger',
  ended: 'neutral',
  archived: 'neutral',
};

export function StatusPill({ status, children, tone }) {
  const value = status ?? children ?? 'Unknown';
  const key = String(status ?? value)
    .toLowerCase()
    .replaceAll(' ', '_');
  return (
    <Badge tone={tone ?? statusTones[key] ?? 'neutral'}>
      {children ?? String(value).replaceAll('_', ' ')}
    </Badge>
  );
}

export function HealthRing({
  score,
  status,
  size = 38,
  label = 'Client health',
}) {
  if (score === null || score === undefined || !Number.isFinite(Number(score)))
    return (
      <span className="text-sm text-muted" aria-label={`${label}: not rated`}>
        —
      </span>
    );
  const numericScore = Math.max(0, Math.min(100, Number(score)));
  const color =
    status === 'red' || numericScore < 50
      ? 'text-health-bad'
      : status === 'amber' || numericScore < 80
        ? 'text-health-warn'
        : 'text-health-good';
  const radius = 15;
  const circumference = 2 * Math.PI * radius;
  return (
    <span
      className={`inline-grid shrink-0 place-items-center ${color}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${label}: ${numericScore}%`}
    >
      <svg
        viewBox="0 0 36 36"
        className="size-full -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeOpacity=".18"
          strokeWidth="3"
        />
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - numericScore / 100)}
        />
      </svg>
      <span className="sr-only">{numericScore}%</span>
    </span>
  );
}

export function InitialsAvatar({ name = '', size = 'sm', tone = 'plum' }) {
  const initials =
    String(name)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';
  const sizes = {
    xs: 'size-7 text-[10px]',
    sm: 'size-8 text-xs',
    md: 'size-10 text-sm',
  };
  const tones = {
    plum: 'bg-primary-soft text-primary',
    gold: 'bg-accent-soft text-sidebar-active-text',
    green: 'bg-success-soft text-success-ink',
    blue: 'bg-info-soft text-info-ink',
  };
  return (
    <span
      className={`inline-grid shrink-0 place-items-center rounded-full font-semibold ${sizes[size] ?? sizes.sm} ${tones[tone] ?? tones.plum}`}
      aria-label={name || 'Unknown'}
      title={name || 'Unknown'}
    >
      {initials}
    </span>
  );
}

export function ProgressBar({ value = 0, label, tone = 'primary' }) {
  const numericValue = Math.max(0, Math.min(100, Number(value) || 0));
  const colors = {
    primary: 'bg-primary',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
  };
  return (
    <div
      className="h-2 overflow-hidden rounded-full bg-border/70"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={numericValue}
    >
      <span
        className={`block h-full rounded-full transition-[width] ${colors[tone] ?? colors.primary}`}
        style={{ width: `${numericValue}%` }}
      />
    </div>
  );
}

export function KpiCard({
  label,
  value,
  icon: Icon = Info,
  delta,
  showDelta = true,
  tone = 'primary',
  onClick,
}) {
  const tones = {
    primary: 'bg-primary-soft text-primary',
    success: 'bg-success-soft text-success-ink',
    warning: 'bg-warning-soft text-warning-ink',
    danger: 'bg-danger-soft text-danger-ink',
    info: 'bg-info-soft text-info-ink',
    gold: 'bg-accent-soft text-sidebar-active-text',
  };
  const DeltaIcon =
    delta?.direction === 'up'
      ? ArrowUpRight
      : delta?.direction === 'down'
        ? ArrowDownRight
        : Minus;
  const content = (
    <>
      <span
        className={`grid size-9 shrink-0 place-items-center rounded-xl ${tones[tone] ?? tones.primary}`}
        aria-hidden="true"
      >
        <Icon size={17} />
      </span>
      <span className="grid min-w-0 flex-1 content-center gap-1">
        <span className="text-xs font-medium leading-4 text-text-secondary">
          {label}
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="font-display text-2xl font-semibold tabular-nums leading-7 text-text-primary">
            {value ?? '—'}
          </span>
          {showDelta && (
            <span
              className={`inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums ${delta?.direction === 'up' ? 'text-success' : delta?.direction === 'down' ? 'text-danger' : 'text-muted'}`}
              aria-label={delta?.label ?? 'No prior-period comparison'}
              title={delta?.label ?? 'No prior-period comparison'}
            >
              <DeltaIcon size={14} aria-hidden="true" />
              {delta?.label ?? '—'}
            </span>
          )}
        </span>
      </span>
    </>
  );
  const className =
    'flex min-h-[96px] h-full w-full items-center gap-3 rounded-card border border-border bg-white p-3 text-left shadow-card';
  return onClick ? (
    <button
      type="button"
      className={`${className} transition hover:border-primary/30 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}
      onClick={onClick}
    >
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

export function CountTabs({ tabs, value, onChange, label = 'Views' }) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex flex-wrap items-center gap-1.5 border-b border-border"
    >
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          className={`inline-flex min-h-9 items-center gap-2 rounded-t-lg border-b-2 px-3 py-1.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${value === tab.value ? 'border-primary bg-primary-soft/60 text-primary' : 'border-transparent text-text-secondary hover:bg-primary-soft/40 hover:text-primary'}`}
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
          <span
            className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${value === tab.value ? 'bg-primary text-white' : 'bg-page text-muted'}`}
          >
            {tab.count ?? '—'}
          </span>
        </button>
      ))}
    </div>
  );
}

export function Card({
  children,
  className = '',
  title,
  icon: Icon,
  action,
  footer,
  variant = 'default',
  ...props
}) {
  const variantClass =
    {
      default: '',
      stat: 'min-h-[136px] p-4 sm:p-5',
      stretch: 'flex h-full flex-col',
      list: '',
      empty: 'border-dashed',
    }[variant] ?? '';
  const hasHeader = Boolean(title || Icon || action);
  return (
    <section
      className={`rounded-card border border-border bg-card shadow-card ${variantClass} ${className}`}
      {...props}
    >
      {hasHeader && (
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            {Icon && (
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                <Icon size={17} aria-hidden="true" />
              </span>
            )}
            {title && <h2>{title}</h2>}
          </div>
          {action}
        </header>
      )}
      <div
        className={`${variant === 'stat' ? 'p-0' : 'p-4 sm:p-5'} ${variant === 'stretch' ? 'flex-1' : ''}`}
      >
        {children}
      </div>
      {footer && (
        <footer className="border-t border-border px-4 py-3.5 sm:px-5">
          {footer}
        </footer>
      )}
    </section>
  );
}

export function StatCard({
  label,
  value,
  icon: Icon = Info,
  tone = 'primary',
  note,
}) {
  const tones = {
    primary: 'bg-primary-soft text-primary',
    teal: 'bg-accent-soft text-sidebar-active-text',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
    info: 'bg-info-soft text-info',
    danger: 'bg-danger-soft text-danger',
    purple: 'bg-purple-100 text-purple-700',
  };
  return (
    <Card variant="stat" className="h-full">
      <div className="grid min-h-full min-w-0 content-start gap-2.5">
        <div className="flex min-h-10 items-start justify-between gap-2.5">
          <p className="min-w-0 pt-1 text-sm font-medium leading-5 text-text-secondary">
            {label}
          </p>
          <span
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${tones[tone] ?? tones.primary}`}
          >
            <Icon size={19} aria-hidden="true" />
          </span>
        </div>
        <p className="mt-2 font-sans text-3xl font-semibold tracking-tight tabular-nums text-text-primary">
          {value}
        </p>
        {note && <p className="mt-1 text-xs text-muted">{note}</p>}
      </div>
    </Card>
  );
}

export function Alert({ children, tone = 'info', role }) {
  const styles = {
    info: 'border-info/20 bg-info-soft text-sky-900',
    error: 'border-danger/20 bg-danger-soft text-danger-ink',
    warning: 'border-warning/20 bg-warning-soft text-warning-ink',
    success: 'border-success/20 bg-success-soft text-success-ink',
  };
  const Icon =
    tone === 'error' ? AlertCircle : tone === 'success' ? Check : Info;
  return (
    <p
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm ${styles[tone] ?? styles.info}`}
      role={role ?? (tone === 'error' ? 'alert' : 'status')}
    >
      <Icon className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
      {children}
    </p>
  );
}

export function Pagination({ page, pages, onPageChange, label = 'Pages' }) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-2">
      <Button
        disabled={page <= 1}
        icon={ChevronLeft}
        onClick={() => onPageChange(page - 1)}
        type="button"
        variant="secondary"
      >
        Previous
      </Button>
      <span className="px-2 text-sm text-text-secondary">
        Page {page} of {pages}
      </span>
      <Button
        disabled={page >= pages}
        icon={ChevronRight}
        iconPosition="right"
        onClick={() => onPageChange(page + 1)}
        type="button"
        variant="secondary"
      >
        Next
      </Button>
    </nav>
  );
}

export function Skeleton({ className = 'h-4 w-full' }) {
  return (
    <span
      aria-hidden="true"
      className={`block animate-pulse rounded-lg bg-slate-200 ${className}`}
    />
  );
}

export function Toast({ message, tone = 'success', onClose }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 max-w-sm">
      <Alert tone={tone}>
        {message}
        <button
          aria-label="Dismiss notification"
          className="ml-3 underline"
          onClick={onClose}
          type="button"
        >
          Dismiss
        </button>
      </Alert>
    </div>
  );
}

const confirmationEvent = 'portal:confirm';
export function requestConfirmation({
  title = 'Please confirm',
  message,
  confirmLabel = 'Continue',
  danger = false,
}) {
  return new Promise((resolve) =>
    window.dispatchEvent(
      new CustomEvent(confirmationEvent, {
        detail: { title, message, confirmLabel, danger, resolve },
      }),
    ),
  );
}

export function ConfirmationHost() {
  const [confirmation, setConfirmation] = useState(null);
  useEffect(() => {
    const handle = (event) => setConfirmation(event.detail);
    window.addEventListener(confirmationEvent, handle);
    return () => window.removeEventListener(confirmationEvent, handle);
  }, []);
  const close = (accepted) => {
    confirmation?.resolve(accepted);
    setConfirmation(null);
  };
  return (
    <Modal
      title={confirmation?.title}
      open={!!confirmation}
      layerClass="z-[60]"
      onClose={() => close(false)}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={() => close(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant={confirmation?.danger ? 'danger' : 'primary'}
            icon={confirmation?.danger ? Trash2 : Check}
            onClick={() => close(true)}
          >
            {confirmation?.confirmLabel ?? 'Continue'}
          </Button>
        </>
      }
    >
      {confirmation && (
        <p className="text-sm text-text-secondary">{confirmation.message}</p>
      )}
    </Modal>
  );
}

export function ViewToggle({ views, value, onChange, label = 'View' }) {
  return (
    <div
      className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-white p-1"
      role="group"
      aria-label={label}
    >
      {views.map((entry) => {
        const option =
          typeof entry === 'string' ? { value: entry, label: entry } : entry;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${value === option.value ? 'bg-accent text-sidebar-active-text' : 'text-text-secondary hover:bg-primary-soft hover:text-text-primary'}`}
          >
            {Icon && <Icon size={15} aria-hidden="true" />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function DropZone({
  accept,
  maxFileSize = 10 * 1024 * 1024,
  maxFiles = 10,
  multiple = true,
  hint,
  onFilesAccepted,
  onFilesRejected,
  className = '',
}) {
  const id = useId();
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [files, setFiles] = useState([]);
  const [error, setError] = useState('');
  const acceptedTypes = Array.isArray(accept)
    ? accept
    : String(accept ?? '')
        .split(',')
        .map((type) => type.trim())
        .filter(Boolean);
  const maxSizeLabel = `${Math.max(1, Math.round(maxFileSize / 1024 / 1024))} MB`;

  function receiveFiles(fileList) {
    const incoming = Array.from(fileList ?? []);
    const rejected = [];
    const accepted = incoming.filter((file) => {
      const extension = `.${file.name.split('.').pop()?.toLowerCase()}`;
      const matchesType =
        !acceptedTypes.length ||
        acceptedTypes.some(
          (type) =>
            type === file.type ||
            type === extension ||
            (type.endsWith('/*') && file.type.startsWith(type.slice(0, -1))),
        );
      const reasons = [];
      if (!matchesType) reasons.push('file type is not accepted');
      if (file.size > maxFileSize) reasons.push(`file exceeds ${maxSizeLabel}`);
      if (reasons.length) rejected.push({ file, reasons });
      return reasons.length === 0;
    });
    const limited = accepted.slice(0, Math.max(0, maxFiles - files.length));
    if (limited.length !== accepted.length)
      rejected.push({
        file: null,
        reasons: [`you can add up to ${maxFiles} files`],
      });
    setFiles((current) => [...current, ...limited]);
    setError(
      rejected.length
        ? rejected
            .map(
              ({ file, reasons }) =>
                `${file?.name ?? 'Some files'}: ${reasons.join(', ')}`,
            )
            .join('. ')
        : '',
    );
    if (limited.length) onFilesAccepted?.(limited);
    if (rejected.length) onFilesRejected?.(rejected);
  }

  return (
    <div className={`grid gap-2 ${className}`}>
      <input
        ref={inputRef}
        id={id}
        className="sr-only"
        type="file"
        accept={acceptedTypes.join(',') || undefined}
        multiple={multiple}
        onChange={(event) => {
          receiveFiles(event.target.files);
          event.target.value = '';
        }}
      />
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          receiveFiles(event.dataTransfer.files);
        }}
        className={`grid justify-items-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center transition ${dragging ? 'border-primary bg-primary-soft' : 'border-border bg-page/60'}`}
      >
        <Upload size={19} className="text-primary" aria-hidden="true" />
        <p className="text-sm font-medium text-text-primary">
          Drag files here or browse
        </p>
        <p className="text-xs text-text-secondary">
          {hint ??
            `${acceptedTypes.join(', ') || 'Any file type'} · up to ${maxSizeLabel} each`}
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => inputRef.current?.click()}
        >
          Browse files
        </Button>
      </div>
      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}
      {files.length > 0 && (
        <ul className="m-0 grid gap-1 p-0" aria-label="Selected files">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${file.lastModified}-${index}`}
              className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-white px-3 py-2 text-xs"
            >
              <span className="truncate">{file.name}</span>
              <span className="shrink-0 text-muted">
                {(file.size / 1024 / 1024).toFixed(1)} MB
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DataTableFooter({
  total = 0,
  page = 1,
  pageSize = 10,
  onPageChange,
  onPageSizeChange,
  itemName = 'items',
  pageSizes = [5, 10, 20, 50],
  showPageSize = true,
}) {
  const id = useId();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const start = total ? (page - 1) * pageSize + 1 : 0;
  const end = Math.min(total, page * pageSize);
  return (
    <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-text-secondary">
      <span aria-live="polite">
        Showing {start}–{end} of {total} {itemName}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {showPageSize && (
          <label
            className="flex items-center gap-2"
            htmlFor={`${id}-page-size`}
          >
            Rows per page
            <Select
              id={`${id}-page-size`}
              aria-label="Rows per page"
              value={pageSize}
              onChange={(event) =>
                onPageSizeChange?.(Number(event.target.value))
              }
              className="min-h-8 w-20 py-1 text-xs"
            >
              {pageSizes.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </Select>
          </label>
        )}
        <Pagination
          page={page}
          pages={pages}
          onPageChange={onPageChange}
          label={`${itemName} pages`}
        />
      </div>
    </footer>
  );
}

export function ChipList({ items = [], limit = 1, getLabel, renderItem }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, limit);
  const labelFor = (item) =>
    getLabel?.(item) ??
    (typeof item === 'string' ? item : (item?.name ?? String(item)));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {visible.map((item, index) => (
        <span key={item?.id ?? item?._id ?? `${labelFor(item)}-${index}`}>
          {renderItem ? (
            renderItem(item, index)
          ) : (
            <Badge tone="neutral">{labelFor(item)}</Badge>
          )}
        </span>
      ))}
      {!expanded && items.length > limit && (
        <button
          type="button"
          className="rounded-full border border-border bg-white px-2 py-1 text-xs font-medium text-text-secondary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
          onClick={() => setExpanded(true)}
        >
          +{items.length - limit}
        </button>
      )}
      {expanded && items.length > limit && (
        <button
          type="button"
          className="text-xs text-primary underline-offset-2 hover:underline"
          onClick={() => setExpanded(false)}
        >
          Show less
        </button>
      )}
    </div>
  );
}

export function Stepper({
  steps,
  value,
  onChange,
  invalidSteps = [],
  label = 'Steps',
}) {
  return (
    <ol
      aria-label={label}
      className="grid grid-cols-2 gap-x-2 gap-y-2 sm:grid-cols-5 sm:gap-0"
    >
      {steps.map((entry, index) => {
        const step = typeof entry === 'string' ? { label: entry } : entry;
        const active = index === value;
        const invalid = invalidSteps.includes(index) || step.invalid;
        const complete = index < value && !invalid;
        return (
          <li key={step.label} className="relative min-w-0 sm:px-2">
            <button
              type="button"
              aria-current={active ? 'step' : undefined}
              aria-invalid={invalid || undefined}
              disabled={index > value}
              onClick={() => index < value && onChange?.(index)}
              className={`relative z-[1] flex min-h-10 w-full items-center gap-2 rounded-lg border px-2.5 text-left text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary sm:justify-center sm:px-2 ${active ? 'border-primary bg-primary-soft text-primary' : complete ? 'border-primary/30 bg-white text-text-primary hover:bg-primary-soft' : invalid ? 'border-danger/40 bg-danger-soft text-danger' : 'border-border bg-white text-text-secondary'}`}
            >
              <span
                className={`grid size-6 shrink-0 place-items-center rounded-full text-[11px] ${active ? 'bg-primary text-white' : complete ? 'bg-primary text-white' : invalid ? 'bg-danger text-white' : 'bg-page text-text-secondary'}`}
              >
                {complete ? (
                  <Check size={13} aria-hidden="true" />
                ) : invalid ? (
                  <AlertCircle size={13} aria-hidden="true" />
                ) : (
                  index + 1
                )}
              </span>
              <span className="truncate">{step.label}</span>
            </button>
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute left-[calc(50%+1.25rem)] right-[-0.5rem] top-[1.25rem] hidden h-px bg-border sm:block"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function focusFirstInvalidField(form, errors) {
  const firstName = Array.isArray(errors)
    ? errors[0]?.path?.[0]
    : Object.keys(errors ?? {})[0];
  if (!firstName || !form?.elements) return null;
  const target = form.elements.namedItem(String(firstName));
  target?.focus?.();
  target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  return target ?? null;
}

export function validateFormStep(schema, values, { form, focus = true } = {}) {
  const parsed = schema.safeParse(values);
  if (parsed.success) return { valid: true, errors: {}, issues: [] };
  const errors = {};
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? '_form');
    errors[key] ??= issue.message;
  }
  if (focus) focusFirstInvalidField(form, errors);
  return { valid: false, errors, issues: parsed.error.issues };
}

export function ConfirmDialog({
  open,
  title = 'Confirm action',
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal
      title={title}
      open={open}
      onClose={onCancel}
      width="max-w-md"
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={onCancel}
            disabled={loading}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={danger ? 'danger' : 'primary'}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm leading-6 text-text-secondary">{description}</p>
    </Modal>
  );
}
