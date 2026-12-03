import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { ProjectRecord } from '../../types';

// Shared architectural control tokens — consistent across every form, modal, table, and button
export const uiTokens = {
  input:
    'w-full min-h-[44px] px-3.5 rounded-xl bg-[#050807] border border-white/10 text-sm text-[#F4F6F5] placeholder:text-[#717B76] transition-colors duration-150 focus:outline-none focus:border-emerald-500/70 focus:bg-[#070B09]',
  inputCompact:
    'w-full min-h-[40px] px-3 rounded-xl bg-[#050807] border border-white/10 text-xs text-[#F4F6F5] placeholder:text-[#717B76] transition-colors duration-150 focus:outline-none focus:border-emerald-500/70',
  select:
    'w-full min-h-[44px] px-3.5 rounded-xl bg-[#050807] border border-white/10 text-sm text-[#F4F6F5] transition-colors duration-150 focus:outline-none focus:border-emerald-500/70 cursor-pointer',
  selectCompact:
    'min-h-[40px] px-3 rounded-xl bg-[#050807] border border-white/10 text-xs text-[#F4F6F5] transition-colors duration-150 focus:outline-none focus:border-emerald-500/70 cursor-pointer',
  textarea:
    'w-full p-3.5 rounded-xl bg-[#050807] border border-white/10 text-sm text-[#F4F6F5] placeholder:text-[#717B76] transition-colors duration-150 focus:outline-none focus:border-emerald-500/70 leading-relaxed',
  label:
    'block font-display text-xs font-semibold tracking-[0.03em] text-[#CBD5D0] mb-1.5',
  btnPrimary:
    'min-h-[44px] px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none text-[#040605] font-display font-bold text-xs sm:text-sm tracking-[0.02em] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer shadow-lg shadow-emerald-950/40',
  btnSecondary:
    'min-h-[44px] px-4 py-2 rounded-xl bg-[#111614] hover:bg-[#171E1B] active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none border border-white/10 hover:border-white/20 text-[#F4F6F5] font-display font-semibold text-xs sm:text-sm tracking-[0.02em] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer',
  btnCompact:
    'min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#111614] hover:bg-[#171E1B] disabled:opacity-50 border border-white/10 hover:border-white/20 text-[#F4F6F5] font-display font-semibold text-xs tracking-[0.02em] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer',
  btnDanger:
    'min-h-[44px] px-4 py-2 rounded-xl bg-red-950/50 hover:bg-red-900/60 disabled:opacity-50 border border-red-500/30 text-red-200 font-display font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer',
};

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  actions,
}) => (
  <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-1">
    <div className="min-w-0 space-y-1.5">
      <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-[0.02em] text-[#F4F6F5] text-balance">
        {title}
      </h2>
      {subtitle && (
        <p className="text-sm text-[#A1ABA6] max-w-2xl leading-relaxed">
          {subtitle}
        </p>
      )}
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
    )}
  </div>
);

interface SurfaceCardProps {
  children: React.ReactNode;
  className?: string;
  noPadding?: boolean;
}

export const SurfaceCard: React.FC<SurfaceCardProps> = ({
  children,
  className = '',
  noPadding = false,
}) => (
  <section
    className={`himilo-surface rounded-2xl ${noPadding ? 'overflow-hidden' : 'p-5 sm:p-6'} ${className}`}
  >
    {children}
  </section>
);

interface MetricTileProps {
  label: string;
  value: string | number;
  detail?: string;
  tone?: 'default' | 'emerald' | 'danger';
}

export const MetricTile: React.FC<MetricTileProps> = ({
  label,
  value,
  detail,
  tone = 'default',
}) => (
  <div className="himilo-surface rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2">
    <div className="font-display text-xs font-semibold tracking-[0.02em] text-[#A1ABA6] truncate">
      {label}
    </div>
    <div
      className={`text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight ${
        tone === 'danger'
          ? 'text-red-400'
          : tone === 'emerald'
            ? 'text-emerald-400'
            : 'text-[#F4F6F5]'
      }`}
    >
      {value}
    </div>
    {detail && (
      <div className="text-[11px] font-mono tabular-nums text-[#717B76] truncate">
        {detail}
      </div>
    )}
  </div>
);

interface StatusNoticeProps {
  type: 'ok' | 'err';
  text: string;
  onDismiss?: () => void;
}

export const StatusNotice: React.FC<StatusNoticeProps> = ({
  type,
  text,
  onDismiss,
}) => (
  <div
    role={type === 'err' ? 'alert' : 'status'}
    className={`p-4 rounded-2xl border text-xs sm:text-sm flex items-start justify-between gap-3 ${
      type === 'ok'
        ? 'bg-emerald-950/35 border-emerald-500/30 text-emerald-100'
        : 'bg-red-950/40 border-red-500/30 text-red-100'
    }`}
  >
    <div className="flex items-start gap-2.5 min-w-0">
      {type === 'ok' ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
      ) : (
        <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
      )}
      <span className="leading-relaxed break-words">{text}</span>
    </div>
    {onDismiss && (
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="min-h-[32px] min-w-[32px] rounded-lg hover:bg-white/10 inline-flex items-center justify-center text-[#A1ABA6] hover:text-white shrink-0 cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    )}
  </div>
);

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  actionLabel,
  onAction,
}) => (
  <div className="himilo-surface rounded-2xl p-8 sm:p-10 text-center space-y-3">
    <h3 className="font-display text-lg font-bold text-[#F4F6F5]">{title}</h3>
    <p className="text-sm text-[#A1ABA6] max-w-md mx-auto leading-relaxed">
      {description}
    </p>
    {actionLabel && onAction && (
      <div className="pt-2">
        <button type="button" onClick={onAction} className={uiTokens.btnPrimary}>
          {actionLabel}
        </button>
      </div>
    )}
  </div>
);

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export const ModalDialog: React.FC<ModalDialogProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-xl himilo-surface rounded-t-3xl sm:rounded-2xl max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-white/[0.08]">
          <div className="min-w-0">
            <h3 className="font-display text-lg font-bold tracking-[0.02em] text-[#F4F6F5]">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-[#A1ABA6] mt-1">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="min-h-[44px] min-w-[44px] rounded-xl bg-[#111614] hover:bg-[#171E1B] border border-white/10 inline-flex items-center justify-center text-[#A1ABA6] hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

interface ProjectPickerProps {
  id: string;
  projects: ProjectRecord[];
  selectedId: number | null;
  onChange: (id: number) => void;
  className?: string;
}

export const ProjectPicker: React.FC<ProjectPickerProps> = ({
  id,
  projects,
  selectedId,
  onChange,
  className = '',
}) => (
  <div className={className}>
    <label htmlFor={id} className="sr-only">
      Select Active Project
    </label>
    <select
      id={id}
      value={selectedId ?? projects[0]?.id ?? ''}
      onChange={(e) => onChange(Number(e.target.value))}
      className={`${uiTokens.select} font-display font-semibold`}
    >
      {projects.length === 0 ? (
        <option value="">No projects created</option>
      ) : (
        projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} · {p.status}
          </option>
        ))
      )}
    </select>
  </div>
);
