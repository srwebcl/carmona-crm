'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import clsx from 'clsx';

export interface MultiSelectOption {
    value: string;
    label: string;
}

interface MultiSelectFilterProps {
    label: string;
    options: readonly MultiSelectOption[];
    selected: string[];
    onChange: (values: string[]) => void;
    /** Texto cuando no hay nada marcado (= sin filtro). */
    allLabel?: string;
}

/** Desplegable con casillas para filtrar por varios valores a la vez (ej. estados "Nuevo" + "En Revisión"). */
export function MultiSelectFilter({ label, options, selected, onChange, allLabel = 'Todos' }: MultiSelectFilterProps) {
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        function onPointerDown(e: PointerEvent) {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
        }
        function onKeyDown(e: KeyboardEvent) {
            if (e.key === 'Escape') setOpen(false);
        }
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [open]);

    function toggle(value: string) {
        onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
    }

    const selectedLabels = options.filter((o) => selected.includes(o.value)).map((o) => o.label);
    const summary = selectedLabels.length === 0
        ? allLabel
        : selectedLabels.length === 1
            ? selectedLabels[0]
            : `${selectedLabels.length} seleccionados`;

    return (
        <div ref={rootRef} className="relative">
            <label className="block text-xs font-bold text-slate-500 mb-1">{label}</label>
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-haspopup="listbox"
                aria-expanded={open}
                title={selectedLabels.join(', ') || allLabel}
                className={clsx(
                    'w-full flex items-center justify-between gap-1 p-2 bg-slate-50 border rounded-lg text-sm outline-none text-left',
                    selected.length > 0 ? 'border-indigo-300 text-indigo-700 font-semibold' : 'border-slate-200 text-slate-700',
                )}
            >
                <span className="truncate">{summary}</span>
                <ChevronDown size={14} className={clsx('shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} />
            </button>

            {open && (
                <div
                    role="listbox"
                    aria-multiselectable="true"
                    className="absolute z-30 mt-1 w-full min-w-[12rem] max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg py-1"
                >
                    {selected.length > 0 && (
                        <button
                            type="button"
                            onClick={() => onChange([])}
                            className="w-full text-left px-3 py-1.5 text-xs font-semibold text-indigo-600 hover:bg-slate-50"
                        >
                            Quitar selección
                        </button>
                    )}
                    {options.map((o) => {
                        const checked = selected.includes(o.value);
                        return (
                            <button
                                key={o.value}
                                type="button"
                                role="option"
                                aria-selected={checked}
                                onClick={() => toggle(o.value)}
                                className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 text-left"
                            >
                                <span
                                    className={clsx(
                                        'w-4 h-4 shrink-0 rounded border flex items-center justify-center',
                                        checked ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 bg-white',
                                    )}
                                >
                                    {checked && <Check size={12} strokeWidth={3} />}
                                </span>
                                <span className="truncate">{o.label}</span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
